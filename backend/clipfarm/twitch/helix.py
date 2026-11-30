"""Twitch Helix API: токен приложения (client credentials), пользователи, эфиры, клипы зрителей.

https://dev.twitch.tv/docs/api/reference
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import httpx

log = logging.getLogger("clipfarm.twitch")

TOKEN_URL = "https://id.twitch.tv/oauth2/token"
API = "https://api.twitch.tv/helix"


class TwitchError(Exception):
    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


@dataclass
class LiveStream:
    id: str
    user_id: str
    login: str
    title: str
    game: str
    viewers: int
    started_at: datetime
    thumbnail_url: str


@dataclass
class TwitchClip:
    id: str
    url: str
    title: str
    views: int
    created_at: datetime
    duration: float
    vod_offset: int | None
    video_id: str | None


def _dt(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


class HelixClient:
    def __init__(self, client_id: str, client_secret: str, http: httpx.Client | None = None) -> None:
        self.client_id = client_id
        self.client_secret = client_secret
        self.http = http or httpx.Client(timeout=20)
        self._token: str | None = None
        self._exp = 0.0
        self._lock = threading.Lock()

    def _app_token(self, force: bool = False) -> str:
        with self._lock:
            if self._token and not force and time.time() < self._exp - 300:
                return self._token
            try:
                r = self.http.post(TOKEN_URL, data={"client_id": self.client_id, "client_secret": self.client_secret,
                                                    "grant_type": "client_credentials"})
            except httpx.HTTPError as e:
                raise TwitchError(f"Twitch недоступен: {e.__class__.__name__}") from e
            if r.status_code != 200:
                raise TwitchError("Неверный Client ID или Client Secret Twitch", r.status_code)
            d = r.json()
            self._token, self._exp = d["access_token"], time.time() + int(d.get("expires_in", 3600))
            return self._token

    def _get(self, path: str, params: list[tuple[str, str]]) -> dict[str, Any]:
        for attempt in range(2):
            headers = {"Client-Id": self.client_id, "Authorization": f"Bearer {self._app_token(force=attempt > 0)}"}
            try:
                r = self.http.get(f"{API}{path}", params=params, headers=headers)
            except httpx.HTTPError as e:
                raise TwitchError(f"Twitch недоступен: {e.__class__.__name__}") from e
            if r.status_code == 401 and attempt == 0:
                continue  # токен отозван/истёк — берём новый
            if r.status_code == 429:
                raise TwitchError("Превышен лимит запросов Twitch", 429)
            if r.status_code >= 400:
                raise TwitchError(f"Twitch API {r.status_code}: {r.text[:200]}", r.status_code)
            return r.json()
        raise TwitchError("Twitch отклонил токен приложения", 401)

    def users(self, logins: list[str]) -> dict[str, dict[str, Any]]:
        out: dict[str, dict[str, Any]] = {}
        for i in range(0, len(logins), 100):
            d = self._get("/users", [("login", x) for x in logins[i:i + 100]])
            for u in d.get("data", []):
                out[u["login"].lower()] = u
        return out

    def live(self, logins: list[str]) -> dict[str, LiveStream]:
        out: dict[str, LiveStream] = {}
        for i in range(0, len(logins), 100):
            d = self._get("/streams", [("user_login", x) for x in logins[i:i + 100]] + [("first", "100")])
            for s in d.get("data", []):
                if s.get("type") != "live":
                    continue
                out[s["user_login"].lower()] = LiveStream(
                    id=s["id"], user_id=s["user_id"], login=s["user_login"].lower(), title=s.get("title", ""),
                    game=s.get("game_name", ""), viewers=int(s.get("viewer_count", 0)), started_at=_dt(s["started_at"]),
                    thumbnail_url=s.get("thumbnail_url", ""),
                )
        return out

    def clips(self, broadcaster_id: str, started_at: datetime, ended_at: datetime, limit: int = 300) -> list[TwitchClip]:
        """Клипы, которые сделали зрители за период — сильный сигнал «здесь что-то было»."""
        out: list[TwitchClip] = []
        cursor = None
        fmt = lambda d: d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
        while len(out) < limit:
            params = [("broadcaster_id", broadcaster_id), ("started_at", fmt(started_at)), ("ended_at", fmt(ended_at)),
                      ("first", "100")]
            if cursor:
                params.append(("after", cursor))
            d = self._get("/clips", params)
            for c in d.get("data", []):
                out.append(TwitchClip(
                    id=c["id"], url=c["url"], title=c.get("title", ""), views=int(c.get("view_count", 0)),
                    created_at=_dt(c["created_at"]), duration=float(c.get("duration", 30)),
                    vod_offset=c.get("vod_offset"), video_id=c.get("video_id") or None,
                ))
            cursor = (d.get("pagination") or {}).get("cursor")
            if not cursor or not d.get("data"):
                break
        return out

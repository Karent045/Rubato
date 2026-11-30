"""TikTok: Login Kit for Desktop (OAuth v2 + PKCE) и Content Posting API.

Документация:
- https://developers.tiktok.com/doc/login-kit-desktop
- https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
- https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide
- https://developers.tiktok.com/doc/content-posting-api-reference-get-video-status

Особенности:
- PKCE у TikTok для desktop: code_challenge = HEX(SHA256(verifier)), а не base64url.
- Redirect URI только localhost/127.0.0.1 с портом; разрешён шаблон порта `*`.
- Неаудированное приложение публикует только приватно (SELF_ONLY), не более 5 пользователей в сутки.
"""

from __future__ import annotations

import hashlib
import secrets
import string
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import httpx

from .base import ErrorKind, PlatformError, Profile, TokenSet

AUTH_URL = "https://www.tiktok.com/v2/auth/authorize/"
API = "https://open.tiktokapis.com"
SCOPES = ["user.info.basic", "user.info.profile", "video.publish", "video.upload"]
REDIRECT_PATH = "/oauth/tiktok/callback/"

CHUNK_MIN = 5 * 1024 * 1024
CHUNK_MAX = 64 * 1024 * 1024
CHUNK_DEFAULT = 10 * 1024 * 1024
MAX_CHUNKS = 1000

PRIVACY_LEVELS = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"]

# Коды ошибок → (тип, понятное сообщение)
_ERRORS: dict[str, tuple[ErrorKind, str]] = {
    "access_token_invalid": (ErrorKind.AUTH, "Токен TikTok недействителен или истёк"),
    "scope_not_authorized": (ErrorKind.FATAL, "Нет разрешения video.publish/video.upload — переподключите аккаунт"),
    "rate_limit_exceeded": (ErrorKind.RETRY, "Превышен лимит запросов TikTok"),
    "spam_risk_too_many_posts": (ErrorKind.RETRY, "Достигнут дневной лимит публикаций аккаунта"),
    "spam_risk_user_banned_from_posting": (ErrorKind.FATAL, "Аккаунту запрещено публиковать"),
    "reached_active_user_cap": (ErrorKind.RETRY, "Исчерпана дневная квота приложения (неаудированным — 5 аккаунтов в сутки)"),
    "unaudited_client_can_only_post_to_private_accounts": (
        ErrorKind.FATAL,
        "Приложение TikTok не прошло аудит: аккаунт должен быть приватным, а ролики — «Только я»",
    ),
    "privacy_level_option_mismatch": (ErrorKind.FATAL, "Выбранная видимость недоступна для этого аккаунта"),
    "invalid_param": (ErrorKind.FATAL, "TikTok отклонил параметры запроса"),
    "internal_error": (ErrorKind.RETRY, "Внутренняя ошибка TikTok"),
}

_FAIL_REASONS = {
    "file_format_check_failed": "Неподдерживаемый формат (нужен MP4/MOV/WebM, H.264/H.265)",
    "duration_check_failed": "Длительность не подходит для аккаунта",
    "frame_rate_check_failed": "Частота кадров должна быть 23–60 fps",
    "picture_size_check_failed": "Размер кадра должен быть от 360 до 4096 px",
    "video_pull_failed": "TikTok не смог скачать видео",
    "spam_risk_too_many_posts": "Дневной лимит публикаций аккаунта",
    "spam_risk_user_banned_from_posting": "Аккаунту запрещено публиковать",
    "auth_removed": "Пользователь отозвал доступ приложения",
    "internal": "Внутренняя ошибка TikTok",
}


def make_pkce() -> tuple[str, str]:
    alphabet = string.ascii_letters + string.digits + "-._~"
    verifier = "".join(secrets.choice(alphabet) for _ in range(64))
    challenge = hashlib.sha256(verifier.encode()).hexdigest()  # TikTok: hex, не base64url
    return verifier, challenge


def chunk_plan(size: int, preferred: int = CHUNK_DEFAULT) -> tuple[int, int]:
    """(chunk_size, total_chunk_count) по правилам Media Transfer Guide."""
    if size <= 0:
        raise ValueError("Пустой файл")
    if size <= CHUNK_MAX and size < max(preferred, CHUNK_MIN) * 2:
        return size, 1  # целиком: <5 МБ обязано, до 64 МБ разрешено
    chunk = min(max(preferred, CHUNK_MIN), CHUNK_MAX)
    while size // chunk > MAX_CHUNKS:
        chunk = min(chunk * 2, CHUNK_MAX)
    return chunk, size // chunk  # остаток уходит в последний кусок


def _err_from_body(body: dict[str, Any], http_status: int) -> PlatformError | None:
    err = body.get("error") or {}
    code = err.get("code") if isinstance(err, dict) else None
    if code in (None, "ok") and http_status < 400:
        return None
    code = code or body.get("error") or f"http_{http_status}"
    if isinstance(code, dict):
        code = f"http_{http_status}"
    msg = (err.get("message") if isinstance(err, dict) else None) or body.get("error_description") or ""
    kind, friendly = _ERRORS.get(code, (ErrorKind.RETRY if http_status >= 500 or http_status == 429 else ErrorKind.FATAL, msg or code))
    if http_status == 401 and code not in _ERRORS:
        kind = ErrorKind.AUTH
    return PlatformError(kind, str(code), friendly if code in _ERRORS else (msg or str(code)), http_status)


class TikTokClient:
    def __init__(self, client_key: str, client_secret: str, http: httpx.Client | None = None) -> None:
        self.client_key = client_key
        self.client_secret = client_secret
        self.http = http or httpx.Client(timeout=httpx.Timeout(30, read=120))

    # ---------- OAuth ----------

    def authorize_url(self, redirect_uri: str, state: str, code_challenge: str) -> str:
        q = {
            "client_key": self.client_key,
            "response_type": "code",
            "scope": ",".join(SCOPES),
            "redirect_uri": redirect_uri,
            "state": state,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
        return f"{AUTH_URL}?{urlencode(q)}"

    def _token_request(self, data: dict[str, str]) -> TokenSet:
        data = {"client_key": self.client_key, "client_secret": self.client_secret, **data}
        try:
            r = self.http.post(f"{API}/v2/oauth/token/", data=data,
                               headers={"Content-Type": "application/x-www-form-urlencoded"})
        except httpx.HTTPError as e:
            raise PlatformError(ErrorKind.RETRY, "network", f"Сеть: {e}") from e
        body = _json(r)
        if "access_token" not in body:
            code = str(body.get("error") or f"http_{r.status_code}")
            kind = ErrorKind.RETRY if r.status_code >= 500 else ErrorKind.AUTH
            raise PlatformError(kind, code, body.get("error_description") or code, r.status_code)
        now = datetime.now(timezone.utc)
        return TokenSet(
            access_token=body["access_token"],
            refresh_token=body.get("refresh_token"),
            expires_at=now + timedelta(seconds=int(body.get("expires_in", 86400))),
            refresh_expires_at=now + timedelta(seconds=int(body["refresh_expires_in"])) if body.get("refresh_expires_in") else None,
            scopes=[x for x in str(body.get("scope", "")).split(",") if x],
            external_id=body.get("open_id"),
        )

    def exchange_code(self, code: str, redirect_uri: str, code_verifier: str) -> TokenSet:
        return self._token_request({"code": code, "grant_type": "authorization_code",
                                    "redirect_uri": redirect_uri, "code_verifier": code_verifier})

    def refresh(self, refresh_token: str) -> TokenSet:
        return self._token_request({"grant_type": "refresh_token", "refresh_token": refresh_token})

    def revoke(self, access_token: str) -> None:
        try:
            self.http.post(f"{API}/v2/oauth/revoke/", data={
                "client_key": self.client_key, "client_secret": self.client_secret, "token": access_token})
        except httpx.HTTPError:
            pass

    # ---------- API ----------

    def _call(self, method: str, path: str, token: str, **kw: Any) -> dict[str, Any]:
        headers = {"Authorization": f"Bearer {token}"}
        if "json" in kw:
            headers["Content-Type"] = "application/json; charset=UTF-8"
        try:
            r = self.http.request(method, f"{API}{path}", headers=headers, **kw)
        except httpx.HTTPError as e:
            raise PlatformError(ErrorKind.RETRY, "network", f"Сеть: {e}") from e
        body = _json(r)
        err = _err_from_body(body, r.status_code)
        if err:
            raise err
        return body.get("data") or {}

    def user_info(self, token: str) -> Profile:
        fields = "open_id,avatar_url,display_name,username"
        try:
            d = self._call("GET", f"/v2/user/info/?fields={fields}", token)
        except PlatformError as e:
            if e.code != "scope_not_authorized":
                raise
            d = self._call("GET", "/v2/user/info/?fields=open_id,avatar_url,display_name", token)
        u = d.get("user") or {}
        return Profile(external_id=u.get("open_id", ""), display_name=u.get("display_name") or "",
                       username=u.get("username") or None, avatar_url=u.get("avatar_url"))

    def creator_info(self, token: str) -> dict[str, Any]:
        return self._call("POST", "/v2/post/publish/creator_info/query/", token, json={})

    def init_upload(
        self, token: str, size: int, *, direct: bool, post_info: dict[str, Any] | None = None
    ) -> tuple[str, str, int, int]:
        chunk, count = chunk_plan(size)
        source = {"source": "FILE_UPLOAD", "video_size": size, "chunk_size": chunk, "total_chunk_count": count}
        if direct:
            path, payload = "/v2/post/publish/video/init/", {"post_info": post_info or {}, "source_info": source}
        else:
            path, payload = "/v2/post/publish/inbox/video/init/", {"source_info": source}
        d = self._call("POST", path, token, json=payload)
        return d["publish_id"], d["upload_url"], chunk, count

    def upload_file(
        self, upload_url: str, path: Path, chunk: int, count: int,
        on_progress: Callable[[float], None] | None = None,
    ) -> None:
        size = path.stat().st_size
        mime = {".mov": "video/quicktime", ".webm": "video/webm"}.get(path.suffix.lower(), "video/mp4")
        with path.open("rb") as f:
            for i in range(count):
                start = i * chunk
                end = size - 1 if i == count - 1 else start + chunk - 1
                f.seek(start)
                data = f.read(end - start + 1)
                for attempt in range(3):
                    try:
                        r = self.http.put(upload_url, content=data, headers={
                            "Content-Type": mime,
                            "Content-Length": str(len(data)),
                            "Content-Range": f"bytes {start}-{end}/{size}",
                        }, timeout=httpx.Timeout(30, read=600, write=600))
                    except httpx.HTTPError as e:
                        if attempt == 2:
                            raise PlatformError(ErrorKind.RETRY, "upload_network", f"Обрыв загрузки: {e}") from e
                        continue
                    if r.status_code in (200, 201, 206):
                        break
                    if r.status_code >= 500 and attempt < 2:
                        continue
                    raise PlatformError(ErrorKind.RETRY if r.status_code >= 500 else ErrorKind.FATAL,
                                        f"upload_http_{r.status_code}", f"Загрузка куска {i + 1}/{count}: HTTP {r.status_code}",
                                        r.status_code)
                if on_progress:
                    on_progress((end + 1) / size)

    def fetch_status(self, token: str, publish_id: str) -> dict[str, Any]:
        return self._call("POST", "/v2/post/publish/status/fetch/", token, json={"publish_id": publish_id})


def fail_reason_text(reason: str | None) -> str:
    if not reason:
        return "TikTok не смог обработать видео"
    return _FAIL_REASONS.get(reason, reason)


def pick_privacy(preferred: str | None, options: list[str]) -> str:
    if preferred and preferred in options:
        return preferred
    if "SELF_ONLY" in options:
        return "SELF_ONLY"
    if not options:
        raise PlatformError(ErrorKind.FATAL, "no_privacy_options", "TikTok не вернул доступные варианты видимости")
    return options[0]


def _json(r: httpx.Response) -> dict[str, Any]:
    try:
        v = r.json()
        return v if isinstance(v, dict) else {}
    except ValueError:
        return {"error": {"code": f"http_{r.status_code}", "message": r.text[:300]}}


__all__ = ["TikTokClient", "make_pkce", "chunk_plan", "pick_privacy", "fail_reason_text", "REDIRECT_PATH",
           "PRIVACY_LEVELS", "SCOPES"]

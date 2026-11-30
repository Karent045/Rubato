"""Интеграция с Rubato на моке сервера: вход через бота, прокси API, подмена медиассылок, Range."""

from __future__ import annotations

from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from fastapi.testclient import TestClient

from clipfarm.app import create_app

SERVER = "https://my-tg-bot-hblz.onrender.com"
AUDIO = bytes(range(256)) * 40  # 10240 байт


class FakeRubato:
    def __init__(self) -> None:
        self.confirmed = False
        self.seen_auth: list[str | None] = []
        self.last_body: bytes | None = None

    def track(self, i: int) -> dict:
        return {"id": f"t{i}", "title": f"Трек {i}", "artist": "Автор", "kind": "audio", "status": "ready",
                "duration_ms": 180000,
                "stream_url": f"{SERVER}/api/media/a/t{i}?exp=9999999999&sig=abc",
                "cover_url": f"{SERVER}/api/media/c/covers%2Ft{i}.webp?exp=9999999999&sig=def"}

    def handler(self, req: httpx.Request) -> httpx.Response:
        p = req.url.path
        self.seen_auth.append(req.headers.get("authorization"))
        if p == "/api/auth/request" and req.method == "POST":
            return httpx.Response(200, json={"code": "A" * 22, "check": "1234",
                                             "bot_url": "https://t.me/rubato_bot?start=dl_" + "A" * 22, "expires_in": 300})
        if p == "/api/auth/request/" + "A" * 22:
            return httpx.Response(200, json={"token": "jwt-123", "user_id": 1} if self.confirmed else {"pending": True})
        if req.headers.get("authorization") != "Bearer jwt-123" and not p.startswith("/api/media/"):
            return httpx.Response(401, json={"error": "unauthorized", "message": "Нужен вход"})
        if p == "/api/me":
            return httpx.Response(200, json={"name": "Карен", "username": "karen", "avatar_url": None,
                                             "counts": {"library": 2}, "prefs": {"crossfade_sec": 4}})
        if p == "/api/library":
            assert parse_qs(req.url.query.decode()) == {"sort": ["recent"], "limit": ["100"]}
            return httpx.Response(200, json={"items": [self.track(1), self.track(2)]})
        if p == "/api/tracks/t1/favorite":
            return httpx.Response(200, json={"is_favorite": req.method == "POST"})
        if p == "/api/plays":
            self.last_body = req.content
            return httpx.Response(200, json={"play_id": 7})
        if p.startswith("/api/media/a/"):
            rng = req.headers.get("range")
            if rng:
                a, b = rng.removeprefix("bytes=").split("-")
                a, b = int(a), int(b or len(AUDIO) - 1)
                return httpx.Response(206, stream=httpx.ByteStream(AUDIO[a:b + 1]), headers={
                    "content-type": "audio/mp4", "content-range": f"bytes {a}-{b}/{len(AUDIO)}", "accept-ranges": "bytes"})
            return httpx.Response(200, stream=httpx.ByteStream(AUDIO), headers={"content-type": "audio/mp4"})
        return httpx.Response(404, json={"message": "нет"})


@pytest.fixture
def rb():
    return FakeRubato()


@pytest.fixture
def client(config, rb):
    app = create_app(config, start_workers=False, music_transport=httpx.MockTransport(rb.handler))
    with TestClient(app) as c:
        yield c


def test_login_flow_and_proxy(client, rb, memory_keyring):
    st = client.get("/api/music/status").json()
    assert st == {"server_url": SERVER, "connected": False, "user": None}
    assert client.get("/api/music/api/library").status_code == 401  # без входа

    r = client.post("/api/music/login").json()
    assert r["check"] == "1234" and r["bot_url"].startswith("https://t.me/")
    assert client.get(f"/api/music/login/{r['code']}").json() == {"status": "pending"}
    rb.confirmed = True
    assert client.get(f"/api/music/login/{r['code']}").json() == {"status": "done"}
    assert memory_keyring.store[("ClipFarm", "rubato_token")] == "jwt-123"
    assert client.get("/api/music/login/bad code").status_code in (404, 422)

    st = client.get("/api/music/status").json()
    assert st["connected"] and st["user"]["name"] == "Карен"

    lib = client.get("/api/music/api/library", params={"sort": "recent", "limit": 100}).json()
    t = lib["items"][0]
    assert t["stream_url"].startswith("/api/music/media?u=https%3A%2F%2Fmy-tg-bot")  # подменено на прокси
    assert t["cover_url"].startswith("/api/music/media?u=")
    assert "jwt-123" not in str(lib)

    assert client.post("/api/music/api/tracks/t1/favorite").json() == {"is_favorite": True}
    assert client.delete("/api/music/api/tracks/t1/favorite").json() == {"is_favorite": False}
    assert client.post("/api/music/api/plays", json={"track_id": "t1"}).json() == {"play_id": 7}
    assert b'"track_id"' in rb.last_body


def test_media_stream_with_range(client, rb, memory_keyring):
    memory_keyring.store[("ClipFarm", "rubato_token")] = "jwt-123"
    lib = client.get("/api/music/api/library", params={"sort": "recent", "limit": 100}).json()
    path = lib["items"][0]["stream_url"]
    full = client.get(path)
    assert full.status_code == 200 and full.content == AUDIO
    part = client.get(path, headers={"Range": "bytes=100-199"})
    assert part.status_code == 206
    assert part.content == AUDIO[100:200]
    assert part.headers["content-range"] == f"bytes 100-199/{len(AUDIO)}"


def test_media_and_api_restrictions(client, memory_keyring):
    memory_keyring.store[("ClipFarm", "rubato_token")] = "jwt-123"
    # чужой хост и не медиа-путь — запрещены (защита от SSRF)
    assert client.get("/api/music/media", params={"u": "https://evil.example/api/media/a/x"}).status_code == 403
    assert client.get("/api/music/media", params={"u": f"{SERVER}/api/admin/users"}).status_code == 403
    # админка, загрузка и авторизация Rubato не проксируются
    for p in ("admin/users", "upload", "auth/dev", "../secret"):
        assert client.get(f"/api/music/api/{p}").status_code in (403, 404)


def test_expired_token_clears(client, rb, memory_keyring):
    memory_keyring.store[("ClipFarm", "rubato_token")] = "old"
    st = client.get("/api/music/status").json()
    assert st["connected"] is False and "истёк" in st["error"]
    assert ("ClipFarm", "rubato_token") not in memory_keyring.store


def test_server_url_setting(client):
    s = client.get("/api/settings").json()
    s["rubato_url"] = "http://localhost:4000"
    assert client.put("/api/settings", json=s).status_code == 200
    assert client.get("/api/music/status").json()["server_url"] == "http://localhost:4000"
    s["rubato_url"] = "javascript:alert(1)"
    assert client.put("/api/settings", json=s).status_code == 422


def test_rewrite_keeps_other_strings():
    from clipfarm.api.music import rewrite_media

    origins: set[str] = set()
    out = rewrite_media({"a": "https://x.com/api/media/a/1?sig=1", "b": "https://x.com/page", "c": [1, None]}, origins)
    assert out["a"].startswith("/api/music/media?u=") and out["b"] == "https://x.com/page" and out["c"] == [1, None]
    assert origins == {"https://x.com"}
    assert urlsplit(out["a"]).path == "/api/music/media"

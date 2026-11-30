"""Полный цикл TikTok на моке API: OAuth → импорт ролика → очередь → загрузка кусками → статус."""

from __future__ import annotations

import hashlib
import json
import random
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from fastapi.testclient import TestClient

from clipfarm.app import create_app
from clipfarm.db import utcnow
from clipfarm.models import Account, Publication, PublicationStatus
from clipfarm.platforms.tiktok import chunk_plan
from clipfarm.schemas import PublishSettings
from clipfarm.services.publishing import in_quiet_hours, next_slot


class FakeTikTok:
    def __init__(self) -> None:
        self.calls: list[str] = []
        self.chunks: list[tuple[str, int]] = []
        self.status_seq = ["PROCESSING_UPLOAD", "PUBLISH_COMPLETE"]
        self.init_error: tuple[int, str] | None = None
        self.token_n = 0
        self.last_post_info: dict | None = None
        self.verifier_ok = None

    def handler(self, req: httpx.Request) -> httpx.Response:
        path = req.url.path
        self.calls.append(path)
        if path == "/v2/oauth/token/":
            form = parse_qs(req.content.decode())
            if form.get("grant_type") == ["authorization_code"]:
                self.verifier_ok = hashlib.sha256(form["code_verifier"][0].encode()).hexdigest() == self.challenge
            self.token_n += 1
            return httpx.Response(200, json={
                "access_token": f"act.{self.token_n}", "refresh_token": "rft.1", "expires_in": 86400,
                "refresh_expires_in": 31536000, "open_id": "open-123",
                "scope": "user.info.basic,user.info.profile,video.publish,video.upload"})
        if path == "/v2/user/info/":
            return httpx.Response(200, json={"data": {"user": {"open_id": "open-123", "display_name": "Ферма",
                                                               "username": "clipfarm_test", "avatar_url": "https://x/a.jpg"}},
                                             "error": {"code": "ok"}})
        if path == "/v2/post/publish/creator_info/query/":
            return httpx.Response(200, json={"data": {
                "privacy_level_options": ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], "max_video_post_duration_sec": 600,
                "comment_disabled": False, "duet_disabled": False, "stitch_disabled": True},
                "error": {"code": "ok"}})
        if path == "/v2/post/publish/video/init/":
            if self.init_error:
                st, code = self.init_error
                return httpx.Response(st, json={"error": {"code": code, "message": code}})
            body = json.loads(req.content)
            self.last_post_info = body["post_info"]
            self.source = body["source_info"]
            return httpx.Response(200, json={"data": {"publish_id": "v_pub_1", "upload_url": "https://upload.tiktok/u/1"},
                                             "error": {"code": "ok"}})
        if req.url.host == "upload.tiktok":
            self.chunks.append((req.headers["content-range"], len(req.content)))
            return httpx.Response(201)
        if path == "/v2/post/publish/status/fetch/":
            st = self.status_seq.pop(0) if self.status_seq else "PUBLISH_COMPLETE"
            data = {"status": st}
            if st == "PUBLISH_COMPLETE":
                data["publicaly_available_post_id"] = [7123]
            return httpx.Response(200, json={"data": data, "error": {"code": "ok"}})
        if path == "/v2/oauth/revoke/":
            return httpx.Response(200, json={})
        return httpx.Response(404, json={"error": {"code": "not_found"}})


@pytest.fixture
def fake():
    return FakeTikTok()


@pytest.fixture
def env(config, fake):
    app = create_app(config, start_workers=False,
                     http_factory=lambda: httpx.Client(transport=httpx.MockTransport(fake.handler)))
    with TestClient(app) as c:
        yield app, c


def _connect(app, c, fake) -> int:
    assert c.get("/api/platforms/tiktok").json()["configured"] is False
    assert c.post("/api/accounts/tiktok/connect").status_code == 409  # нет ключей
    c.put("/api/secrets/tiktok_client_key", json={"value": "ck"})
    c.put("/api/secrets/tiktok_client_secret", json={"value": "cs"})
    r = c.post("/api/accounts/tiktok/connect").json()
    q = parse_qs(urlparse(r["auth_url"]).query)
    assert q["code_challenge_method"] == ["S256"]
    assert len(q["code_challenge"][0]) == 64  # hex sha256
    assert q["redirect_uri"][0].endswith("/oauth/tiktok/callback/")
    fake.challenge = q["code_challenge"][0]
    page = c.get("/oauth/tiktok/callback/", params={"code": "abc", "state": q["state"][0]})
    assert page.status_code == 200 and "подключён" in page.text
    assert fake.verifier_ok is True
    flow = c.get(f"/api/oauth/flows/{r['flow_id']}").json()
    assert flow["status"] == "done"
    # повтор с тем же state ничего не ломает, чужой state — ошибка
    assert c.get("/oauth/tiktok/callback/", params={"code": "x", "state": "evil"}).status_code == 400
    return flow["account_id"]


def _import(c, sid: int, size: int = 1000) -> dict:
    # в этих тестах «ролики» — нули, монтировать нечего: сразу считаем их готовыми
    c.patch(f"/api/streamers/{sid}", json={"edit_settings": {"auto_render": False}})
    r = c.post(f"/api/streamers/{sid}/clips/import", files={"file": ("Лучший_момент.mp4", b"\0" * size, "video/mp4")})
    assert r.status_code == 201, r.text
    return r.json()


def test_full_tiktok_flow(env, fake, memory_keyring):
    app, c = env
    acc_id = _connect(app, c, fake)
    accs = c.get("/api/accounts").json()
    assert accs[0]["username"] == "clipfarm_test" and accs[0]["settings"]["privacy_level"] == "SELF_ONLY"
    assert ("ClipFarm", f"account:tiktok:{acc_id}") in memory_keyring.store  # токены в keyring

    sid = c.post("/api/streamers", json={"login": "streamer1"}).json()["id"]
    clip = _import(c, sid)
    assert clip["status"] == "rendered" and clip["title"] == "Лучший момент"
    c.patch(f"/api/clips/{clip['id']}", json={"title": "Смешно", "hashtags": ["#twitch", "clips", "Twitch"]})

    # без привязки аккаунта публиковать некуда
    assert c.post(f"/api/clips/{clip['id']}/publish", json={"when": "now"}).status_code == 409
    c.put(f"/api/streamers/{sid}/accounts", json={"account_ids": [acc_id]})
    r = c.post(f"/api/clips/{clip['id']}/publish", json={"when": "now"})
    assert r.status_code == 200 and r.json()["status"] == "pending_publish"
    assert len(c.get("/api/publications").json()) == 1

    w = app.state.publisher
    up, _ = w._collect()
    assert len(up) == 1
    w._do_upload(up[0][0])
    assert fake.last_post_info["privacy_level"] == "SELF_ONLY"
    assert fake.last_post_info["title"] == "Смешно\n\n#twitch #clips"
    assert fake.last_post_info["disable_stitch"] is True  # запрет аккаунта сильнее настроек
    assert fake.chunks == [("bytes 0-999/1000", 1000)]

    w._do_poll(up[0][0])  # PROCESSING_UPLOAD
    with app.state.db.session() as s:
        s.query(Publication).update({Publication.next_attempt_at: None})
    w._do_poll(up[0][0])  # PUBLISH_COMPLETE
    q = c.get("/api/publications", params={"view": "history"}).json()
    assert q[0]["status"] == "published"
    assert q[0]["url"] == "https://www.tiktok.com/@clipfarm_test/video/7123"
    clips = c.get(f"/api/streamers/{sid}/clips").json()
    assert clips[0]["status"] == "published"
    app.state.db_log.flush()
    ev = c.get("/api/events", params={"after_id": 1}).json()
    assert any(e["event"] == "publish_ok" for e in ev)
    assert c.get("/api/dashboard").json()["published_24h"] == 1


def test_retry_and_fatal_errors(env, fake):
    app, c = env
    acc_id = _connect(app, c, fake)
    sid = c.post("/api/streamers", json={"login": "streamer2"}).json()["id"]
    c.put(f"/api/streamers/{sid}/accounts", json={"account_ids": [acc_id]})
    clip = _import(c, sid)
    c.post(f"/api/clips/{clip['id']}/publish", json={"when": "now"})
    w = app.state.publisher
    pid = w._collect()[0][0][0]

    fake.init_error = (500, "internal_error")
    w._do_upload(pid)
    with app.state.db.session() as s:
        p = s.get(Publication, pid)
        assert p.status == PublicationStatus.SCHEDULED and p.next_attempt_at > utcnow()
        p.next_attempt_at = None

    fake.init_error = (403, "unaudited_client_can_only_post_to_private_accounts")
    w._do_upload(pid)
    with app.state.db.session() as s:
        p = s.get(Publication, pid)
        assert p.status == PublicationStatus.FAILED and "аудит" in p.error

    # повтор вручную после исправления
    fake.init_error = None
    assert c.post(f"/api/publications/{pid}/retry").status_code == 204
    w._do_upload(pid)
    with app.state.db.session() as s:
        assert s.get(Publication, pid).status == PublicationStatus.PROCESSING


def test_expired_token_refresh(env, fake):
    app, c = env
    acc_id = _connect(app, c, fake)
    with app.state.db.session() as s:
        s.get(Account, acc_id).token_expires_at = utcnow() - timedelta(minutes=1)
    with app.state.db.session() as s:
        acc = s.get(Account, acc_id)
        before = fake.token_n
        tok = app.state.accounts.access_token(s, acc)
        assert fake.token_n == before + 1 and tok == f"act.{fake.token_n}"


def test_auto_approval_schedules(env, fake):
    app, c = env
    acc_id = _connect(app, c, fake)
    sid = c.post("/api/streamers", json={"login": "autostreamer"}).json()["id"]
    c.put(f"/api/streamers/{sid}/accounts", json={"account_ids": [acc_id]})
    c.patch(f"/api/streamers/{sid}", json={"publish_enabled": True, "publish_settings": {"approval": "auto", "quiet_from": 0, "quiet_to": 0, "jitter_min": 0}})
    _import(c, sid)
    _import(c, sid)
    app.state.publisher._collect()
    q = c.get("/api/publications").json()
    assert len(q) == 2
    t0, t1 = (datetime.fromisoformat(x["scheduled_at"]) for x in q)
    assert (t1 - t0) >= timedelta(minutes=120)  # интервал по умолчанию


def test_import_rejects_bad_files(env):
    _, c = env
    sid = c.post("/api/streamers", json={"login": "x_files"}).json()["id"]
    assert c.post(f"/api/streamers/{sid}/clips/import", files={"file": ("a.exe", b"MZ", "application/x")}).status_code == 422
    assert c.post(f"/api/streamers/{sid}/clips/import", files={"file": ("a.mp4", b"", "video/mp4")}).status_code == 422


def test_delete_clip_removes_file(env):
    app, c = env
    sid = c.post("/api/streamers", json={"login": "deleter"}).json()["id"]
    clip = _import(c, sid)
    with app.state.db.session() as s:
        from clipfarm.models import Clip
        from pathlib import Path
        path = Path(s.get(Clip, clip["id"]).file_path)
    assert path.is_file()
    assert c.delete(f"/api/clips/{clip['id']}").status_code == 204
    assert not path.exists()


# ---------- расписание ----------

def test_quiet_hours():
    loc = datetime(2026, 1, 1, 3, 0).astimezone()
    assert in_quiet_hours(loc, 1, 9)
    assert not in_quiet_hours(loc, 9, 1)
    assert in_quiet_hours(datetime(2026, 1, 1, 23, 0).astimezone(), 22, 6)
    assert not in_quiet_hours(loc, 5, 5)


def test_next_slot_respects_rules(env, fake):
    app, c = env
    acc_id = _connect(app, c, fake)
    sid = c.post("/api/streamers", json={"login": "slotter"}).json()["id"]
    clip_id = _import(c, sid)["id"]
    ps = PublishSettings(per_day=2, min_interval_min=60, jitter_min=0, quiet_from=1, quiet_to=1)
    now = datetime(2026, 6, 1, 12, 0, tzinfo=timezone.utc)
    with app.state.db.session() as s:
        slots = []
        for _ in range(3):
            t = next_slot(s, acc_id, ps, now=now, rng=random.Random(1))
            slots.append(t)
            s.add(Publication(clip_id=clip_id, account_id=acc_id, scheduled_at=t))
            s.flush()
    assert slots[0] == now
    assert slots[1] - slots[0] == timedelta(minutes=60)
    assert slots[2] - slots[0] > timedelta(days=1) - timedelta(seconds=5)  # лимит 2 в сутки


def test_chunk_plan_rules():
    for size in (1, 4_000_000, 15_000_000, 50_000_123, 700_000_000, 20_000_000_000):
        chunk, n = chunk_plan(size)
        last = size - (n - 1) * chunk
        assert 1 <= n <= 1000
        assert n == 1 or 5 * 2**20 <= chunk <= 64 * 2**20
        assert last <= 128 * 2**20


def test_worker_loop_end_to_end(config, fake):
    """Настоящий фоновый цикл: «Опубликовать сейчас» → воркер сам загружает и доводит до published."""
    import time

    app = create_app(config, start_workers=True,
                     http_factory=lambda: httpx.Client(transport=httpx.MockTransport(fake.handler)))
    with TestClient(app) as c:
        app.state.publisher.interval_s = 0.2
        acc_id = _connect(app, c, fake)
        sid = c.post("/api/streamers", json={"login": "looper"}).json()["id"]
        c.put(f"/api/streamers/{sid}/accounts", json={"account_ids": [acc_id]})
        clip = _import(c, sid, size=6 * 1024 * 1024)
        c.post(f"/api/clips/{clip['id']}/publish", json={"when": "now"})
        deadline = time.time() + 20
        status = None
        while time.time() < deadline:
            # статус-поллинг каждые 10 с — подгоняем время следующей проверки
            with app.state.db.session() as s:
                s.query(Publication).filter(Publication.status == PublicationStatus.PROCESSING).update(
                    {Publication.next_attempt_at: None})
            status = c.get(f"/api/streamers/{sid}/clips").json()[0]["status"]
            if status == "published":
                break
            time.sleep(0.3)
        assert status == "published"
        assert fake.chunks == [(f"bytes 0-{6 * 1024 * 1024 - 1}/{6 * 1024 * 1024}", 6 * 1024 * 1024)]

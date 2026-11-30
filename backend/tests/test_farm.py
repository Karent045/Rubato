"""Сквозной тест «фермы»: Twitch в эфире → запись кусками → чат → моменты → ролики → монтаж.

Twitch и поток подменены: Helix — мок HTTP, поток — локальный MPEG-TS с «криком» на 30-й секунде,
чат — JSONL со всплеском KEKW. Плюс отдельный тест IRC-клиента чата на фейковом сервере.
"""

from __future__ import annotations

import asyncio
import json
import shutil
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs

import httpx
import pytest
from fastapi.testclient import TestClient

from clipfarm.app import create_app
from clipfarm.models import Clip, Recording, RecordingStatus
from clipfarm.twitch.chat import ChatHub, parse_privmsg

pytestmark = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="нужен ffmpeg")
LOGIN = "farmstreamer"


@pytest.fixture(scope="module")
def stream_ts(tmp_path_factory) -> Path:
    p = tmp_path_factory.mktemp("s") / "live.ts"
    subprocess.run([
        "ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=70",
        "-f", "lavfi", "-i", "aevalsrc='if(between(t,30,34),0.9,0.03)*sin(2*PI*440*t)':s=44100:d=70",
        "-c:v", "libx264", "-preset", "ultrafast", "-g", "30", "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", "mpegts", str(p),
    ], check=True)
    return p


class FakeTwitch:
    def __init__(self) -> None:
        self.live = True
        self.started = datetime.now(timezone.utc) - timedelta(minutes=5)
        self.clip_time: datetime | None = None

    def handler(self, req: httpx.Request) -> httpx.Response:
        host, path = req.url.host, req.url.path
        if host == "id.twitch.tv":
            return httpx.Response(200, json={"access_token": "app-token", "expires_in": 5000000})
        assert req.headers["Client-Id"] == "cid" and req.headers["Authorization"] == "Bearer app-token"
        q = parse_qs(req.url.query.decode())
        if path == "/helix/users":
            return httpx.Response(200, json={"data": [{"id": "777", "login": LOGIN, "display_name": "FarmStreamer",
                                                       "profile_image_url": "https://img/ava.png"}]})
        if path == "/helix/streams":
            data = [{"id": "s1", "user_id": "777", "user_login": LOGIN, "type": "live", "title": "Катаем ранкед",
                     "game_name": "Counter-Strike 2", "viewer_count": 1234, "started_at": self.started.isoformat(),
                     "thumbnail_url": ""}] if self.live and LOGIN in q.get("user_login", []) else []
            return httpx.Response(200, json={"data": data})
        if path == "/helix/clips":
            data = []
            if self.clip_time:
                data = [{"id": "c1", "url": "https://clips.twitch.tv/c1", "title": "ОН ЗАКРИЧАЛ", "view_count": 900,
                         "created_at": self.clip_time.isoformat(), "duration": 30, "vod_offset": None, "video_id": ""}]
            return httpx.Response(200, json={"data": data, "pagination": {}})
        return httpx.Response(404)


def test_farm_end_to_end(config, stream_ts, memory_keyring):
    tw = FakeTwitch()

    def opener(url: str):
        assert url == f"https://twitch.tv/{LOGIN}"
        return stream_ts.open("rb")

    app = create_app(config, start_workers=False, recorder_opener=opener,
                     http_factory=lambda: httpx.Client(transport=httpx.MockTransport(tw.handler)))
    with TestClient(app) as c:
        c.put("/api/secrets/twitch_client_id", json={"value": "cid"})
        c.put("/api/secrets/twitch_client_secret", json={"value": "secret"})
        sid = c.post("/api/streamers", json={"login": LOGIN}).json()["id"]
        c.patch(f"/api/streamers/{sid}", json={"edit_settings": {
            "template": "blur_center", "min_score": 35, "max_clips_per_stream": 3, "clip_min_s": 10, "clip_max_s": 25}})

        rec = app.state.recorder
        rec.segment_s = 20
        rec.chat = ChatHub(host="127.0.0.1", port=1)  # чат проверяется отдельным тестом

        async def record():
            await rec.tick()  # эфир найден → запись пошла
            assert sid in rec.sessions
            sess = rec.sessions[sid]
            await asyncio.to_thread(sess.join, 60)
            tw.live = False
            await rec.tick()  # сессия завершена и убрана
            assert sid not in rec.sessions
            await rec.chat.stop()

        asyncio.run(record())

        # профиль подтянулся из Twitch
        st = c.get(f"/api/streamers/{sid}").json()["streamer"]
        assert st["avatar_url"] == "https://img/ava.png" and st["display_name"] == "FarmStreamer"
        streams = c.get(f"/api/streamers/{sid}/streams").json()
        assert len(streams) == 1 and streams[0]["stream_id"] == "s1" and streams[0]["title"] == "Катаем ранкед"
        assert streams[0]["segments"] >= 3 and abs(streams[0]["duration_s"] - 70) < 3

        # чат со всплеском смеха через ~29 с после начала записи и клип зрителя
        with app.state.db.session() as s:
            recs = list(s.query(Recording).order_by(Recording.started_at))
            t0 = recs[0].started_at.timestamp()
            chat = Path(config.paths.root) / "chat.jsonl"
            lines = [{"t": t0 + i * 0.5, "u": f"u{i % 7}", "m": "привет", "e": []} for i in range(140)]
            lines += [{"t": t0 + 35 + i * 0.1, "u": f"v{i}", "m": "АХАХАХ KEKW", "e": ["KEKW"]} for i in range(60)]
            chat.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in lines), encoding="utf-8")
            for r in recs:
                r.chat_path = str(chat)
            tw.clip_time = recs[0].started_at + timedelta(seconds=47)

        ed = app.state.editor
        ed.live_delay_s = -3600  # «эфир» прочитан за секунду — куски датированы «будущим»
        made = 0
        while (rid := ed.next_recording()) is not None:
            made += ed.process(rid)
        assert made >= 1

        clips = c.get(f"/api/streamers/{sid}/clips").json()
        assert clips, "моменты не найдены"
        best = max(clips, key=lambda x: x["score"])
        assert 15 <= best["source_start_s"] <= 40 <= best["source_end_s"], best  # момент вокруг крика/смеха
        assert best["title"] == "ОН ЗАКРИЧАЛ"  # название взято у клипа зрителей
        assert best["signals"]["viewer_clips"] == 1 and best["signals"]["category"] == "laugh"
        assert best["render_status"] == "queued" and best["status"] == "candidate"

        tl = c.get(f"/api/streamers/{sid}/streams/s1/timeline").json()
        assert len(tl["segments"]) >= 3 and tl["viewer_clips"] and tl["clips"]
        assert max(x for x in tl["score"] if x is not None) >= 35
        assert tl["chat"][18] > 0  # точки по 2 с: всплеск около 36 с

        # монтаж найденного момента
        app.state.renderer.render_one(best["id"])
        done = next(x for x in c.get(f"/api/streamers/{sid}/clips").json() if x["id"] == best["id"])
        assert done["render_status"] == "done" and done["width"] == 1080

        # ручной ролик из выделения + быстрый предпросмотр отрезка
        pv = c.get(f"/api/streamers/{sid}/streams/s1/preview.mp4", params={"start": 50, "end": 58})
        assert pv.status_code == 200 and len(pv.content) > 5000
        mc = c.post(f"/api/streamers/{sid}/streams/s1/clip", json={"start": 50, "end": 62, "title": "Мой момент"})
        assert mc.status_code == 201, mc.text
        assert mc.json()["title"] == "Мой момент" and abs(mc.json()["duration_s"] - 12) < 1
        assert c.post(f"/api/streamers/{sid}/streams/s1/clip", json={"start": 1, "end": 2}).status_code == 422

        # повторный анализ не плодит ролики сверх лимита
        with app.state.db.session() as s:
            assert s.query(Clip).filter(Clip.origin == "auto").count() <= 3

        # удаление записей стрима
        assert c.delete(f"/api/streamers/{sid}/streams/s1").status_code == 204
        assert c.get(f"/api/streamers/{sid}/streams").json() == []


def test_backup_retention_cleanup(config):
    app = create_app(config, start_workers=False)
    with TestClient(app) as c:
        sid = c.post("/api/streamers", json={"login": "cleaner"}).json()["id"]
        f = Path(config.paths.root) / "old.ts"
        f.write_bytes(b"x" * 100)
        with app.state.db.session() as s:
            s.add(Recording(streamer_id=sid, file_path=str(f), status=RecordingStatus.PROCESSED, size_bytes=100,
                            delete_after=datetime.now(timezone.utc) - timedelta(hours=1)))
        assert app.state.recorder.cleanup() == 1
        assert not f.exists()


def test_vod_and_import_validation(config, stream_ts):
    app = create_app(config, start_workers=False)
    with TestClient(app) as c:
        sid = c.post("/api/streamers", json={"login": "vodder"}).json()["id"]
        assert c.post(f"/api/streamers/{sid}/recordings/vod", json={"url": "https://youtube.com/x"}).status_code == 422
        r = c.post(f"/api/streamers/{sid}/recordings/import", files={"file": ("Стрим 30 ноября.ts", stream_ts.read_bytes(), "video/mp2t")})
        assert r.status_code == 201, r.text
        st = c.get(f"/api/streamers/{sid}/streams").json()
        assert st[0]["kind"] == "import" and st[0]["state"] == "analyzing" and st[0]["title"] == "Стрим 30 ноября"
        # анализ импорта: без чата — по звуку
        ed = app.state.editor
        rid = ed.next_recording()
        ed.process(rid)
        tl = c.get(f"/api/streamers/{sid}/streams/{st[0]['stream_id']}/timeline").json()
        assert tl["segments"][0]["status"] == "processed"
        loud = max(range(len(tl["audio"])), key=lambda i: tl["audio"][i])
        assert 14 <= loud <= 17  # крик на 30–34 с → точки 15–16


def test_irc_chat_hub(tmp_path):
    """Анонимный IRC: PASS/NICK/JOIN, PING→PONG, теги эмоутов, запись в JSONL."""
    got: list[str] = []

    async def main():
        async def server(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
            while True:
                line = (await reader.readline()).decode().strip()
                got.append(line)
                if line.startswith("JOIN"):
                    break
            writer.write(b"PING :tmi.twitch.tv\r\n")
            msg = ("@badge-info=;display-name=Viewer1;emotes=25:5-9 :viewer1!viewer1@viewer1.tmi.twitch.tv "
                   "PRIVMSG #chan :ахах Kappa лол\r\n")
            writer.write(msg.encode())
            await writer.drain()
            await reader.readline()  # PONG
            got.append("PONG-OK")
            await asyncio.sleep(0.3)
            writer.close()

        srv = await asyncio.start_server(server, "127.0.0.1", 0)
        port = srv.sockets[0].getsockname()[1]
        hub = ChatHub(host="127.0.0.1", port=port)
        out = tmp_path / "chat.jsonl"
        await hub.join("chan", out)
        for _ in range(50):
            await asyncio.sleep(0.05)
            if hub.count("chan"):
                break
        await asyncio.sleep(0.2)
        await hub.stop()
        srv.close()
        return out

    out = asyncio.run(main())
    assert any(x.startswith("NICK justinfan") for x in got) and "JOIN #chan" in got and "PONG-OK" in got
    rec = json.loads(out.read_text(encoding="utf-8").splitlines()[0])
    assert rec["u"] == "Viewer1" and rec["m"] == "ахах Kappa лол" and rec["e"] == ["Kappa"]


def test_parse_privmsg_variants():
    assert parse_privmsg(":a!a@a PRIVMSG #x :hi") == ("x", "a", "hi", [])
    assert parse_privmsg("@emotes=1:0-1,3-4 :a!a@a PRIVMSG #x :Hi Hi") == ("x", "a", "Hi Hi", ["Hi", "Hi"])
    assert parse_privmsg(":tmi.twitch.tv 001 justinfan :Welcome") is None

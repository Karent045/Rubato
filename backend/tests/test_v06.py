"""v0.6: отметки «Клип сейчас!», !clip в чате, Telegram-бот, серверный режим."""

from __future__ import annotations

import asyncio
import json
from datetime import timedelta

import httpx
from fastapi.testclient import TestClient

from clipfarm.app import create_app
from clipfarm.config import AppConfig, Paths
from clipfarm.db import utcnow
from clipfarm.models import Account, AccountStatus, Clip, ClipStatus, LogEntry, Marker, Platform, Streamer
from clipfarm.moments.detect import ForcedMark, chat_clip_marks, pick_moments, score_series
from clipfarm.moments.signals import ChatSeries
from clipfarm.secrets import FileSecrets, SecretStore
from clipfarm.services import settings_store
from clipfarm.workers.telegram import TelegramWorker


def _chat(n: int, msgs=()) -> ChatSeries:
    return ChatSeries([0.0] * n, {k: [0.0] * n for k in ("laugh", "hype", "shock")}, list(msgs), len(msgs))


# ---------- отметки ----------

def test_forced_marks_make_clip_even_in_quiet_stream():
    n = 300
    chat = _chat(n)
    audio = [-30.0] * n
    score, parts = score_series(chat, audio, [], n)
    ms = pick_moments(score, parts, audio, chat, [], min_score=60, max_count=0, min_len=15, max_len=60,
                      forced=[ForcedMark(t=120, source="button", ids=[7]), ForcedMark(t=125, source="telegram", ids=[8])])
    assert len(ms) == 1  # две близкие отметки — один ролик
    m = ms[0]
    assert m.category == "marker" and m.start < 120 < m.end and m.end <= 129
    assert 15 <= m.end - m.start <= 60
    assert m.signals["markers"] == 2 and m.signals["marker_ids"] == [7, 8]


def test_chat_clip_command_needs_distinct_viewers():
    spam = [(10.0, "bob", "!clip"), (12.0, "bob", "!clip"), (13.0, "bob", "!клип")]
    assert chat_clip_marks(_chat(100, spam), 2) == []
    crowd = spam + [(20.0, "ann", "!CLIP это было мощно"), (80.0, "zed", "!clip")]
    marks = chat_clip_marks(_chat(100, crowd), 2)
    assert len(marks) == 1 and marks[0].t == 10.0 and marks[0].count == 2 and marks[0].source == "chat"
    assert chat_clip_marks(_chat(100, crowd), 0) == []  # выключено


def test_marker_api_requires_live(client):
    sid = client.post("/api/streamers", json={"login": "tester"}).json()["id"]
    r = client.post(f"/api/streamers/{sid}/markers", json={})
    assert r.status_code == 409
    client.app.state.recorder.sessions[sid] = object()
    try:
        r = client.post(f"/api/streamers/{sid}/markers", json={"note": "вот это да"})
        assert r.status_code == 201, r.text
        assert r.json()["source"] == "button"
    finally:
        client.app.state.recorder.sessions.pop(sid)
    assert len(client.get("/api/markers").json()) == 1
    st = client.get("/api/stats?days=7").json()
    assert st["totals"]["markers"] == 1 and len(st["days"]) == 7


# ---------- серверный режим ----------

def test_password_login(tmp_path):
    cfg = AppConfig(paths=Paths(tmp_path), password="correct-horse")
    app = create_app(cfg, start_workers=False)
    with TestClient(app) as c:
        assert c.get("/api/auth/status").json() == {"password": True, "server": False}
        assert c.get("/api/streamers").status_code == 401
        assert c.post("/api/auth/login", json={"password": "nope"}).status_code == 401
        tok = c.post("/api/auth/login", json={"password": "correct-horse"}).json()["token"]
        assert c.get("/api/streamers", headers={"X-ClipFarm-Token": tok}).status_code == 200


def test_web_ui_served(tmp_path):
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<html>clip farm</html>")
    app = create_app(AppConfig(paths=Paths(tmp_path / "d"), password="12345678", web_dir=web), start_workers=False)
    with TestClient(app) as c:
        assert "clip farm" in c.get("/").text
        assert c.get("/api/streamers").status_code == 401


def test_file_secrets(tmp_path):
    fs = FileSecrets(tmp_path / "secrets.json")
    fs.set("a", "1")
    assert fs.get("a") == "1"
    fs.delete("a")
    assert fs.get("a") is None


# ---------- Telegram ----------

class FakeTelegram:
    def __init__(self) -> None:
        self.sent: list[tuple[str, dict]] = []
        self.updates: list[dict] = []

    def handler(self, req: httpx.Request) -> httpx.Response:
        method = req.url.path.rsplit("/", 1)[-1]
        if req.headers.get("content-type", "").startswith("application/json"):
            data = json.loads(req.content or b"{}")
        else:
            data = {"multipart": True, "body": req.content}
        self.sent.append((method, data))
        if method == "getMe":
            return httpx.Response(200, json={"ok": True, "result": {"username": "clipfarm_test_bot"}})
        if method == "getUpdates":
            ups, self.updates = self.updates, []
            return httpx.Response(200, json={"ok": True, "result": ups})
        return httpx.Response(200, json={"ok": True, "result": True})


def test_telegram_link_commands_and_buttons(config, memory_keyring):
    tg = FakeTelegram()
    secrets = SecretStore()
    secrets.set("telegram_bot_token", "123:ABC")
    app = create_app(config, secrets=secrets, start_workers=False)
    db = app.state.db
    w = TelegramWorker(db, config.paths, secrets, transport=httpx.MockTransport(tg.handler),
                       is_live=lambda sid: True, poll_timeout=0)
    clip_file = config.paths.clips / "tester" / "c.mp4"
    clip_file.parent.mkdir(parents=True, exist_ok=True)
    clip_file.write_bytes(b"\0" * 2048)
    with db.session() as s:
        st = Streamer(login="tester", display_name="Tester")
        acc = Account(platform=Platform.TIKTOK, external_id="u1", display_name="tt", status=AccountStatus.OK)
        st.accounts.append(acc)
        s.add(st)
        s.flush()
        c = Clip(streamer_id=st.id, title="Лучший момент", score=88, source_start_s=0, source_end_s=20, status=ClipStatus.RENDERED,
                 file_path=str(clip_file), duration_s=20, origin="marker")
        s.add(c)
        s.commit()
        clip_id = c.id

    async def main():
        link = await w.begin_link()
        assert link["url"].startswith("https://t.me/clipfarm_test_bot?start=")
        # чужой код и чужой чат игнорируются
        await w._handle({"update_id": 1, "message": {"chat": {"id": 555, "type": "private"}, "text": "/start wrong"}})
        with db.session() as s:
            assert settings_store.load_settings(s).telegram_chat_id is None
        await w._handle({"update_id": 2, "message": {"chat": {"id": 42, "type": "private"},
                                                     "text": f"/start {link['code']}"}})
        with db.session() as s:
            st_ = settings_store.load_settings(s)
            assert st_.telegram_chat_id == "42" and st_.telegram_enabled

        await w._handle({"update_id": 3, "message": {"chat": {"id": 42}, "text": "/status"}})
        assert "В эфире: Tester" in tg.sent[-1][1]["text"]
        await w._handle({"update_id": 4, "message": {"chat": {"id": 42}, "text": "/clip"}})
        assert "Отмечено: Tester" in tg.sent[-1][1]["text"]
        with db.session() as s:
            assert s.query(Marker).one().source == "telegram"

        # новое событие «ролик готов» → видео с кнопками
        assert await w.flush_events("42") == 0  # первый проход ставит курсор
        with db.session() as s:
            s.add(LogEntry(level="INFO", source="render", message="ok", event="render_done", ref=clip_id,
                           ts=utcnow()))
            s.commit()
        assert await w.flush_events("42") == 1
        method, data = tg.sent[-1]
        assert method == "sendVideo" and data["multipart"]
        assert b"queue:%d" % clip_id in data["body"]

        # кнопка «В очередь»
        await w._handle({"update_id": 5, "callback_query": {"id": "cb", "data": f"queue:{clip_id}",
                                                            "message": {"chat": {"id": 42}}}})
        assert "В очереди" in tg.sent[-1][1]["text"]
        with db.session() as s:
            assert s.get(Clip, clip_id).status == ClipStatus.PENDING_PUBLISH
        # из чужого чата кнопки не работают
        n = len(tg.sent)
        await w._handle({"update_id": 6, "callback_query": {"id": "x", "data": f"del:{clip_id}",
                                                            "message": {"chat": {"id": 1}}}})
        assert len(tg.sent) == n
        await w.stop()

    with TestClient(app):
        asyncio.run(main())


def test_marker_becomes_clip_in_analysis(config, tmp_path):
    """Тихий кусок без всплесков: роликов нет, но отметка «Клип сейчас!» даёт ролик и связывается с ним."""
    import subprocess

    from clipfarm.models import Recording, RecordingStatus
    from clipfarm.services.moments import analyze_recording

    src = tmp_path / "quiet.ts"
    subprocess.run([
        "ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25:duration=60",
        "-f", "lavfi", "-i", "sine=frequency=300:duration=60", "-c:v", "libx264", "-preset", "ultrafast",
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", "mpegts", str(src)], check=True)
    app = create_app(config, start_workers=False)
    db = app.state.db
    start = utcnow() - timedelta(minutes=5)
    with db.session() as s:
        st = Streamer(login="m", display_name="M", edit_settings={"auto_render": False})
        s.add(st)
        s.flush()
        rec = Recording(streamer_id=st.id, started_at=start, status=RecordingStatus.DONE, kind="live",
                        file_path=str(src), duration_s=60)
        s.add(rec)
        s.add(Marker(streamer_id=st.id, ts=start + timedelta(seconds=40), source="button"))
        s.add(Marker(streamer_id=st.id, ts=start - timedelta(minutes=20), source="button"))  # другая часть
        s.commit()
        clips = analyze_recording(s, rec, config.paths, twitch=None, llm=None)
        s.commit()
        assert len(clips) == 1
        c = clips[0]
        assert c.origin == "marker" and c.source_start_s < 40 < c.source_end_s
        linked = s.query(Marker).filter(Marker.clip_id.is_not(None)).all()
        assert [m.clip_id for m in linked] == [c.id]


# ---------- субтитры по кнопке ----------

def test_subtitles_wanted_modes():
    from clipfarm.services.studio import subtitles_wanted

    c = Clip()
    assert subtitles_wanted(c, True, "manual") is False
    assert subtitles_wanted(c, True, "auto") is True
    assert subtitles_wanted(c, False, "auto") is False
    c.subtitles = True
    assert subtitles_wanted(c, False, "manual") is True
    c.subtitles = False
    assert subtitles_wanted(c, True, "auto") is False


def test_transcribe_api_groq(tmp_path):
    import subprocess

    from clipfarm.render.subtitles import transcribe_api

    src = tmp_path / "a.mp4"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=500:duration=3",
                    "-c:a", "aac", str(src)], check=True)
    seen = {}

    def handler(req: httpx.Request) -> httpx.Response:
        seen["auth"] = req.headers["authorization"]
        seen["body"] = req.content
        return httpx.Response(200, json={"text": "привет чат", "words": [
            {"word": " привет", "start": 0.1, "end": 0.5}, {"word": "чат", "start": 0.5, "end": 0.9}]})

    words = transcribe_api(src, api_key="gsk_test", ffmpeg="ffmpeg", http=httpx.Client(transport=httpx.MockTransport(handler)))
    assert [(w.text, w.start) for w in words] == [("привет", 0.1), ("чат", 0.5)]
    assert seen["auth"] == "Bearer gsk_test"
    assert b"whisper-large-v3" in seen["body"] and b'name="timestamp_granularities[]"' in seen["body"]
    assert b"OggS" in seen["body"]  # звук сжат перед отправкой


def test_apply_subtitles_rerenders_with_cloud_words(config, tmp_path, monkeypatch):
    import subprocess

    import clipfarm.render.subtitles as subs
    from clipfarm.services.studio import build_spec

    src = tmp_path / "c.mp4"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25:duration=4",
                    "-f", "lavfi", "-i", "sine=duration=4", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-shortest", str(src)], check=True)
    calls = []
    monkeypatch.setattr(subs, "transcribe_api", lambda *a, **k: calls.append(k["model"]) or [subs.Word(0.2, 0.8, "ЭЙС")])
    secrets = SecretStore()
    secrets.set("groq_api_key", "gsk_x")
    app = create_app(config, secrets=secrets, start_workers=False)
    with TestClient(app) as c:
        sid = c.post("/api/streamers", json={"login": "subs"}).json()["id"]
        with app.state.db.session() as s:
            clip = Clip(streamer_id=sid, title="t", score=50, source_start_s=0, source_end_s=4, source_path=str(src),
                        file_path=str(src), status=ClipStatus.RENDERED)
            s.add(clip)
            s.commit()
            cid = clip.id
        # по умолчанию (вручную) — субтитров нет и распознавание не вызывается
        with app.state.db.session() as s:
            spec = build_spec(s, s.get(Clip, cid), config.paths, tmp_path, secrets=secrets)
            assert spec.subs_ass is None and calls == []
        r = c.post(f"/api/clips/{cid}/subtitles", json={"enabled": True})
        assert r.status_code == 200, r.text
        assert r.json()["subtitles"] is True and r.json()["render_status"] == "queued"
        with app.state.db.session() as s:
            spec = build_spec(s, s.get(Clip, cid), config.paths, tmp_path, secrets=secrets)
            s.commit()
            assert spec.subs_ass is not None and calls == ["whisper-large-v3"]
            assert s.get(Clip, cid).words[0]["text"] == "ЭЙС"
            build_spec(s, s.get(Clip, cid), config.paths, tmp_path, secrets=secrets)
            assert calls == ["whisper-large-v3"]  # распознанное кешируется


def test_titles_hear_streamer_speech(config, tmp_path):
    """LLM получает расшифровку речи; распознанные слова сохраняются для будущих субтитров."""
    import subprocess

    from clipfarm.models import Recording, RecordingStatus
    from clipfarm.render.subtitles import Word
    from clipfarm.services.moments import analyze_recording

    src = tmp_path / "q.ts"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25:duration=50",
                    "-f", "lavfi", "-i", "sine=duration=50", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-f", "mpegts", str(src)], check=True)

    class FakeLLM:
        def __init__(self):
            self.user = ""

        def complete_json(self, system, user, max_tokens=0):
            self.user = user
            assert "НЕ КАПСОМ" in system
            return {"items": [{"id": 0, "title": "Строго тащит клатч 1 в 3", "description": "d", "hashtags": ["cs2"]}]}

    llm = FakeLLM()
    app = create_app(config, start_workers=False)
    start = utcnow() - timedelta(minutes=5)
    with app.state.db.session() as s:
        st = Streamer(login="strogo", display_name="StRoGo", edit_settings={"auto_render": False})
        s.add(st)
        s.flush()
        rec = Recording(streamer_id=st.id, started_at=start, status=RecordingStatus.DONE, kind="live",
                        file_path=str(src), duration_s=50)
        s.add(rec)
        s.add(Marker(streamer_id=st.id, ts=start + timedelta(seconds=30), source="button"))
        s.commit()
        clips = analyze_recording(s, rec, config.paths, twitch=None, llm=llm,
                                  speech=lambda p: [Word(0.5, 1.2, "один"), Word(1.2, 2.0, "в"), Word(2.0, 2.6, "трёх")])
        assert len(clips) == 1
        assert clips[0].title == "Строго тащит клатч 1 в 3"
        assert "один в трёх" in llm.user
        assert [w["text"] for w in clips[0].words] == ["один", "в", "трёх"]


def test_chat_phrase_title():
    from clipfarm.moments.detect import Moment, heuristic_title

    msgs = [(10.0, f"u{i}", "он реально поставил всё") for i in range(5)] + [(11.0, f"x{i}", "KEKW") for i in range(9)]
    m = Moment(start=5, end=20, peak=10, score=80, category="laugh", signals={})
    assert heuristic_title(m, 0, "StRoGo", chat=_chat(60, msgs)) == "StRoGo: чат пишет «он реально поставил всё»"


def test_video_download_has_filename(client, config):
    with client.app.state.db.session() as s:
        st = Streamer(login="dl", display_name="DL")
        s.add(st)
        s.flush()
        f = config.paths.clips / "dl" / "x.mp4"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(b"\0" * 100)
        c = Clip(streamer_id=st.id, title="Клатч 1 в 3 🔥 / финал", score=1, source_start_s=0, source_end_s=1,
                 file_path=str(f), status=ClipStatus.RENDERED)
        s.add(c)
        s.commit()
        cid = c.id
    r = client.get(f"/api/clips/{cid}/video?download=1")
    assert r.status_code == 200
    cd = r.headers["content-disposition"]
    assert cd.startswith("attachment") and "%D0%9A%D0%BB%D0%B0%D1%82%D1%87" in cd  # «Клатч», UTF-8
    assert "content-disposition" not in client.get(f"/api/clips/{cid}/video").headers


def _quiet_ts(tmp_path, dur=120):
    import subprocess

    src = tmp_path / "quiet.ts"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"testsrc2=size=640x360:rate=25:duration={dur}",
                    "-f", "lavfi", "-i", f"sine=duration={dur}", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-f", "mpegts", str(src)], check=True)
    return src


def test_speech_scan_finds_funny_moment_without_chat(config, tmp_path):
    """Чата нет, звук ровный — ИИ находит смешное по расшифровке, слова сразу готовы для субтитров."""
    from clipfarm.models import Recording, RecordingStatus
    from clipfarm.moments.speech import PICK_SYSTEM, Transcript
    from clipfarm.render.subtitles import Word
    from clipfarm.services.moments import analyze_recording

    src = _quiet_ts(tmp_path)
    words = [Word(50 + i * 0.5, 50.4 + i * 0.5, t) for i, t in enumerate(
        ["я", "поставил", "всё", "на", "красное", "и", "проиграл", "ахахаха", "капец"])]
    tr = Transcript(words=words, segments=[(50, 55, "я поставил всё на красное и проиграл ахахаха капец")])
    seen = {}

    class FakeLLM:
        def complete_json(self, system, user, max_tokens=0):
            if system == PICK_SYSTEM:
                seen["pick"] = user
                return {"moments": [{"start": 45, "end": 70, "score": 88, "category": "laugh",
                                     "title": "Строго поставил всё на красное", "why": "смешно"}]}
            return {"items": []}

    app = create_app(config, start_workers=False)
    with app.state.db.session() as s:
        st = Streamer(login="sp", display_name="StRoGo", edit_settings={"auto_render": False, "guarantee_clip": False})
        s.add(st)
        s.flush()
        rec = Recording(streamer_id=st.id, started_at=utcnow() - timedelta(minutes=5), status=RecordingStatus.DONE,
                        kind="live", file_path=str(src), duration_s=120)
        s.add(rec)
        s.commit()
        clips = analyze_recording(s, rec, config.paths, twitch=None, llm=FakeLLM(), scan=lambda p: tr)
        assert "[50-55] я поставил всё на красное" in seen["pick"]
        assert len(clips) == 1
        c = clips[0]
        assert c.title == "Строго поставил всё на красное"
        assert c.source_start_s == 45 and 24 <= c.duration_s <= 26
        assert c.words[0] == {"start": 5.0, "end": 5.4, "text": "я"}  # время относительно начала ролика


def test_laughter_in_speech_raises_score():
    from clipfarm.moments.speech import Transcript, speech_series
    from clipfarm.render.subtitles import Word

    tr = Transcript(words=[Word(30, 31, "ахахах"), Word(31, 32, "хаха"), Word(70, 71, "бля")])
    sp = speech_series(tr, 100)
    base, _ = score_series(_chat(100), [-30.0] * 100, [], 100)
    with_speech, parts = score_series(_chat(100), [-30.0] * 100, [], 100, sp)
    assert with_speech[31] > base[31] + 30 and with_speech[70] > base[70] + 10
    assert with_speech[5] == base[5]


def test_quiet_part_still_gives_one_clip(config, tmp_path):
    from clipfarm.models import Recording, RecordingStatus
    from clipfarm.services.moments import analyze_recording

    src = _quiet_ts(tmp_path, 90)
    app = create_app(config, start_workers=False)
    with app.state.db.session() as s:
        st = Streamer(login="qq", display_name="Q", edit_settings={"auto_render": False})
        s.add(st)
        s.flush()
        rec = Recording(streamer_id=st.id, started_at=utcnow() - timedelta(minutes=5), status=RecordingStatus.DONE,
                        kind="live", file_path=str(src), duration_s=90)
        s.add(rec)
        s.commit()
        # ровный тон без пиков: оценка ~0 → гарантия не берёт откровенную пустоту
        assert analyze_recording(s, rec, config.paths, twitch=None, llm=None) == []


def test_old_per_stream_limit_migrated():
    from clipfarm.schemas import EditSettings

    old = EditSettings.model_validate({"max_clips_per_stream": 8, "min_score": 60})
    assert old.max_clips_per_stream == 200 and old.min_score == 45 and old.clips_per_hour == 8
    custom = EditSettings.model_validate({"max_clips_per_stream": 8, "clips_per_hour": 3})
    assert custom.max_clips_per_stream == 8


def test_purge_keeps_clips_and_unprocessed(client, config):
    from clipfarm.models import Recording, RecordingStatus

    d = config.paths.recordings
    d.mkdir(parents=True, exist_ok=True)
    done, fresh, clipf = d / "a.ts", d / "b.ts", config.paths.clips / "c.mp4"
    clipf.parent.mkdir(parents=True, exist_ok=True)
    for f in (done, fresh, clipf):
        f.write_bytes(b"\0" * 1000)
    with client.app.state.db.session() as s:
        st = Streamer(login="pg", display_name="PG")
        s.add(st)
        s.flush()
        s.add(Recording(streamer_id=st.id, started_at=utcnow(), status=RecordingStatus.PROCESSED, file_path=str(done)))
        s.add(Recording(streamer_id=st.id, started_at=utcnow(), status=RecordingStatus.DONE, file_path=str(fresh)))
        s.add(Clip(streamer_id=st.id, title="c", score=1, source_start_s=0, source_end_s=1, file_path=str(clipf),
                   source_path=str(clipf), status=ClipStatus.RENDERED))
        s.commit()
    r = client.post("/api/recordings/purge").json()
    assert r["deleted"] == 1
    assert not done.exists() and fresh.exists() and clipf.exists()


def test_keep_hours_schedules_deletion(config, tmp_path):
    from clipfarm.models import Recording, RecordingStatus
    from clipfarm.services import settings_store
    from clipfarm.services.moments import analyze_recording

    src = _quiet_ts(tmp_path, 30)
    app = create_app(config, start_workers=False)
    with app.state.db.session() as s:
        cfg = settings_store.load_settings(s)
        cfg.recordings_keep_h = 2
        settings_store.save_settings(s, cfg)
        st = Streamer(login="kh", display_name="K", edit_settings={"auto_render": False})
        s.add(st)
        s.flush()
        rec = Recording(streamer_id=st.id, started_at=utcnow(), status=RecordingStatus.DONE, kind="live",
                        file_path=str(src), duration_s=30)
        s.add(rec)
        s.commit()
        analyze_recording(s, rec, config.paths, twitch=None, llm=None)
        assert rec.status == RecordingStatus.PROCESSED
        assert timedelta(hours=1.9) < rec.delete_after - utcnow() <= timedelta(hours=2)


def test_disk_usage(client, config):
    f = config.paths.clips / "s" / "a.mp4"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_bytes(b"\0" * 5000)
    d = client.get("/api/system/disk").json()
    assert d["total"] > d["free"] > 0 and d["clips"] >= 5000 and d["clips_files"] >= 1
    assert d["recordings_limit"] <= d["total"]


def test_purge_all_keeps_live_recording_and_clips(client, config):
    import os
    import time

    from clipfarm.models import Recording, RecordingStatus

    d = config.paths.recordings
    d.mkdir(parents=True, exist_ok=True)
    done, live, orphan, clipf = d / "done.ts", d / "live.ts", d / "old_orphan.ts", config.paths.clips / "k.mp4"
    clipf.parent.mkdir(parents=True, exist_ok=True)
    for f in (done, live, orphan, clipf):
        f.write_bytes(b"\0" * 1000)
    old = time.time() - 7200
    os.utime(orphan, (old, old))
    os.utime(live, (old, old))  # даже «старый» файл идущей записи не трогаем
    with client.app.state.db.session() as s:
        st = Streamer(login="pa", display_name="PA")
        s.add(st)
        s.flush()
        s.add(Recording(streamer_id=st.id, started_at=utcnow(), status=RecordingStatus.DONE, file_path=str(done)))
        s.add(Recording(streamer_id=st.id, started_at=utcnow(), status=RecordingStatus.RECORDING, file_path=str(live)))
        s.add(Clip(streamer_id=st.id, title="k", score=1, source_start_s=0, source_end_s=1, file_path=str(clipf),
                   source_path=str(clipf), status=ClipStatus.RENDERED))
        s.commit()
    assert client.post("/api/recordings/purge").json()["deleted"] == 0  # без all — не нарезанное не трогаем
    r = client.post("/api/recordings/purge?all=true").json()
    assert r["deleted"] == 2
    assert not done.exists() and not orphan.exists() and live.exists() and clipf.exists()


def test_editor_round_robin_between_streamers(config):
    from clipfarm.models import Recording, RecordingStatus
    from clipfarm.workers.editor import EditorWorker

    app = create_app(config, start_workers=False)
    db = app.state.db
    old = utcnow() - timedelta(hours=3)
    with db.session() as s:
        a = Streamer(login="a1", display_name="A")
        b = Streamer(login="b1", display_name="B")
        s.add_all([a, b])
        s.flush()
        s.add(Recording(streamer_id=a.id, started_at=old - timedelta(minutes=10), status=RecordingStatus.PROCESSED,
                        kind="live", duration_s=600, file_path="x.ts", analyzed_at=utcnow() - timedelta(minutes=1)))
        for k in range(3):
            s.add(Recording(streamer_id=a.id, started_at=old + timedelta(minutes=10 * k), status=RecordingStatus.DONE,
                            kind="live", duration_s=600, file_path="x.ts"))
        rb = Recording(streamer_id=b.id, started_at=utcnow() - timedelta(minutes=40), status=RecordingStatus.DONE,
                       kind="live", duration_s=600, file_path="x.ts")
        s.add(rb)
        s.commit()
        rb_id = rb.id
    w = EditorWorker(db, config.paths, None, app.state.secrets)
    assert w.next_recording() == rb_id  # B ещё не обрабатывали — идёт раньше, хотя у A части старше


def test_cleanup_drops_old_uncut_parts_when_disk_full(config, monkeypatch):
    import shutil as _sh
    from collections import namedtuple

    from clipfarm.models import Recording, RecordingStatus

    app = create_app(config, start_workers=False)
    d = config.paths.recordings
    d.mkdir(parents=True, exist_ok=True)
    now = utcnow()
    with app.state.db.session() as s:
        st = Streamer(login="cl", display_name="CL")
        s.add(st)
        s.flush()
        files = []
        for k, (status, age) in enumerate([(RecordingStatus.DONE, 300), (RecordingStatus.DONE, 200),
                                           (RecordingStatus.PROCESSED, 100), (RecordingStatus.DONE, 5)]):
            f = d / f"p{k}.ts"
            f.write_bytes(b"\0" * 1000)
            files.append(f)
            s.add(Recording(streamer_id=st.id, started_at=now - timedelta(minutes=age), status=status,
                            file_path=str(f), size_bytes=1000, kind="live"))
        s.commit()
    DU = namedtuple("DU", "total used free")
    # диск почти полный: свободно 1 ГБ из 20
    monkeypatch.setattr(_sh, "disk_usage", lambda p: DU(20 * 1024 ** 3, 19 * 1024 ** 3, 1 * 1024 ** 3))
    with TestClient(app):
        removed = app.state.recorder.cleanup()
    # нарезанная и все старые не нарезанные удалены, свежая (5 мин) — нет
    assert removed == 3
    assert [f.exists() for f in files] == [False, False, False, True]


def test_pick_quality():
    from clipfarm.workers.recorder import pick_quality

    streams = {"best": 1, "1080p60": 1, "720p60": 1, "720p": 1, "480p": 1, "worst": 1}
    assert pick_quality(streams, "720p") == "720p"
    assert pick_quality({"best": 1, "720p60": 1}, "720p") == "720p60"
    assert pick_quality(streams, "best") == "best"
    assert pick_quality({"best": 1}, "480p") == "best"


def test_emergency_free_space_on_start(config, monkeypatch):
    import os
    import shutil as _sh
    from collections import namedtuple

    from clipfarm.__main__ import emergency_free_space

    d = config.paths.recordings / "s"
    d.mkdir(parents=True, exist_ok=True)
    olds = []
    for k in range(3):
        f = d / f"r{k}.ts"
        f.write_bytes(b"\0" * 10)
        os.utime(f, (1000 + k, 1000 + k))
        olds.append(f)
    clipf = config.paths.clips / "c.mp4"
    clipf.parent.mkdir(parents=True, exist_ok=True)
    clipf.write_bytes(b"\0")
    DU = namedtuple("DU", "total used free")
    state = {"free": 0}

    def fake_du(p):
        return DU(100, 100 - state["free"], state["free"])

    real_unlink = type(olds[0]).unlink

    def unlink(self, *a, **k):
        real_unlink(self, *a, **k)
        state["free"] += 1

    monkeypatch.setattr(_sh, "disk_usage", fake_du)
    monkeypatch.setattr(type(olds[0]), "unlink", unlink)
    assert emergency_free_space(config.paths, need=2) == 2
    assert [f.exists() for f in olds] == [False, False, True] and clipf.exists()

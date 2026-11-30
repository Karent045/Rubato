"""Студия оформления: стили, шрифты, баннеры, предпросмотр и настоящий рендер ffmpeg."""

from __future__ import annotations

import io
import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from clipfarm.app import create_app
from clipfarm.models import Clip
from clipfarm.render.fonts import BUILTIN, BUILTIN_DIR
from clipfarm.render.subtitles import Word, build_ass, group_words

pytestmark = pytest.mark.skipif(not shutil.which("ffmpeg") or not shutil.which("ffprobe"), reason="нужен ffmpeg")


@pytest.fixture(scope="module")
def sample_video(tmp_path_factory) -> Path:
    p = tmp_path_factory.mktemp("v") / "stream.mp4"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=12",
                    "-f", "lavfi", "-i", "sine=frequency=440:duration=12", "-c:v", "libx264", "-preset", "ultrafast",
                    "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(p)], check=True)
    return p


@pytest.fixture
def env(config):
    app = create_app(config, start_workers=False)
    with TestClient(app) as c:
        sid = c.post("/api/streamers", json={"login": "studio_test"}).json()["id"]
        yield app, c, sid


def _png_banner(color=(220, 40, 90)) -> bytes:
    im = Image.new("RGB", (800, 240), color)
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


def test_styles_crud_and_cards(env):
    _, c, _ = env
    styles = c.get("/api/studio/styles").json()
    ids = [s["id"] for s in styles]
    assert "hype_yellow" in ids and all(s["builtin"] for s in styles)
    card = c.get("/api/studio/styles/hype_yellow/card.jpg")
    assert card.status_code == 200 and card.headers["content-type"] == "image/jpeg"

    base = next(s for s in styles if s["id"] == "neon")
    mine = c.post("/api/studio/styles", json={**base, "name": "Мой неон", "builtin": True}).json()
    assert mine["id"].startswith("my_") and mine["builtin"] is False
    mine["title"]["color"] = "#FF0000"
    assert c.put(f"/api/studio/styles/{mine['id']}", json=mine).json()["title"]["color"] == "#FF0000"
    assert c.put("/api/studio/styles/neon", json=mine).status_code == 422  # встроенный не меняется
    bad = {**mine, "title": {**mine["title"], "color": "red"}}
    assert c.post("/api/studio/styles", json=bad).status_code == 422
    assert c.post("/api/studio/style-card.jpg", json=mine).status_code == 200
    assert c.delete(f"/api/studio/styles/{mine['id']}").status_code == 204
    assert mine["id"] not in [s["id"] for s in c.get("/api/studio/styles").json()]


def test_fonts(env):
    _, c, _ = env
    fonts = c.get("/api/studio/fonts").json()
    assert len([f for f in fonts if f["builtin"]]) == len(BUILTIN)
    ttf = (BUILTIN_DIR / "RussoOne.ttf").read_bytes()
    r = c.post("/api/studio/fonts", files={"file": ("Мой шрифт.ttf", ttf, "font/ttf")})
    assert r.status_code == 201 and r.json()["family"] == "Russo One"
    assert c.post("/api/studio/fonts", files={"file": ("x.ttf", b"not a font", "font/ttf")}).status_code == 422
    assert c.get(f"/api/studio/fonts/{r.json()['id']}/sample.png").status_code == 200
    assert c.delete("/api/studio/fonts/russo_one").status_code == 403
    assert c.delete(f"/api/studio/fonts/{r.json()['id']}").status_code == 204


def test_banners(env):
    _, c, _ = env
    r = c.post("/api/studio/banners", files={"file": ("Реклама.png", _png_banner(), "image/png")})
    assert r.status_code == 201, r.text
    b = r.json()
    assert b["kind"] == "image" and b["width"] == 800 and b["name"] == "Реклама"
    assert c.get(f"/api/studio/banners/{b['id']}/thumb.jpg").status_code == 200
    assert c.post("/api/studio/banners", files={"file": ("x.exe", b"MZ", "application/x")}).status_code == 422
    assert c.delete(f"/api/studio/banners/{b['id']}").status_code == 204
    assert c.get("/api/studio/banners").json() == []


def test_preview_and_full_render(env, sample_video):
    app, c, sid = env
    bid = c.post("/api/studio/banners", files={"file": ("ad.png", _png_banner(), "image/png")}).json()["id"]
    c.patch(f"/api/streamers/{sid}", json={"edit_settings": {
        "template": "webcam_top", "banner_enabled": True, "banner_id": bid, "banner_duration_s": 4, "style_id": "neon"}})
    clip = c.post(f"/api/streamers/{sid}/clips/import",
                  files={"file": ("Эпичный момент.mp4", sample_video.read_bytes(), "video/mp4")}).json()
    assert clip["render_status"] == "queued" and clip["status"] == "candidate"  # авто-монтаж включён по умолчанию

    r = c.post("/api/studio/preview.jpg", json={"streamer_id": sid, "at_s": 6})
    assert r.status_code == 200, r.text
    assert r.headers["x-layout"] == "blur_center"  # лица в тестовом видео нет → запасная раскладка
    s0, d0 = (float(x) for x in r.headers["x-banner"].split(","))
    assert abs(s0 - 4.0) < 0.01 and d0 == 4  # баннер ровно посередине 12-секундного ролика
    img = Image.open(io.BytesIO(r.content))
    assert img.size == (540, 960)
    # несохранённый стиль из редактора тоже рисуется
    style = c.get("/api/studio/styles").json()[0]
    assert c.post("/api/studio/preview.jpg", json={"streamer_id": sid, "at_s": 1, "style": style,
                                                     "edit": {"title_mode": "hook"}}).status_code == 200

    app.state.renderer.render_one(clip["id"])
    out = c.get(f"/api/streamers/{sid}/clips").json()[0]
    assert out["render_status"] == "done", out["render_error"]
    assert out["status"] == "rendered" and out["width"] == 1080 and out["height"] == 1920
    assert any("Вебка не найдена" in n for n in out["render_notes"])
    with app.state.db.session() as s:
        cl = s.get(Clip, clip["id"])
        assert Path(cl.source_path).is_file() and cl.file_path.endswith("_cf.mp4")
    v = c.get(f"/api/clips/{clip['id']}/video")
    assert v.status_code == 200 and len(v.content) > 10_000

    # перемонтаж и отмена
    assert c.post(f"/api/clips/{clip['id']}/render").json()["render_status"] == "queued"
    assert c.post(f"/api/clips/{clip['id']}/render/cancel").status_code == 204
    assert c.post(f"/api/streamers/{sid}/render-all").json()["queued"] == 1
    assert c.get(f"/api/clips/{clip['id']}/frame.jpg").status_code == 200


def test_manual_webcam_layout(env, sample_video):
    _, c, sid = env
    c.patch(f"/api/streamers/{sid}", json={"edit_settings": {
        "auto_render": False, "webcam_mode": "manual", "webcam_rect": {"x": 0.7, "y": 0.65, "w": 0.28, "h": 0.32}}})
    c.post(f"/api/streamers/{sid}/clips/import", files={"file": ("a.mp4", sample_video.read_bytes(), "video/mp4")})
    r = c.post("/api/studio/preview.jpg", json={"streamer_id": sid, "at_s": 2})
    assert r.status_code == 200 and r.headers["x-layout"] == "webcam_top"
    assert c.post(f"/api/streamers/{sid}/detect-webcam").json()["found"] is False


def test_ass_generation():
    words = [Word(0.0, 0.3, "вот"), Word(0.35, 0.6, "это"), Word(0.7, 1.0, "да!"), Word(2.5, 2.8, "ещё")]
    groups = group_words(words, 3)
    assert [len(g) for g in groups] == [3, 1]  # конец фразы и пауза начинают новую строку
    from clipfarm.render.styles import SubsStyle

    ass = build_ass(words, SubsStyle(), "Montserrat Black")
    assert "Style: Sub,Montserrat Black,78" in ass
    assert ass.count("Dialogue:") == 4
    assert "{\\c&H0000E6FF" in ass  # подсветка текущего слова (#FFE600 в BGR)
    assert "ВОТ" in ass  # капс по умолчанию


def test_webcam_save_does_not_clobber_user_changes(env):
    """Регрессия: долгий поиск вебки не должен затирать настройки, изменённые пользователем за это время."""
    app, c, sid = env
    from clipfarm.models import Streamer
    from clipfarm.services.studio import save_edit_keys

    with app.state.db.session() as s:
        st = s.get(Streamer, sid)
        _ = st.edit_settings  # «старая» копия, прочитанная до долгой операции
        c.patch(f"/api/streamers/{sid}", json={"edit_settings": {"banner_enabled": True, "banner_id": 5}})
        save_edit_keys(s, st, {"webcam_auto": {"x": 0.1, "y": 0.1, "w": 0.2, "h": 0.2}})
    es = c.get(f"/api/streamers/{sid}").json()["streamer"]["edit_settings"]
    assert es["banner_enabled"] is True and es["banner_id"] == 5 and es["webcam_auto"]["w"] == 0.2

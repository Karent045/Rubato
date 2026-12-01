"""Студия оформления: стили, шрифты, баннеры и сборка параметров рендера ролика."""

from __future__ import annotations

import logging
import secrets
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import Paths
from ..models import Banner, Clip, Setting, Streamer
from ..render import fonts as fontlib
from ..render.pipeline import BannerSpec, RenderSpec, banner_box, copy_font
from ..render.styles import BUILTIN_STYLES, Style, builtin
from ..render.subtitles import Word, build_ass, transcribe, whisper_available
from ..render.text import hex_rgb, render_sub_preview, render_title
from ..render.webcam import detect_webcam, face_in_rect, region_is_calm
from ..schemas import EditSettings
from . import media, settings_store

log = logging.getLogger("clipfarm.studio")
_STYLES_KEY = "styles"


# ---------- стили ----------

def custom_styles(s: Session) -> list[Style]:
    row = s.get(Setting, _STYLES_KEY)
    out = []
    for d in (row.value if row and isinstance(row.value, list) else []):
        try:
            out.append(Style.model_validate({**d, "builtin": False}))
        except ValueError:
            continue
    return out


def all_styles(s: Session) -> list[Style]:
    return [*BUILTIN_STYLES, *custom_styles(s)]


def get_style(s: Session, style_id: str) -> Style:
    return builtin(style_id) or next((x for x in custom_styles(s) if x.id == style_id), None) or BUILTIN_STYLES[0]


def _save_custom(s: Session, styles: list[Style]) -> None:
    data = [x.model_dump(mode="json") for x in styles]
    row = s.get(Setting, _STYLES_KEY)
    if row is None:
        s.add(Setting(key=_STYLES_KEY, value=data))
    else:
        row.value = data


def upsert_style(s: Session, data: dict[str, Any], style_id: str | None = None) -> Style:
    styles = custom_styles(s)
    sid = style_id or f"my_{secrets.token_hex(4)}"
    if builtin(sid):
        raise ValueError("Встроенный стиль нельзя изменить — сделайте копию")
    st = Style.model_validate({**data, "id": sid, "builtin": False})
    styles = [x for x in styles if x.id != sid] + [st]
    _save_custom(s, styles)
    return st


def delete_style(s: Session, style_id: str) -> None:
    _save_custom(s, [x for x in custom_styles(s) if x.id != style_id])


def style_card(style: Style, data_root: Path, *, w: int = 360, h: int = 640) -> Image.Image:
    """Карточка-превью стиля: «стрим» с вебкой, заголовок и строка субтитров."""
    img = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(img)
    for y in range(h):  # фон-«игра»: тёплый градиент
        k = y / h
        d.line([(0, y), (w, y)], fill=(int(214 - 90 * k), int(160 - 80 * k), int(96 - 40 * k)))
    cam_h = int(h * 0.33)
    for y in range(cam_h):  # «вебка»
        k = y / cam_h
        d.line([(0, y), (w, y)], fill=(int(40 + 30 * k), int(48 + 30 * k), int(70 + 40 * k)))
    d.ellipse((w * 0.36, cam_h * 0.22, w * 0.64, cam_h * 0.78), fill=(236, 200, 170))
    d.rounded_rectangle((w * 0.22, cam_h * 0.7, w * 0.78, cam_h * 1.05), radius=30, fill=(90, 100, 130))
    img = img.convert("RGBA")
    scale = w / 1080
    tf = fontlib.resolve(style.title.font, data_root)
    title = render_title("Нереальный клатч 1 в 5", tf.path, style.title, max_w=1080 - 90)
    if title:
        title = title.resize((int(title.width * scale), int(title.height * scale)), Image.LANCZOS)
        img.alpha_composite(title, ((w - title.width) // 2, cam_h + 10))
    if style.subs.enabled:
        sf = fontlib.resolve(style.subs.font, data_root)
        words = ["это", "просто", "легенда"][: max(1, min(3, style.subs.words_per_line))]
        sub = render_sub_preview(words, min(1, len(words) - 1), sf.path, style.subs, scale=scale * 1.0)
        y = int(h * {"low": 0.70, "middle": 0.54, "high": 0.4}[style.subs.position])
        img.alpha_composite(sub, ((w - sub.width) // 2, y))
    if style.progress_bar:
        ImageDraw.Draw(img).rectangle((0, h - 6, int(w * 0.62), h), fill=(*hex_rgb(style.progress_color), 255))
    return img


# ---------- баннеры ----------

IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp"}
VIDEO_EXT = {".mp4", ".webm", ".mov", ".mkv"}


def banners_dir(paths: Paths) -> Path:
    d = paths.root / "banners"
    d.mkdir(parents=True, exist_ok=True)
    return d


def inspect_banner(path: Path, paths: Paths) -> dict[str, Any]:
    ext = path.suffix.lower()
    if ext in IMAGE_EXT:
        with Image.open(path) as im:
            im.load()
            alpha = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
            if alpha:
                a = im.convert("RGBA").getchannel("A")
                alpha = a.getextrema()[0] < 250
            return {"kind": "image", "width": im.width, "height": im.height, "duration_s": None, "has_alpha": bool(alpha)}
    p = media.probe(path, paths)
    if not p.width or not p.height:
        raise ValueError("Не удалось прочитать видео баннера")
    return {"kind": "gif" if ext == ".gif" else "video", "width": p.width, "height": p.height,
            "duration_s": p.duration_s, "has_alpha": False}


def banner_thumb(path: Path, kind: str, out: Path, paths: Paths) -> bool:
    if kind == "image":
        with Image.open(path) as im:
            im = im.convert("RGBA")
            im.thumbnail((480, 480))
            bg = Image.new("RGBA", im.size, (30, 30, 40, 255))
            bg.alpha_composite(im)
            bg.convert("RGB").save(out, quality=85)
        return True
    return media.make_thumbnail(path, out, paths, at_s=0.5)


# ---------- сборка рендера ----------

class RenderPrepError(Exception):
    pass


def _source(clip: Clip) -> Path:
    src = Path(clip.source_path or clip.file_path or "")
    if not src.is_file():
        raise RenderPrepError("Исходный файл ролика не найден")
    return src


WEBCAM_DETECTOR_VERSION = 2


def ensure_webcam(s: Session, st: Streamer, es: EditSettings, src: Path, duration: float, paths: Paths) -> dict | None:
    if es.webcam_mode == "manual" and es.webcam_rect:
        return es.webcam_rect.model_dump()
    ff = media.find_tool("ffmpeg", paths)
    if not ff:
        return es.webcam_auto.model_dump() if es.webcam_auto else None
    fresh = (st.edit_settings or {}).get("webcam_auto_v") == WEBCAM_DETECTOR_VERSION
    if es.webcam_auto and fresh:  # области, найденные старым детектором (v0.6 и раньше), ищем заново
        cached = es.webcam_auto.model_dump()
        # стример мог сменить сцену/раскладку или уйти от камеры — проверяем на этом ролике
        if face_in_rect(ff, src, duration, cached):
            return cached
    rect = detect_webcam(ff, src, duration)
    if rect:
        save_edit_keys(s, st, {"webcam_auto": rect, "webcam_auto_v": WEBCAM_DETECTOR_VERSION})
        return rect
    # лица не видно (отошёл, смотрит вниз), но вебка на прежнем месте — оставляем её
    if es.webcam_auto and fresh and region_is_calm(ff, src, duration, es.webcam_auto.model_dump()):
        return es.webcam_auto.model_dump()
    return None


def save_edit_keys(s: Session, st: Streamer, keys: dict[str, Any]) -> None:
    """Точечно дописать ключи в настройки монтажа поверх *свежей* версии из БД.

    Поиск вебки идёт секунды; если писать снимок, прочитанный до него, можно затереть то,
    что пользователь успел поменять в Студии за это время.
    """
    s.refresh(st, ["edit_settings"])
    st.edit_settings = {**(st.edit_settings or {}), **keys}
    s.commit()


def subtitles_wanted(clip: Clip, streamer_subs: bool, mode: str) -> bool:
    """manual: только ролики, где нажали «Применить субтитры»; auto: все, кроме выключенных вручную."""
    if clip.subtitles is not None:
        return clip.subtitles
    return mode == "auto" and streamer_subs


def run_transcription(src: Path, cfg, language: str, paths: Paths, secrets) -> list[Word] | None:
    """Облако (Groq Whisper Large v3) → локальный faster-whisper. None — нечем распознавать."""
    from ..render.subtitles import transcribe_api

    key = secrets.get("groq_api_key") if secrets is not None else None
    if cfg.stt_engine in ("auto", "cloud") and key:
        ff = media.find_tool("ffmpeg", paths)
        if not ff:
            raise RuntimeError("не найден ffmpeg")
        return transcribe_api(src, api_key=key, ffmpeg=ff, model=cfg.stt_cloud_model, language=language)
    if cfg.stt_engine in ("auto", "local") and whisper_available():
        return transcribe(src, model=cfg.whisper_model, device=cfg.whisper_device, language=language,
                          models_dir=paths.root / "models")
    return None


def build_spec(
    s: Session, clip: Clip, paths: Paths, work: Path, *, edit_override: dict | None = None,
    style_override: dict | None = None, allow_transcribe: bool = True, secrets=None,
) -> RenderSpec:
    st = clip.streamer
    es = EditSettings.model_validate({**(st.edit_settings or {}), **(edit_override or {})})
    style = Style.model_validate({**style_override, "id": "preview"}) if style_override else get_style(s, es.style_id)
    src = _source(clip)
    p = media.probe(src, paths)
    if not p.width or not p.height or not p.duration_s:
        raise RenderPrepError("ffprobe не смог прочитать исходник (нужен ffmpeg)")
    notes: list[str] = []

    # раскладка
    vertical = p.height >= p.width * 1.2
    layout = "vertical" if vertical else es.template
    cam = None
    if layout == "webcam_top":
        cam = ensure_webcam(s, st, es, src, p.duration_s, paths)
        if not cam:
            layout = "blur_center"
            notes.append("Вебка не найдена — использован «Размытый фон». Укажите область вебки в Студии вручную.")

    # баннер
    banner = None
    if es.banner_enabled and es.banner_id:
        b = s.get(Banner, es.banner_id)
        if b and Path(b.file_path).is_file():
            D = es.banner_duration_s
            if es.banner_start == "middle":
                start = max(0.5, p.duration_s / 2 - D / 2)
            elif es.banner_start == "after_hook":
                start = 3.0
            else:
                start = es.banner_at_s
            if p.duration_s < D + 2:
                notes.append("Ролик слишком короткий для баннера")
            else:
                banner = BannerSpec(
                    path=Path(b.file_path), kind=b.kind, src_w=b.width, src_h=b.height, start=start, duration=D,
                    width_pct=es.banner_width_pct,
                    y_center=int(1920 * es.banner_y_pct / 100) if es.banner_y_pct else None,
                    anim=es.banner_anim, radius=es.banner_radius, has_alpha=b.has_alpha,
                )
        else:
            notes.append("Выбранный баннер не найден")

    # субтитры
    cfg = settings_store.load_settings(s)
    want_subs = style.subs.enabled and subtitles_wanted(clip, es.subtitles, cfg.subtitles_mode)
    words = clip.words if want_subs else None
    if want_subs and words is None and allow_transcribe:
        try:
            ws = run_transcription(src, cfg, es.language, paths, secrets)
            if ws is None:
                notes.append("Субтитры пропущены: добавьте ключ Groq (Настройки → Распознавание речи)")
            else:
                clip.words = words = [{"start": w.start, "end": w.end, "text": w.text} for w in ws]
                s.flush()
                if not ws:
                    notes.append("В ролике не распознано речи — субтитров нет")
        except Exception as e:  # нет звука, сеть, лимит и т.п.
            notes.append(f"Субтитры пропущены: {e}")
    tf = fontlib.resolve(style.title.font, paths.root)
    spec = RenderSpec(
        source=src, src_w=p.width, src_h=p.height, duration=p.duration_s, has_audio=p.has_audio,
        layout=layout, style=style, title=clip.title, title_mode=es.title_mode, title_font=tf.path,
        cam_rect=cam, cam_height_pct=es.cam_height_pct, banner=banner, quality=es.quality, notes=notes,
    )
    if words and want_subs:
        write_subs(spec, [Word(w["start"], w["end"], w["text"]) for w in words], paths, work)
    return spec


def write_subs(spec: RenderSpec, words: list[Word], paths: Paths, work: Path) -> None:
    """ASS-субтитры для ролика; на время баннера строки обходят его."""
    from ..render.text import drawable

    sf = fontlib.resolve(spec.style.subs.font, paths.root)
    words = [Word(w.start, w.end, t) for w in words if (t := drawable(w.text, sf.path))]
    fonts_dir = work / "fonts"
    copy_font(sf.path, fonts_dir)
    avoid = None
    if spec.banner:
        S, E, _x, y, _w, h = banner_box(spec.banner, spec.layout, spec.cam_h, spec.duration)
        avoid = (S, E, y, y + h)
    ass = work / "subs.ass"
    ass.write_text(build_ass(words, spec.style.subs, fontlib.libass_family(sf.path), avoid=avoid), encoding="utf-8")
    spec.subs_ass, spec.fonts_dir = ass, fonts_dir


def latest_clip(s: Session, streamer_id: int) -> Clip | None:
    return s.scalar(select(Clip).where(Clip.streamer_id == streamer_id).order_by(Clip.created_at.desc()).limit(1))


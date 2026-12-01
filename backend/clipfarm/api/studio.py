"""API «Студии оформления»: стили, шрифты, баннеры, живой предпросмотр, запуск монтажа."""

from __future__ import annotations

import asyncio
import io
import logging
import shutil
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any
from urllib.parse import quote

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import AppConfig
from ..models import Banner, Clip, Streamer
from ..render import fonts as fontlib
from ..render.pipeline import build, preview
from ..render.styles import Style
from ..render.subtitles import whisper_available
from ..render.webcam import detect_webcam
from ..schemas import BannerOut, FontOut, PreviewRequest
from ..services import media, studio
from .clips import clip_out
from .deps import get_config, get_session

router = APIRouter(tags=["studio"])
log = logging.getLogger("clipfarm.studio")

SessionDep = Annotated[Session, Depends(get_session)]
ConfigDep = Annotated[AppConfig, Depends(get_config)]
MAX_BANNER = 300 * 1024 * 1024
MAX_FONT = 30 * 1024 * 1024


def _save_upload(file: UploadFile, dest: Path, limit: int) -> int:
    n = 0
    try:
        with dest.open("wb") as out:
            while chunk := file.file.read(1024 * 1024):
                n += len(chunk)
                if n > limit:
                    raise HTTPException(413, f"Файл больше {limit // 1024 // 1024} МБ")
                out.write(chunk)
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    if n == 0:
        dest.unlink(missing_ok=True)
        raise HTTPException(422, "Пустой файл")
    return n


@router.get("/studio/capabilities")
def capabilities(cfg: ConfigDep):
    return {"ffmpeg": bool(media.find_tool("ffmpeg", cfg.paths)), "whisper": whisper_available()}


# ---------- шрифты ----------

@router.get("/studio/fonts", response_model=list[FontOut])
def list_fonts(cfg: ConfigDep):
    return [FontOut(id=f.id, family=f.family, label=f.label, builtin=f.builtin) for f in fontlib.list_fonts(cfg.paths.root)]


@router.post("/studio/fonts", response_model=FontOut, status_code=201)
def upload_font(cfg: ConfigDep, file: Annotated[UploadFile, File()]):
    name = fontlib.safe_font_name(file.filename or "font.ttf")
    if Path(name).suffix not in (".ttf", ".otf"):
        raise HTTPException(422, "Поддерживаются шрифты TTF и OTF")
    dest = fontlib.user_dir(cfg.paths.root) / name
    _save_upload(file, dest, MAX_FONT)
    try:
        fam = fontlib.family_of(dest)
    except Exception:
        dest.unlink(missing_ok=True)
        raise HTTPException(422, "Файл не похож на шрифт") from None
    log.info("Добавлен шрифт %s", fam)
    return FontOut(id=f"user:{dest.name}", family=fam, label=f"{fam} (ваш)", builtin=False)


@router.delete("/studio/fonts/{font_id}", status_code=204)
def delete_font(font_id: str, cfg: ConfigDep):
    if not font_id.startswith("user:"):
        raise HTTPException(403, "Встроенные шрифты удалить нельзя")
    p = fontlib.user_dir(cfg.paths.root) / Path(font_id[5:]).name
    p.unlink(missing_ok=True)


@router.get("/studio/fonts/{font_id}/sample.png")
def font_sample(font_id: str, cfg: ConfigDep):
    from PIL import Image, ImageDraw, ImageFont

    f = fontlib.resolve(font_id, cfg.paths.root)
    font = ImageFont.truetype(str(f.path), 44)
    text = "Привет, Shorts! 123"
    w = int(font.getlength(text)) + 20
    img = Image.new("RGBA", (w, 64), (0, 0, 0, 0))
    ImageDraw.Draw(img).text((10, 4), text, font=font, fill=(255, 255, 255, 255))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return Response(buf.getvalue(), media_type="image/png", headers={"Cache-Control": "max-age=86400"})


# ---------- стили ----------

@router.get("/studio/styles", response_model=list[Style])
def list_styles(s: SessionDep):
    return studio.all_styles(s)


@router.post("/studio/styles", response_model=Style, status_code=201)
def create_style(data: dict[str, Any], s: SessionDep):
    try:
        return studio.upsert_style(s, data)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@router.put("/studio/styles/{style_id}", response_model=Style)
def update_style(style_id: str, data: dict[str, Any], s: SessionDep):
    try:
        return studio.upsert_style(s, data, style_id)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@router.delete("/studio/styles/{style_id}", status_code=204)
def delete_style(style_id: str, s: SessionDep):
    studio.delete_style(s, style_id)


def _png(img) -> Response:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, "JPEG", quality=88)
    return Response(buf.getvalue(), media_type="image/jpeg")


@router.get("/studio/styles/{style_id}/card.jpg")
def style_card(style_id: str, s: SessionDep, cfg: ConfigDep):
    return _png(studio.style_card(studio.get_style(s, style_id), cfg.paths.root))


@router.post("/studio/style-card.jpg")
def style_card_unsaved(data: dict[str, Any], cfg: ConfigDep):
    try:
        st = Style.model_validate({**data, "id": "preview"})
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    return _png(studio.style_card(st, cfg.paths.root))


# ---------- баннеры ----------

@router.get("/studio/banners", response_model=list[BannerOut])
def list_banners(s: SessionDep):
    return list(s.scalars(select(Banner).order_by(Banner.created_at.desc())))


@router.post("/studio/banners", response_model=BannerOut, status_code=201)
def upload_banner(s: SessionDep, cfg: ConfigDep, file: Annotated[UploadFile, File()], name: Annotated[str, Form()] = ""):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in studio.IMAGE_EXT | studio.VIDEO_EXT | {".gif"}:
        raise HTTPException(422, "Поддерживаются PNG, JPG, WebP, GIF, MP4, WebM, MOV")
    folder = studio.banners_dir(cfg.paths)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    dest = folder / f"banner_{stamp}_{media.safe_filename(file.filename or 'banner')}{ext}"
    _save_upload(file, dest, MAX_BANNER)
    try:
        info = studio.inspect_banner(dest, cfg.paths)
    except Exception as e:
        dest.unlink(missing_ok=True)
        raise HTTPException(422, f"Не удалось прочитать баннер: {e}") from None
    thumb = dest.with_name(dest.stem + "_thumb.jpg")
    has_thumb = studio.banner_thumb(dest, info["kind"], thumb, cfg.paths)
    b = Banner(name=(name or media.title_from_filename(file.filename or "Баннер"))[:120], file_path=str(dest),
               thumb_path=str(thumb) if has_thumb else None, **info)
    s.add(b)
    s.flush()
    log.info("Добавлен баннер «%s»", b.name)
    return b


@router.patch("/studio/banners/{banner_id}", response_model=BannerOut)
def rename_banner(banner_id: int, data: dict[str, str], s: SessionDep):
    b = s.get(Banner, banner_id)
    if not b:
        raise HTTPException(404, "Баннер не найден")
    if name := (data.get("name") or "").strip():
        b.name = name[:120]
    return b


@router.delete("/studio/banners/{banner_id}", status_code=204)
def delete_banner(banner_id: int, s: SessionDep, cfg: ConfigDep):
    b = s.get(Banner, banner_id)
    if not b:
        raise HTTPException(404, "Баннер не найден")
    for f in (b.file_path, b.thumb_path):
        if f and media.is_inside(Path(f), studio.banners_dir(cfg.paths)):
            Path(f).unlink(missing_ok=True)
    s.delete(b)


@router.get("/studio/banners/{banner_id}/file")
def banner_file(banner_id: int, s: SessionDep):
    b = s.get(Banner, banner_id)
    if not b or not Path(b.file_path).is_file():
        raise HTTPException(404, "Файл не найден")
    return FileResponse(b.file_path)


@router.get("/studio/banners/{banner_id}/thumb.jpg")
def banner_thumb(banner_id: int, s: SessionDep):
    b = s.get(Banner, banner_id)
    if not b or not b.thumb_path or not Path(b.thumb_path).is_file():
        raise HTTPException(404, "Нет превью")
    return FileResponse(b.thumb_path, media_type="image/jpeg")


# ---------- предпросмотр и монтаж ----------

def _preview_sync(req: PreviewRequest, db, cfg: AppConfig) -> bytes:
    ff = media.find_tool("ffmpeg", cfg.paths)
    if not ff:
        raise HTTPException(503, "Не найден ffmpeg")
    with db.session() as s:
        clip = s.get(Clip, req.clip_id) if req.clip_id else studio.latest_clip(s, req.streamer_id)
        if clip is None or clip.streamer_id != req.streamer_id:
            raise HTTPException(404, "Добавьте хотя бы один ролик, чтобы увидеть предпросмотр")
        work = Path(tempfile.mkdtemp(prefix="cf_prev_"))
        try:
            try:
                spec = studio.build_spec(s, clip, cfg.paths, work, edit_override=req.edit,
                                         style_override=req.style, allow_transcribe=False)
            except studio.RenderPrepError as e:
                raise HTTPException(422, str(e)) from None
            if spec.subs_ass is None and spec.style.subs.enabled and not clip.words:
                spec = _demo_subs(spec, work, cfg)
            out = work / "preview.jpg"
            try:
                preview(build(spec, out, work, ff, preview_at=req.at_s))
            except RuntimeError as e:
                raise HTTPException(500, f"Предпросмотр не собрался: {e}") from None
            s.commit()  # могла сохраниться найденная вебка
            return out.read_bytes(), spec
        finally:
            shutil.rmtree(work, ignore_errors=True)


def _demo_subs(spec, work: Path, cfg: AppConfig):
    """Для предпросмотра без распознанной речи — образец субтитров, чтобы было видно стиль."""
    from ..render.subtitles import Word

    demo = "вот это реально невероятный момент на стриме смотри до конца".split()
    words = [Word(i * 0.42, i * 0.42 + 0.38, w) for i, w in enumerate(demo * 20)]
    studio.write_subs(spec, words, cfg.paths, work)
    return spec


@router.post("/studio/preview.jpg")
async def studio_preview(req: PreviewRequest, request: Request, cfg: ConfigDep):
    data, spec = await asyncio.to_thread(_preview_sync, req, request.app.state.db, cfg)
    headers = {
        "Cache-Control": "no-store",
        "X-Duration": f"{spec.duration:.2f}",
        "X-Layout": spec.layout,
        "X-Banner": f"{spec.banner.start:.2f},{spec.banner.duration:.2f}" if spec.banner else "",
        "X-Notes": quote("|".join(spec.notes)),
        "Access-Control-Expose-Headers": "X-Duration, X-Layout, X-Banner, X-Notes",
    }
    return Response(data, media_type="image/jpeg", headers=headers)


@router.get("/clips/{clip_id}/frame.jpg")
def clip_frame(clip_id: int, s: SessionDep, cfg: ConfigDep, at: float = 3.0):
    """Кадр исходника — для ручной разметки вебки."""
    c = s.get(Clip, clip_id)
    if not c:
        raise HTTPException(404, "Ролик не найден")
    src = Path(c.source_path or c.file_path or "")
    ff = media.find_tool("ffmpeg", cfg.paths)
    if not src.is_file() or not ff:
        raise HTTPException(404, "Исходник недоступен")
    import subprocess

    r = subprocess.run([ff, "-loglevel", "error", "-ss", f"{at:.2f}", "-i", str(src), "-frames:v", "1", "-vf", "scale=960:-2",
                        "-f", "image2pipe", "-vcodec", "mjpeg", "-"], capture_output=True, timeout=30,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if r.returncode != 0 or not r.stdout:
        raise HTTPException(500, "Не удалось получить кадр")
    return Response(r.stdout, media_type="image/jpeg")


@router.post("/streamers/{streamer_id}/detect-webcam")
async def detect(streamer_id: int, request: Request, cfg: ConfigDep):
    def work():
        with request.app.state.db.session() as s:
            st = s.get(Streamer, streamer_id)
            clip = studio.latest_clip(s, streamer_id)
            if not st or not clip:
                raise HTTPException(404, "Нужен хотя бы один ролик стримера")
            src = Path(clip.source_path or clip.file_path or "")
            ff = media.find_tool("ffmpeg", cfg.paths)
            p = media.probe(src, cfg.paths)
            if not ff or not p.duration_s:
                raise HTTPException(422, "Не удалось прочитать ролик")
            rect = detect_webcam(ff, src, p.duration_s)
            if not rect:
                return {"found": False, "rect": None, "clip_id": clip.id}
            studio.save_edit_keys(s, st, {"webcam_auto": rect, "webcam_mode": "auto", "webcam_auto_v": studio.WEBCAM_DETECTOR_VERSION})
            return {"found": True, "rect": rect, "clip_id": clip.id}

    return await asyncio.to_thread(work)


def _queue(c: Clip) -> None:
    if not (c.source_path or c.file_path):
        return
    if c.render_status == "rendering":
        return
    c.render_status, c.render_progress, c.render_error = "queued", 0, None


@router.post("/clips/{clip_id}/render")
def render_clip(clip_id: int, s: SessionDep):
    c = s.get(Clip, clip_id)
    if not c:
        raise HTTPException(404, "Ролик не найден")
    if any(p.status in ("uploading", "processing") for p in c.publications):
        raise HTTPException(409, "Ролик сейчас публикуется")
    if c.render_status == "rendering":
        raise HTTPException(409, "Ролик уже монтируется")
    _queue(c)
    s.flush()
    return clip_out(c)


class SubtitlesIn(BaseModel):
    enabled: bool


@router.post("/clips/{clip_id}/subtitles")
def set_subtitles(clip_id: int, body: SubtitlesIn, s: SessionDep):
    """«Применить субтитры»: распознать речь (один раз, кешируется) и перемонтировать ролик."""
    c = s.get(Clip, clip_id)
    if not c:
        raise HTTPException(404, "Ролик не найден")
    if any(p.status in ("uploading", "processing") for p in c.publications):
        raise HTTPException(409, "Ролик сейчас публикуется")
    if c.render_status == "rendering":
        raise HTTPException(409, "Ролик уже монтируется — дождитесь окончания")
    if not Path(c.source_path or c.file_path or "").is_file():
        raise HTTPException(409, "Исходник ролика удалён — перемонтировать нельзя")
    c.subtitles = body.enabled
    _queue(c)
    s.flush()
    return clip_out(c)


@router.post("/clips/{clip_id}/render/cancel", status_code=204)
def cancel_render(clip_id: int, s: SessionDep, request: Request):
    c = s.get(Clip, clip_id)
    if not c:
        raise HTTPException(404, "Ролик не найден")
    if c.render_status == "queued":
        c.render_status = "none"
    elif c.render_status == "rendering":
        request.app.state.renderer.cancel(clip_id)


@router.post("/streamers/{streamer_id}/render-all", status_code=status.HTTP_200_OK)
def render_all(streamer_id: int, s: SessionDep, only_unpublished: bool = True):
    """Перемонтировать ролики стримера с текущим оформлением."""
    n = 0
    for c in s.scalars(select(Clip).where(Clip.streamer_id == streamer_id)):
        if only_unpublished and c.status.value in ("published", "pending_publish"):
            continue
        if c.render_status != "rendering":
            _queue(c)
            n += 1
    return {"queued": n}

from __future__ import annotations

import logging
from datetime import datetime
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..config import AppConfig
from ..models import (
    Account,
    AccountStatus,
    Clip,
    ClipStatus,
    PublicationStatus,
    Streamer,
)
from ..schemas import ClipOut, ClipUpdate, PublishRequest
from ..services import clip_ops, media, settings_store
from ..services.publishing import PublishError, schedule_clip, sync_clip_status
from .deps import get_config, get_session

router = APIRouter(tags=["clips"])
log = logging.getLogger("clipfarm.clips")

SessionDep = Annotated[Session, Depends(get_session)]
ConfigDep = Annotated[AppConfig, Depends(get_config)]

MAX_IMPORT_BYTES = 4 * 1024 ** 3


def clip_out(c: Clip) -> ClipOut:
    out = ClipOut.model_validate(c)
    out.has_source = bool(c.source_path and Path(c.source_path).is_file())
    out.has_video = bool(c.file_path and Path(c.file_path).is_file())
    out.has_thumbnail = bool(c.thumbnail_path and Path(c.thumbnail_path).is_file())
    out.has_words = bool(c.words)
    return out


def _clip(s: Session, clip_id: int) -> Clip:
    c = s.scalar(select(Clip).options(selectinload(Clip.publications)).where(Clip.id == clip_id))
    if c is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Ролик не найден")
    return c


def _wake(request: Request) -> None:
    w = getattr(request.app.state, "publisher", None)
    if w:
        w.wake()


@router.get("/streamers/{streamer_id}/clips", response_model=list[ClipOut])
def list_clips(streamer_id: int, s: SessionDep, status_: ClipStatus | None = None, limit: int = 200):
    if s.get(Streamer, streamer_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Стример не найден")
    q = select(Clip).options(selectinload(Clip.publications)).where(Clip.streamer_id == streamer_id)
    if status_:
        q = q.where(Clip.status == status_)
    return [clip_out(c) for c in s.scalars(q.order_by(Clip.created_at.desc()).limit(min(limit, 500)))]


@router.post("/streamers/{streamer_id}/clips/import", response_model=ClipOut, status_code=201)
def import_clip(streamer_id: int, s: SessionDep, cfg: ConfigDep, file: Annotated[UploadFile, File()]):
    """Добавить готовый вертикальный ролик вручную (например, смонтированный в другом редакторе)."""
    st = s.get(Streamer, streamer_id)
    if st is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Стример не найден")
    ext = Path(file.filename or "").suffix.lower()
    if ext not in media.VIDEO_EXTS:
        raise HTTPException(422, "Поддерживаются MP4, MOV и WebM")
    _, clips_dir = settings_store.effective_dirs(settings_store.load_settings(s), cfg.paths)
    folder = clips_dir / st.login
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    dest = folder / f"{st.login}_{stamp}_{media.safe_filename(file.filename or 'clip')}{ext}"
    written = 0
    try:
        with dest.open("wb") as out:
            while chunk := file.file.read(4 * 1024 * 1024):
                written += len(chunk)
                if written > MAX_IMPORT_BYTES:
                    raise HTTPException(413, "Файл больше 4 ГБ")
                out.write(chunk)
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    if written == 0:
        dest.unlink(missing_ok=True)
        raise HTTPException(422, "Пустой файл")

    p = media.probe(dest, cfg.paths)
    thumb = dest.with_suffix(".jpg")
    has_thumb = media.make_thumbnail(dest, thumb, cfg.paths, at_s=min(1.0, (p.duration_s or 2) / 2))
    from ..schemas import EditSettings

    auto = EditSettings.model_validate(st.edit_settings or {}).auto_render
    clip = Clip(
        streamer_id=st.id,
        source_path=str(dest),
        render_status="queued" if auto else "none",
        source_start_s=0,
        source_end_s=p.duration_s or 0,
        score=0,
        title=media.title_from_filename(file.filename or ""),
        file_path=str(dest),
        thumbnail_path=str(thumb) if has_thumb else None,
        origin="import",
        duration_s=p.duration_s,
        width=p.width,
        height=p.height,
        size_bytes=written,
        status=ClipStatus.CANDIDATE if auto else ClipStatus.RENDERED,
    )
    s.add(clip)
    s.flush()
    warn = ""
    if p.width and p.height and p.width > p.height:
        warn = " (горизонтальное видео — для Shorts/TikTok лучше 9:16)"
    log.info("Импортирован ролик «%s»%s", clip.title, warn, extra={"streamer_id": st.id})
    s.refresh(clip)
    return clip_out(clip)


@router.patch("/clips/{clip_id}", response_model=ClipOut)
def update_clip(clip_id: int, data: ClipUpdate, s: SessionDep):
    c = _clip(s, clip_id)
    for k, v in data.model_dump(exclude_unset=True).items():
        if v is not None:
            setattr(c, k, v.strip() if isinstance(v, str) else v)
    s.flush()
    return clip_out(c)


@router.delete("/clips/{clip_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_clip(clip_id: int, s: SessionDep, cfg: ConfigDep, delete_file: bool = True):
    c = _clip(s, clip_id)
    try:
        clip_ops.delete_clip(s, c, cfg.paths, delete_file)
    except clip_ops.ClipBusy as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from None


@router.post("/clips/{clip_id}/publish", response_model=ClipOut)
def publish_clip(clip_id: int, data: PublishRequest, s: SessionDep, request: Request):
    c = _clip(s, clip_id)
    st = c.streamer
    if data.account_ids is None:
        accounts = list(st.accounts)
    else:
        accounts = list(s.scalars(select(Account).where(Account.id.in_(data.account_ids))))
    bad = [a.display_name for a in accounts if a.status != AccountStatus.OK]
    if bad:
        raise HTTPException(409, f"Требуется повторный вход: {', '.join(bad)}")
    try:
        schedule_clip(s, c, accounts, when=data.when, at=data.at)
    except PublishError as e:
        raise HTTPException(409, str(e)) from None
    s.flush()
    if data.when == "now":
        s.commit()
        _wake(request)
    return clip_out(c)


@router.post("/clips/{clip_id}/unschedule", response_model=ClipOut)
def unschedule(clip_id: int, s: SessionDep):
    c = _clip(s, clip_id)
    for p in c.publications:
        if p.status == PublicationStatus.SCHEDULED:
            p.status = PublicationStatus.CANCELLED
    sync_clip_status(c)
    s.flush()
    return clip_out(c)


def _media(path: str | None, cfg: AppConfig, s: Session) -> Path:
    if not path or not Path(path).is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Файл не найден")
    return Path(path)


@router.get("/clips/{clip_id}/video")
def clip_video(clip_id: int, s: SessionDep, cfg: ConfigDep, download: bool = False):
    c = _clip(s, clip_id)
    p = _media(c.file_path, cfg, s)
    mime = {".mov": "video/quicktime", ".webm": "video/webm"}.get(p.suffix.lower(), "video/mp4")
    if download:  # «Сохранить»: браузер скачивает файл с понятным именем
        return FileResponse(p, media_type=mime, filename=download_name(c, p.suffix))
    return FileResponse(p, media_type=mime)  # Starlette поддерживает Range → перемотка в плеере


def download_name(c: Clip, suffix: str) -> str:
    import re

    base = re.sub(r"[^\w\s.-]+", "", c.title or "", flags=re.UNICODE).strip()
    base = re.sub(r"\s+", " ", base)[:60] or f"clip_{c.id}"
    return f"{base}{suffix or '.mp4'}"


@router.get("/clips/{clip_id}/thumbnail")
def clip_thumb(clip_id: int, s: SessionDep, cfg: ConfigDep):
    c = _clip(s, clip_id)
    return FileResponse(_media(c.thumbnail_path, cfg, s), media_type="image/jpeg",
                        headers={"Cache-Control": "max-age=3600"})


"""API записей: эфир, стримы, таймлайн с сигналами, предпросмотр и ручная нарезка, VOD и импорт."""

from __future__ import annotations

import asyncio
import logging
import re
import subprocess
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..config import AppConfig
from ..models import (
    Clip,
    ClipStatus,
    Recording,
    RecordingStatus,
    Streamer,
    Task,
    TaskKind,
)
from ..schemas import EditSettings
from ..services import media, settings_store
from ..services.moments import extract
from .clips import clip_out
from .deps import get_config, get_session

router = APIRouter(tags=["recordings"])
log = logging.getLogger("clipfarm.recordings")
SessionDep = Annotated[Session, Depends(get_session)]
ConfigDep = Annotated[AppConfig, Depends(get_config)]
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
VOD_RE = re.compile(r"^https?://(www\.|m\.)?twitch\.tv/(videos/\d+|[A-Za-z0-9_]+/(v|video)/\d+)")


def _streamer(s: Session, sid: int) -> Streamer:
    st = s.get(Streamer, sid)
    if not st:
        raise HTTPException(404, "Стример не найден")
    return st


@router.get("/streamers/{sid}/live")
def live(sid: int, s: SessionDep, request: Request):
    st = _streamer(s, sid)
    t = s.scalar(select(Task).where(Task.streamer_id == sid, Task.kind == TaskKind.RECORD))
    rec = getattr(request.app.state, "recorder", None)
    return {
        "live": (t.progress or {}).get("live") if t else None,
        "session": rec.status(sid) if rec else None,
        "checked_at": t.last_run_at if t else None,
        "error": t.last_error if t else None,
        "avatar_url": st.avatar_url,
    }


@router.post("/streamers/{sid}/check-live", status_code=204)
def check_live(sid: int, request: Request):
    if rec := getattr(request.app.state, "recorder", None):
        rec.wake()


@router.post("/streamers/{sid}/recording/stop", status_code=204)
def stop_recording(sid: int, request: Request):
    rec = getattr(request.app.state, "recorder", None)
    if not rec or not rec.stop_session(sid):
        raise HTTPException(404, "Запись не идёт")


class VodIn(BaseModel):
    url: str = Field(max_length=300)


@router.post("/streamers/{sid}/recordings/vod", status_code=202)
def record_vod(sid: int, body: VodIn, s: SessionDep, request: Request):
    st = _streamer(s, sid)
    if not VOD_RE.match(body.url.strip()):
        raise HTTPException(422, "Нужна ссылка на запись Twitch вида https://www.twitch.tv/videos/123456789")
    rec = getattr(request.app.state, "recorder", None)
    if not rec:
        raise HTTPException(503, "Запись недоступна")
    try:
        rec.start_vod(sid, st.login, body.url.strip())
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from None
    return {"started": True}


@router.post("/streamers/{sid}/recordings/import", status_code=201)
def import_recording(sid: int, s: SessionDep, cfg: ConfigDep, file: Annotated[UploadFile, File()]):
    """Загрузить длинную запись стрима с диска — Clip Farm сам найдёт в ней моменты (по звуку)."""
    st = _streamer(s, sid)
    ext = Path(file.filename or "").suffix.lower()
    if ext not in (".mp4", ".mkv", ".ts", ".flv", ".mov", ".webm"):
        raise HTTPException(422, "Поддерживаются MP4, MKV, TS, FLV, MOV, WebM")
    rec_dir, _ = settings_store.effective_dirs(settings_store.load_settings(s), cfg.paths)
    folder = rec_dir / st.login
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    dest = folder / f"{st.login}_{stamp}_import{ext}"
    n = 0
    try:
        with dest.open("wb") as out:
            while chunk := file.file.read(8 * 1024 * 1024):
                n += len(chunk)
                out.write(chunk)
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    p = media.probe(dest, cfg.paths)
    if not p.duration_s:
        dest.unlink(missing_ok=True)
        raise HTTPException(422, "Не удалось прочитать видео")
    rec = Recording(streamer_id=st.id, stream_id=f"import-{stamp}", file_path=str(dest), duration_s=p.duration_s,
                    size_bytes=n, status=RecordingStatus.DONE, kind="import",
                    stream_title=media.title_from_filename(file.filename or ""),
                    started_at=datetime.now(timezone.utc) - timedelta(seconds=p.duration_s))
    s.add(rec)
    s.flush()
    log.info("Загружена запись %s (%.0f мин) — ищем моменты", dest.name, p.duration_s / 60, extra={"streamer_id": st.id})
    return {"id": rec.id, "stream_id": rec.stream_id}


def _streams(s: Session, sid: int) -> dict[str, list[Recording]]:
    groups: dict[str, list[Recording]] = {}
    for r in s.scalars(select(Recording).where(Recording.streamer_id == sid).order_by(Recording.started_at)):
        groups.setdefault(r.stream_id or f"rec-{r.id}", []).append(r)
    return groups


@router.get("/streamers/{sid}/streams")
def list_streams(sid: int, s: SessionDep, request: Request):
    _streamer(s, sid)
    rec = getattr(request.app.state, "recorder", None)
    live_sess = rec.sessions.get(sid) if rec else None
    clip_counts: dict[str, int] = {}
    for (stream_id,) in s.execute(select(Clip.stream_id).where(Clip.streamer_id == sid, Clip.stream_id.is_not(None))):
        clip_counts[stream_id] = clip_counts.get(stream_id, 0) + 1
    out = []
    for key, segs in _streams(s, sid).items():
        statuses = {r.status.value for r in segs}
        recording = bool(live_sess and live_sess.stream_id == key and not live_sess.finished)
        state = ("recording" if recording else "error" if "error" in statuses else
                 "analyzing" if "done" in statuses else "deleted" if statuses == {"deleted"} else "ready")
        first = segs[0]
        out.append({
            "stream_id": key, "kind": first.kind or "live", "title": first.stream_title or "", "game": first.game or "",
            "started_at": first.started_at, "duration_s": round(sum(r.duration_s or 0 for r in segs), 1),
            "segments": len(segs), "state": state, "clips": clip_counts.get(key, 0),
            "messages": sum((r.analysis or {}).get("messages", 0) for r in segs),
            "error": next((r.error for r in segs if r.error), None),
            "size_bytes": sum(r.size_bytes or 0 for r in segs if r.status != RecordingStatus.DELETED),
        })
    return sorted(out, key=lambda x: x["started_at"], reverse=True)


@router.get("/streamers/{sid}/streams/{stream_id}/timeline")
def timeline(sid: int, stream_id: str, s: SessionDep):
    segs = _streams(s, sid).get(stream_id)
    if not segs:
        raise HTTPException(404, "Стрим не найден")
    t0 = segs[0].started_at
    step = 2
    chat: list[float] = []
    audio: list[float] = []
    score: list[float] = []
    segments, vclips = [], []
    for r in segs:
        off = (r.started_at - t0).total_seconds()
        a = r.analysis or {}
        segments.append({"id": r.id, "offset": round(off, 1), "duration": r.duration_s, "status": r.status.value,
                         "file": r.status != RecordingStatus.DELETED, "error": r.error})
        idx = int(off // step)
        for name, arr in (("chat", chat), ("audio", audio), ("score", score)):
            vals = a.get(name) or []
            while len(arr) < idx:
                arr.append(None)  # type: ignore[arg-type]
            arr[idx:idx + len(vals)] = vals
        vclips += [{**c, "t": round(off + c["t"], 1)} for c in a.get("clips", [])]
    clips = list(s.scalars(select(Clip).where(Clip.streamer_id == sid, Clip.stream_id == stream_id)))
    return {
        "stream_id": stream_id, "title": segs[0].stream_title or "", "game": segs[0].game or "", "kind": segs[0].kind,
        "started_at": t0, "duration": round(max(sg["offset"] + (sg["duration"] or 0) for sg in segments), 1),
        "step": step, "chat": chat, "audio": audio, "score": score, "segments": segments, "viewer_clips": vclips,
        "clips": [{"id": c.id, "start": c.source_start_s, "end": c.source_end_s, "score": c.score, "title": c.title,
                   "status": c.status.value, "origin": c.origin, "render_status": c.render_status,
                   "has_thumbnail": bool(c.thumbnail_path and Path(c.thumbnail_path).is_file())} for c in clips],
    }


def _locate(s: Session, sid: int, stream_id: str, start: float, end: float) -> tuple[list[Path], float]:
    """Отрезок стрима (секунды от начала стрима) → файлы частей и смещение внутри первой."""
    segs = [r for r in _streams(s, sid).get(stream_id, []) if r.status != RecordingStatus.DELETED]
    if not segs:
        raise HTTPException(404, "Записи этого стрима удалены")
    t0 = _streams(s, sid)[stream_id][0].started_at
    files, local = [], 0.0
    for r in segs:
        off = (r.started_at - t0).total_seconds()
        r_end = off + (r.duration_s or 0)
        if r_end <= start or off >= end:
            continue
        if not files:
            local = max(0.0, start - off)
        if r.file_path and Path(r.file_path).is_file():
            files.append(Path(r.file_path))
    if not files:
        raise HTTPException(404, "Файлы записи не найдены")
    return files, local


@router.get("/streamers/{sid}/streams/{stream_id}/preview.mp4")
def preview_segment(sid: int, stream_id: str, s: SessionDep, cfg: ConfigDep,
                    start: Annotated[float, Query(ge=0)], end: Annotated[float, Query(gt=0)]):
    """Быстрый предпросмотр выделенного отрезка (без перекодирования видео)."""
    if end - start > 300:
        raise HTTPException(422, "Отрезок длиннее 5 минут")
    files, local = _locate(s, sid, stream_id, start, end)
    ff = media.find_tool("ffmpeg", cfg.paths)
    if not ff:
        raise HTTPException(503, "Не найден ffmpeg")
    tmp = Path(tempfile.mkdtemp(prefix="cf_pv_"))
    if len(files) == 1:
        inp = ["-ss", f"{local:.2f}", "-i", str(files[0])]
    else:
        lst = tmp / "l.txt"
        lst.write_text("".join(f"file '{f}'\n" for f in files), encoding="utf-8")
        inp = ["-f", "concat", "-safe", "0", "-ss", f"{local:.2f}", "-i", str(lst)]
    proc = subprocess.Popen(
        [ff, "-hide_banner", "-loglevel", "error", *inp, "-t", f"{end - start:.2f}", "-map", "0:v:0", "-map", "0:a:0?",
         "-c:v", "copy", "-c:a", "aac", "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "pipe:1"],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=_NO_WINDOW,
    )

    def gen():
        try:
            assert proc.stdout
            while chunk := proc.stdout.read(256 * 1024):
                yield chunk
        finally:
            proc.kill()
            import shutil

            shutil.rmtree(tmp, ignore_errors=True)

    return StreamingResponse(gen(), media_type="video/mp4")


class ManualClipIn(BaseModel):
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    title: str = Field(default="", max_length=200)


@router.post("/streamers/{sid}/streams/{stream_id}/clip", status_code=201)
async def manual_clip(sid: int, stream_id: str, body: ManualClipIn, request: Request, cfg: ConfigDep):
    if not 3 <= body.end - body.start <= 180:
        raise HTTPException(422, "Ролик должен быть от 3 секунд до 3 минут")

    def work():
        with request.app.state.db.session() as s:
            st = _streamer(s, sid)
            files, local = _locate(s, sid, stream_id, body.start, body.end)
            ff = media.find_tool("ffmpeg", cfg.paths)
            if not ff:
                raise HTTPException(503, "Не найден ffmpeg")
            es = EditSettings.model_validate(st.edit_settings or {})
            _, clips_dir = settings_store.effective_dirs(settings_store.load_settings(s), cfg.paths)
            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            out = clips_dir / st.login / f"{st.login}_{stamp}_manual.mp4"
            with tempfile.TemporaryDirectory(prefix="cf_cut_") as tmp:
                try:
                    extract(ff, files, local, body.end - body.start, out, Path(tmp))
                except RuntimeError as e:
                    raise HTTPException(500, str(e)) from None
            first = _streams(s, sid)[stream_id][0]
            clip = Clip(
                streamer_id=sid, stream_id=stream_id, recording_id=first.id, source_start_s=body.start,
                source_end_s=body.end, score=0, signals={"manual": True},
                title=body.title.strip() or f"{st.display_name}: момент", hashtags=[st.login, "twitch", "стрим", "shorts"],
                source_path=str(out), file_path=str(out), origin="manual", duration_s=round(body.end - body.start, 1),
                status=ClipStatus.CANDIDATE if es.auto_render else ClipStatus.RENDERED,
                render_status="queued" if es.auto_render else "none",
            )
            thumb = out.with_suffix(".jpg")
            if media.make_thumbnail(out, thumb, cfg.paths, at_s=min(2.0, (body.end - body.start) / 2)):
                clip.thumbnail_path = str(thumb)
            s.add(clip)
            s.flush()
            s.refresh(clip)
            log.info("Ролик из выделения «%s»", clip.title, extra={"streamer_id": sid})
            return clip_out(clip)

    return await asyncio.to_thread(work)


@router.post("/recordings/{rid}/reanalyze", status_code=204)
def reanalyze(rid: int, s: SessionDep):
    r = s.get(Recording, rid)
    if not r:
        raise HTTPException(404, "Запись не найдена")
    if r.status == RecordingStatus.DELETED or not (r.file_path and Path(r.file_path).is_file()):
        raise HTTPException(409, "Файл записи удалён")
    r.status, r.error = RecordingStatus.DONE, None


@router.post("/recordings/purge")
def purge_recordings(s: SessionDep, request: Request, streamer_id: int | None = None, all: bool = False):
    """Удалить файлы записей. По умолчанию — только уже нарезанные; all=true — все, кроме идущей прямо сейчас
    (ещё не нарезанные куски тоже: роликов из них уже не будет). Ролики, их исходники, чат и база не трогаются."""
    import time

    statuses = [RecordingStatus.PROCESSED]
    if all:
        statuses += [RecordingStatus.DONE, RecordingStatus.ERROR]
    q = select(Recording).where(Recording.status.in_(statuses), Recording.file_path.is_not(None))
    if streamer_id:
        q = q.where(Recording.streamer_id == streamer_id)
    n = freed = 0
    for r in s.scalars(q):
        f = Path(r.file_path)
        try:
            size = f.stat().st_size if f.is_file() else 0
            f.unlink(missing_ok=True)
        except OSError:
            continue
        r.status = RecordingStatus.DELETED
        n += 1
        freed += size
    if all and not streamer_id:
        # «потерянные» файлы в папке записей (обрывки после сбоев/перезапусков), кроме пишущихся сейчас
        rec_dir, clips_dir = settings_store.effective_dirs(settings_store.load_settings(s), request.app.state.config.paths)
        active = {Path(p).resolve() for (p,) in s.execute(select(Recording.file_path).where(
            Recording.status == RecordingStatus.RECORDING, Recording.file_path.is_not(None)))}
        if rec_dir.is_dir() and not media.is_inside(clips_dir, rec_dir):
            for f in rec_dir.rglob("*"):
                if f.suffix.lower() not in (".ts", ".mp4", ".mkv", ".flv", ".part") or not f.is_file():
                    continue
                try:
                    st = f.stat()
                    if f.resolve() in active or time.time() - st.st_mtime < 1800:
                        continue  # пишется сейчас
                    f.unlink()
                    n += 1
                    freed += st.st_size
                except OSError:
                    pass
    log.info("Удалены записи: %d (освобождено %.1f ГБ), ролики остались", n, freed / 1024 ** 3)
    return {"deleted": n, "freed_gb": round(freed / 1024 ** 3, 2)}


@router.delete("/streamers/{sid}/streams/{stream_id}", status_code=204)
def delete_stream(sid: int, stream_id: str, s: SessionDep, request: Request):
    rec = getattr(request.app.state, "recorder", None)
    sess = rec.sessions.get(sid) if rec else None
    if sess and sess.stream_id == stream_id and not sess.finished:
        raise HTTPException(409, "Стрим ещё записывается")
    segs = _streams(s, sid).get(stream_id, [])
    for r in segs:
        for f in (r.file_path,):
            if f:
                Path(f).unlink(missing_ok=True)
    chat = {r.chat_path for r in segs if r.chat_path}
    for c in chat:
        Path(c).unlink(missing_ok=True)
    ids = [r.id for r in segs]
    if ids:
        s.execute(delete(Recording).where(Recording.id.in_(ids)))

"""Telegram, «Клип сейчас!», статистика для главной."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import utcnow
from ..models import (
    Clip,
    ClipStatus,
    LogEntry,
    Marker,
    Publication,
    PublicationStatus,
    Recording,
    Streamer,
)
from ..services import settings_store
from .deps import get_session

router = APIRouter(tags=["extras"])
log = logging.getLogger("clipfarm.api")
SessionDep = Annotated[Session, Depends(get_session)]


def _tg(request: Request):
    w = getattr(request.app.state, "telegram", None)
    if w is None:
        raise HTTPException(503, "Telegram-бот не запущен")
    return w


# ---------- Telegram ----------

@router.get("/telegram")
def tg_status(request: Request, s: SessionDep):
    st = settings_store.load_settings(s)
    w = getattr(request.app.state, "telegram", None)
    return {
        "token": bool(request.app.state.secrets.get("telegram_bot_token")),
        "linked": bool(st.telegram_chat_id), "enabled": st.telegram_enabled,
        "bot": w.bot_username if w else None, "error": w.last_error if w else None,
    }


@router.post("/telegram/link")
async def tg_link(request: Request):
    try:
        return await _tg(request).begin_link()
    except RuntimeError as e:
        raise HTTPException(400, str(e)) from None


@router.post("/telegram/test", status_code=204)
async def tg_test(request: Request, s: SessionDep):
    chat = settings_store.load_settings(s).telegram_chat_id
    if not chat:
        raise HTTPException(409, "Сначала привяжите чат")
    try:
        await _tg(request).send(chat, "👋 Проверка связи: Clip Farm на месте.\n/status — что происходит")
    except RuntimeError as e:
        raise HTTPException(400, str(e)) from None


@router.post("/telegram/unlink", status_code=204)
def tg_unlink(s: SessionDep):
    st = settings_store.load_settings(s)
    st.telegram_chat_id, st.telegram_enabled = None, False
    settings_store.save_settings(s, st)


# ---------- «Клип сейчас!» ----------

class MarkerIn(BaseModel):
    note: str = Field(default="", max_length=200)


class MarkerOut(BaseModel):
    id: int
    streamer_id: int
    ts: datetime
    source: str
    note: str
    clip_id: int | None


@router.post("/streamers/{sid}/markers", response_model=MarkerOut, status_code=201)
def add_marker(sid: int, body: MarkerIn, s: SessionDep, request: Request):
    st = s.get(Streamer, sid)
    if not st:
        raise HTTPException(404, "Стример не найден")
    rec = getattr(request.app.state, "recorder", None)
    if rec is not None and sid not in rec.sessions:
        raise HTTPException(409, "Стример сейчас не в эфире — отметить можно только идущую запись. "
                                 "Для прошлых эфиров есть «Таймлайн»")
    mk = Marker(streamer_id=sid, source="button", note=body.note.strip())
    s.add(mk)
    s.flush()
    log.info("📍 Отметка «Клип сейчас!» — %s", st.display_name, extra={"streamer_id": sid, "event": "marker"})
    return MarkerOut.model_validate(mk, from_attributes=True)


@router.get("/markers", response_model=list[MarkerOut])
def list_markers(s: SessionDep, streamer_id: int | None = None, limit: int = 50):
    q = select(Marker).order_by(Marker.ts.desc()).limit(min(limit, 500))
    if streamer_id:
        q = q.where(Marker.streamer_id == streamer_id)
    return [MarkerOut.model_validate(m, from_attributes=True) for m in s.scalars(q)]


# ---------- Статистика для главной ----------

@router.get("/stats")
def stats(s: SessionDep, days: int = 14):
    days = max(1, min(days, 90))
    now = utcnow()
    since = (now - timedelta(days=days - 1)).astimezone().replace(hour=0, minute=0, second=0, microsecond=0)

    def per_day(rows) -> list[int]:
        out = [0] * days
        for (ts,) in rows:
            i = (ts.astimezone().date() - since.date()).days
            if 0 <= i < days:
                out[i] += 1
        return out

    clips = per_day(s.execute(select(Clip.created_at).where(Clip.created_at >= since)))
    pubs = per_day(s.execute(select(Publication.finished_at).where(
        Publication.status == PublicationStatus.PUBLISHED, Publication.finished_at >= since)))
    marks = per_day(s.execute(select(Marker.ts).where(Marker.ts >= since)))
    hours = s.scalar(select(func.coalesce(func.sum(Recording.duration_s), 0)).where(Recording.started_at >= since)) or 0

    top = list(s.scalars(select(Clip).where(Clip.created_at >= since, Clip.status != ClipStatus.CANDIDATE)
                         .order_by(Clip.score.desc()).limit(6)))
    by_origin = dict(s.execute(select(Clip.origin, func.count(Clip.id)).where(Clip.created_at >= since)
                               .group_by(Clip.origin)).all())
    cats: dict[str, int] = {}
    for (sig,) in s.execute(select(Clip.signals).where(Clip.created_at >= since)):
        c = (sig or {}).get("category") or "other"
        cats[c] = cats.get(c, 0) + 1
    by_streamer = [
        {"id": sid, "name": name, "clips": n}
        for sid, name, n in s.execute(
            select(Streamer.id, Streamer.display_name, func.count(Clip.id)).join(Clip, Clip.streamer_id == Streamer.id)
            .where(Clip.created_at >= since).group_by(Streamer.id).order_by(func.count(Clip.id).desc()).limit(8))
    ]
    feed = [
        {"id": e.id, "ts": e.ts, "event": e.event, "message": e.message, "streamer_id": e.streamer_id, "ref": e.ref}
        for e in s.scalars(select(LogEntry).where(LogEntry.event.is_not(None), LogEntry.event != "cursor")
                           .order_by(LogEntry.id.desc()).limit(25))
    ]
    return {
        "days": [(since + timedelta(days=i)).date().isoformat() for i in range(days)],
        "clips": clips, "published": pubs, "markers": marks,
        "totals": {"clips": sum(clips), "published": sum(pubs), "markers": sum(marks),
                   "hours_recorded": round(hours / 3600, 1)},
        "origins": by_origin, "categories": cats, "streamers": by_streamer,
        "top": [{"id": c.id, "title": c.title, "score": c.score, "streamer_id": c.streamer_id,
                 "streamer": c.streamer.display_name, "duration_s": c.duration_s, "status": c.status.value,
                 "has_thumb": bool(c.thumbnail_path), "origin": c.origin} for c in top],
        "feed": feed,
    }

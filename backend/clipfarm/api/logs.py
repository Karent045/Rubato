from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import utcnow
from ..models import LogEntry
from ..schemas import LogOut
from .deps import get_session

router = APIRouter(tags=["logs"])

_LEVELS = {"DEBUG": 10, "INFO": 20, "WARNING": 30, "ERROR": 40, "CRITICAL": 50}


@router.get("/logs", response_model=list[LogOut])
def get_logs(
    s: Annotated[Session, Depends(get_session)],
    streamer_id: int | None = None,
    min_level: Annotated[str, Query(pattern="^(DEBUG|INFO|WARNING|ERROR|CRITICAL)$")] = "INFO",
    before_id: int | None = None,
    limit: Annotated[int, Query(ge=1, le=1000)] = 200,
):
    allowed = [lvl for lvl, n in _LEVELS.items() if n >= _LEVELS[min_level]]
    q = select(LogEntry).where(LogEntry.level.in_(allowed))
    if streamer_id is not None:
        q = q.where(LogEntry.streamer_id == streamer_id)
    if before_id is not None:
        q = q.where(LogEntry.id < before_id)
    return list(s.scalars(q.order_by(LogEntry.id.desc()).limit(limit)))


@router.get("/events", response_model=list[LogOut])
def get_events(s: Annotated[Session, Depends(get_session)], after_id: int = 0, limit: int = 50):
    """События для всплывающих уведомлений: опубликовано, ошибка, аккаунт требует входа."""
    if after_id <= 0:  # первый запрос: только курсор, без старых событий
        last = s.scalar(select(LogEntry.id).order_by(LogEntry.id.desc()).limit(1)) or 0
        return [LogOut(id=last, ts=utcnow(), level="INFO", source="cursor", streamer_id=None, message="", event="cursor")]
    q = select(LogEntry).where(LogEntry.id > after_id, LogEntry.event.is_not(None)).order_by(LogEntry.id).limit(limit)
    return list(s.scalars(q))

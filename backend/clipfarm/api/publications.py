from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from ..db import utcnow
from ..models import (
    ACTIVE_PUBLICATION,
    Account,
    AccountStatus,
    Clip,
    ClipStatus,
    Publication,
    PublicationStatus,
    Streamer,
)
from ..schemas import DashboardOut, PublicationOut, QueueItemOut
from ..services.publishing import sync_clip_status
from .deps import get_session

router = APIRouter(tags=["publications"])
SessionDep = Annotated[Session, Depends(get_session)]


def _item(p: Publication) -> QueueItemOut:
    c = p.clip
    return QueueItemOut(
        **PublicationOut.model_validate(p).model_dump(),
        clip_title=c.title or f"Ролик #{c.id}",
        streamer_id=c.streamer_id,
        streamer_name=c.streamer.display_name,
        account_name=p.account.display_name,
        platform=p.account.platform,
        has_thumbnail=bool(c.thumbnail_path and Path(c.thumbnail_path).is_file()),
    )


@router.get("/publications", response_model=list[QueueItemOut])
def list_publications(
    s: SessionDep,
    view: Literal["queue", "history", "failed"] = "queue",
    streamer_id: int | None = None,
    limit: int = 200,
):
    q = select(Publication).options(
        selectinload(Publication.clip).selectinload(Clip.streamer), selectinload(Publication.account)
    )
    if view == "queue":
        q = q.where(Publication.status.in_(ACTIVE_PUBLICATION)).order_by(Publication.scheduled_at)
    elif view == "failed":
        q = q.where(Publication.status == PublicationStatus.FAILED).order_by(Publication.finished_at.desc())
    else:
        q = q.where(Publication.status.in_((PublicationStatus.PUBLISHED, PublicationStatus.FAILED,
                                            PublicationStatus.CANCELLED))).order_by(Publication.updated_at.desc())
    if streamer_id is not None:
        q = q.join(Clip).where(Clip.streamer_id == streamer_id)
    return [_item(p) for p in s.scalars(q.limit(min(limit, 500)))]


def _pub(s: Session, pid: int) -> Publication:
    p = s.get(Publication, pid)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Публикация не найдена")
    return p


@router.post("/publications/{pid}/cancel", status_code=204)
def cancel(pid: int, s: SessionDep):
    p = _pub(s, pid)
    if p.status != PublicationStatus.SCHEDULED:
        raise HTTPException(409, "Отменить можно только ожидающую публикацию")
    p.status = PublicationStatus.CANCELLED
    sync_clip_status(p.clip)


@router.post("/publications/{pid}/retry", status_code=204)
def retry(pid: int, s: SessionDep, request: Request):
    p = _pub(s, pid)
    if p.status not in (PublicationStatus.FAILED, PublicationStatus.CANCELLED, PublicationStatus.SCHEDULED):
        raise HTTPException(409, "Эту публикацию нельзя повторить")
    p.status = PublicationStatus.SCHEDULED
    p.scheduled_at = utcnow()
    p.next_attempt_at = None
    p.error = None
    p.attempts = 0
    sync_clip_status(p.clip)
    s.commit()
    if w := getattr(request.app.state, "publisher", None):
        w.wake()


@router.get("/dashboard", response_model=DashboardOut)
def dashboard(s: SessionDep):
    since = utcnow() - timedelta(days=1)

    def count(*where) -> int:
        return s.scalar(select(func.count(Publication.id)).where(*where)) or 0

    return DashboardOut(
        streamers=s.scalar(select(func.count(Streamer.id))) or 0,
        clips_ready=s.scalar(select(func.count(Clip.id)).where(Clip.status == ClipStatus.RENDERED)) or 0,
        queued=count(Publication.status == PublicationStatus.SCHEDULED),
        publishing=count(Publication.status.in_((PublicationStatus.UPLOADING, PublicationStatus.PROCESSING))),
        published_24h=count(Publication.status == PublicationStatus.PUBLISHED, Publication.finished_at >= since),
        failed_24h=count(Publication.status == PublicationStatus.FAILED, Publication.finished_at >= since),
        next_publication_at=s.scalar(select(func.min(Publication.scheduled_at)).where(
            Publication.status == PublicationStatus.SCHEDULED)),
        accounts_need_attention=s.scalar(select(func.count(Account.id)).where(
            Account.status != AccountStatus.OK)) or 0,
    )

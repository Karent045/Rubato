from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import AppConfig
from ..models import Account
from ..schemas import (
    StreamerAccountsIn,
    StreamerCreate,
    StreamerOut,
    StreamerOverview,
    StreamerUpdate,
)
from ..secrets import SecretStore
from ..services import streamers as svc
from ..services.status import overview_for
from .deps import get_config, get_secrets, get_session

router = APIRouter(tags=["streamers"])
log = logging.getLogger("clipfarm.api")

SessionDep = Annotated[Session, Depends(get_session)]


def _get_or_404(s: Session, streamer_id: int):
    st = svc.get_one(s, streamer_id)
    if st is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Стример не найден")
    return st


@router.get("/overview", response_model=list[StreamerOverview])
def overview(
    s: SessionDep,
    secrets: Annotated[SecretStore, Depends(get_secrets)],
    cfg: Annotated[AppConfig, Depends(get_config)],
):
    sec = secrets.status()
    return [overview_for(s, st, sec, cfg.heartbeat_stale_after) for st in svc.get_all(s)]


@router.get("/streamers", response_model=list[StreamerOut])
def list_streamers(s: SessionDep):
    return svc.get_all(s)


@router.post("/streamers", response_model=StreamerOut, status_code=status.HTTP_201_CREATED)
def create_streamer(data: StreamerCreate, s: SessionDep):
    try:
        st = svc.create(s, data)
    except svc.StreamerExists:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Стример «{data.login}» уже добавлен") from None
    log.info("Добавлен стример %s", st.login, extra={"streamer_id": st.id})
    return st


@router.get("/streamers/{streamer_id}", response_model=StreamerOverview)
def get_streamer(
    streamer_id: int,
    s: SessionDep,
    secrets: Annotated[SecretStore, Depends(get_secrets)],
    cfg: Annotated[AppConfig, Depends(get_config)],
):
    return overview_for(s, _get_or_404(s, streamer_id), secrets.status(), cfg.heartbeat_stale_after)


@router.patch("/streamers/{streamer_id}", response_model=StreamerOut)
def update_streamer(streamer_id: int, data: StreamerUpdate, s: SessionDep):
    st = _get_or_404(s, streamer_id)
    try:
        svc.update(s, st, data)
    except ValueError as e:  # pydantic ValidationError наследует ValueError
        raise HTTPException(422, str(e)) from None
    return st


@router.delete("/streamers/{streamer_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_streamer(streamer_id: int, s: SessionDep):
    st = _get_or_404(s, streamer_id)
    login = st.login
    s.delete(st)
    log.info("Удалён стример %s (файлы записей не удалялись)", login)


@router.put("/streamers/{streamer_id}/accounts", response_model=StreamerOut)
def set_accounts(streamer_id: int, data: StreamerAccountsIn, s: SessionDep):
    """Какие аккаунты публикуют ролики этого стримера."""
    st = _get_or_404(s, streamer_id)
    accs = list(s.scalars(select(Account).where(Account.id.in_(data.account_ids)))) if data.account_ids else []
    if len(accs) != len(set(data.account_ids)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Аккаунт не найден")
    st.accounts = accs
    s.flush()
    return st

from __future__ import annotations

import html
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import HTMLResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Account, AccountStatus, Platform
from ..platforms.base import PlatformError
from ..platforms.tiktok import REDIRECT_PATH, SCOPES
from ..schemas import (
    AccountOut,
    AccountUpdate,
    OAuthFlowOut,
    OAuthStartOut,
    PlatformSetupOut,
    TikTokAccountSettings,
)
from ..services.accounts import AccountService, NotConfigured
from ..services.publishing import counts_24h
from .deps import get_session

router = APIRouter(tags=["accounts"])
oauth_router = APIRouter(tags=["oauth"])  # вне /api: сюда возвращает браузер, токена у него нет

SessionDep = Annotated[Session, Depends(get_session)]


def get_accounts(request: Request) -> AccountService:
    return request.app.state.accounts


AccountsDep = Annotated[AccountService, Depends(get_accounts)]


def _out(s: Session, acc: Account) -> AccountOut:
    out = AccountOut.model_validate(acc)
    out.published_24h, out.queued = counts_24h(s, acc.id)
    return out


@router.get("/accounts", response_model=list[AccountOut])
def list_accounts(s: SessionDep):
    return [_out(s, a) for a in s.scalars(select(Account).order_by(Account.id))]


@router.get("/platforms/tiktok", response_model=PlatformSetupOut)
def tiktok_setup(svc: AccountsDep):
    configured = bool(svc.secrets.get("tiktok_client_key") and svc.secrets.get("tiktok_client_secret"))
    return PlatformSetupOut(
        platform=Platform.TIKTOK,
        configured=configured,
        redirect_uri=svc.redirect_uri(Platform.TIKTOK),
        redirect_uri_pattern=f"http://127.0.0.1:*{REDIRECT_PATH}",
        scopes=SCOPES,
    )


@router.post("/accounts/tiktok/connect", response_model=OAuthStartOut)
def connect_tiktok(svc: AccountsDep):
    try:
        flow, url = svc.start_flow(Platform.TIKTOK)
    except NotConfigured as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e)) from None
    return OAuthStartOut(flow_id=flow.id, auth_url=url, redirect_uri=flow.redirect_uri)


@router.get("/oauth/flows/{flow_id}", response_model=OAuthFlowOut)
def flow_status(flow_id: str, svc: AccountsDep):
    flow = svc.get_flow(flow_id)
    if flow is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Сессия входа не найдена или устарела")
    return OAuthFlowOut(status=flow.status, account_id=flow.account_id, error=flow.error)  # type: ignore[arg-type]


@router.patch("/accounts/{account_id}", response_model=AccountOut)
def update_account(account_id: int, data: AccountUpdate, s: SessionDep):
    acc = s.get(Account, account_id)
    if acc is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Аккаунт не найден")
    try:
        acc.settings = TikTokAccountSettings.model_validate({**(acc.settings or {}), **data.settings}).model_dump()
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    s.flush()
    return _out(s, acc)


@router.post("/accounts/{account_id}/check", response_model=AccountOut)
def check_account(account_id: int, s: SessionDep, svc: AccountsDep):
    """Проверить токен и обновить данные аккаунта (видимость, макс. длительность)."""
    acc = s.get(Account, account_id)
    if acc is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Аккаунт не найден")
    try:
        token = svc.access_token(s, acc)
        acc.creator_info = svc.tiktok().creator_info(token)
        acc.status, acc.last_error = AccountStatus.OK, None
    except (PlatformError, NotConfigured) as e:
        acc.last_error = str(e)
        s.commit()
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(e)) from None
    s.flush()
    return _out(s, acc)


@router.delete("/accounts/{account_id}", status_code=status.HTTP_204_NO_CONTENT)
def disconnect(account_id: int, s: SessionDep, svc: AccountsDep):
    acc = s.get(Account, account_id)
    if acc is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Аккаунт не найден")
    svc.disconnect(s, acc)


class PastedCallback(BaseModel):
    url: str


@router.post("/accounts/tiktok/complete", response_model=OAuthFlowOut)
def complete_pasted(body: PastedCallback, s: SessionDep, svc: AccountsDep):
    """Сервер в облаке: TikTok вернёт браузер на 127.0.0.1 (страница не откроется) — пользователь
    копирует адрес из строки браузера и вставляет его сюда."""
    from urllib.parse import parse_qs, urlparse

    q = parse_qs(urlparse(body.url.strip()).query)
    state = (q.get("state") or [""])[0]
    if not state:
        raise HTTPException(422, "В адресе нет параметров входа — скопируйте его целиком из адресной строки")
    try:
        flow = svc.complete_flow(s, state, (q.get("code") or [None])[0],
                                 (q.get("error_description") or q.get("error") or [None])[0])
    except PlatformError as e:
        raise HTTPException(400, str(e)) from None
    return OAuthFlowOut(status=flow.status, account_id=flow.account_id, error=flow.error)  # type: ignore[arg-type]


_PAGE = """<!doctype html><html lang="ru"><meta charset="utf-8"><title>Clip Farm</title>
<style>body{{background:#0d0f14;color:#e2e8f0;font:16px "Segoe UI",system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}}
.c{{background:#151821;border:1px solid #262b3d;border-radius:20px;padding:40px 48px;text-align:center;max-width:460px}}
h1{{margin:0 0 12px;font-size:24px}}p{{color:#8a91a8;margin:0}}.i{{font-size:48px;margin-bottom:12px}}</style>
<div class="c"><div class="i">{icon}</div><h1>{title}</h1><p>{text}</p></div></html>"""


@oauth_router.get(REDIRECT_PATH, response_class=HTMLResponse)
def tiktok_callback(request: Request, s: SessionDep, svc: AccountsDep):
    q = request.query_params
    try:
        flow = svc.complete_flow(s, q.get("state", ""), q.get("code"), q.get("error_description") or q.get("error"))
    except PlatformError as e:
        return HTMLResponse(_PAGE.format(icon="⚠️", title="Не получилось", text=html.escape(str(e))), status_code=400)
    if flow.status == "done":
        return HTMLResponse(_PAGE.format(icon="✅", title="TikTok подключён",
                                         text="Можно закрыть эту вкладку и вернуться в Clip Farm."))
    return HTMLResponse(_PAGE.format(icon="⚠️", title="Не получилось", text=html.escape(flow.error or "")), status_code=400)

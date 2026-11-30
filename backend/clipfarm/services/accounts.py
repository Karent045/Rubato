"""Аккаунты платформ: OAuth-потоки, хранение и обновление токенов."""

from __future__ import annotations

import logging
import secrets as pysecrets
import threading
import time
from dataclasses import dataclass, field
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import AppConfig
from ..db import utcnow
from ..models import Account, AccountStatus, Platform
from ..platforms.base import ErrorKind, PlatformError, TokenSet
from ..platforms.tiktok import REDIRECT_PATH, TikTokClient, make_pkce
from ..schemas import TikTokAccountSettings
from ..secrets import SecretStore

log = logging.getLogger("clipfarm.accounts")

FLOW_TTL_S = 15 * 60
REFRESH_MARGIN = timedelta(minutes=10)


class NotConfigured(Exception):
    pass


@dataclass
class OAuthFlow:
    id: str
    platform: Platform
    state: str
    verifier: str
    redirect_uri: str
    created: float = field(default_factory=time.monotonic)
    status: str = "pending"  # pending | done | error
    account_id: int | None = None
    error: str | None = None


class AccountService:
    """Создаётся один раз на приложение (app.state.accounts)."""

    def __init__(self, config: AppConfig, secrets: SecretStore, http_factory=None) -> None:
        self.config = config
        self.secrets = secrets
        self._flows: dict[str, OAuthFlow] = {}
        self._lock = threading.Lock()
        self._token_locks: dict[int, threading.Lock] = {}
        self._http_factory = http_factory  # для тестов: подмена HTTP-клиента

    # ---------- клиенты ----------

    def tiktok(self) -> TikTokClient:
        key, secret = self.secrets.get("tiktok_client_key"), self.secrets.get("tiktok_client_secret")
        if not key or not secret:
            raise NotConfigured("Укажите TikTok Client Key и Client Secret в разделе «Аккаунты»")
        return TikTokClient(key, secret, http=self._http_factory() if self._http_factory else None)

    def redirect_uri(self, platform: Platform) -> str:
        assert platform == Platform.TIKTOK
        return f"http://127.0.0.1:{self.config.port}{REDIRECT_PATH}"

    # ---------- OAuth ----------

    def start_flow(self, platform: Platform) -> tuple[OAuthFlow, str]:
        client = self.tiktok()
        verifier, challenge = make_pkce()
        flow = OAuthFlow(
            id=pysecrets.token_urlsafe(12),
            platform=platform,
            state=pysecrets.token_urlsafe(24),
            verifier=verifier,
            redirect_uri=self.redirect_uri(platform),
        )
        with self._lock:
            self._gc()
            self._flows[flow.id] = flow
        return flow, client.authorize_url(flow.redirect_uri, flow.state, challenge)

    def get_flow(self, flow_id: str) -> OAuthFlow | None:
        with self._lock:
            self._gc()
            return self._flows.get(flow_id)

    def _gc(self) -> None:
        now = time.monotonic()
        for k in [k for k, f in self._flows.items() if now - f.created > FLOW_TTL_S]:
            del self._flows[k]

    def complete_flow(self, s: Session, state: str, code: str | None, error: str | None) -> OAuthFlow:
        with self._lock:
            flow = next((f for f in self._flows.values() if pysecrets.compare_digest(f.state, state)), None)
        if flow is None:
            raise PlatformError(ErrorKind.FATAL, "bad_state", "Сессия входа устарела — начните подключение заново")
        if flow.status != "pending":
            return flow
        try:
            if error or not code:
                raise PlatformError(ErrorKind.FATAL, error or "no_code", f"Вход отменён: {error or 'нет кода'}")
            client = self.tiktok()
            tokens = client.exchange_code(code, flow.redirect_uri, flow.verifier)
            profile = client.user_info(tokens.access_token)
            ext_id = tokens.external_id or profile.external_id
            acc = s.scalar(select(Account).where(Account.platform == flow.platform, Account.external_id == ext_id))
            if acc is None:
                acc = Account(platform=flow.platform, external_id=ext_id,
                              settings=TikTokAccountSettings().model_dump())
                s.add(acc)
            acc.display_name = profile.display_name or profile.username or ext_id
            acc.username = profile.username
            acc.avatar_url = profile.avatar_url
            acc.status = AccountStatus.OK
            acc.last_error = None
            s.flush()
            self._store_tokens(acc, tokens)
            try:
                acc.creator_info = client.creator_info(tokens.access_token)
            except PlatformError as e:
                log.warning("creator_info недоступен: %s", e)
            s.commit()
            flow.status, flow.account_id = "done", acc.id
            log.info("Подключён TikTok-аккаунт %s", acc.display_name, extra={"event": "account_connected"})
        except (PlatformError, NotConfigured) as e:
            flow.status, flow.error = "error", str(e)
            log.error("Не удалось подключить TikTok: %s", e)
        return flow

    # ---------- токены ----------

    def _store_tokens(self, acc: Account, t: TokenSet) -> None:
        self.secrets.set_json(acc.secret_key, {"access": t.access_token, "refresh": t.refresh_token})
        acc.token_expires_at = t.expires_at
        acc.refresh_expires_at = t.refresh_expires_at or acc.refresh_expires_at
        if t.scopes:
            acc.scopes = t.scopes

    def access_token(self, s: Session, acc: Account, *, force_refresh: bool = False) -> str:
        """Действующий access token; при необходимости обновляет его (потокобезопасно)."""
        lock = self._token_locks.setdefault(acc.id, threading.Lock())
        with lock:
            stored = self.secrets.get_json(acc.secret_key) or {}
            fresh = acc.token_expires_at and acc.token_expires_at - utcnow() > REFRESH_MARGIN
            if stored.get("access") and fresh and not force_refresh:
                return stored["access"]
            if not stored.get("refresh"):
                self._mark_expired(s, acc, "Нет refresh-токена — войдите заново")
                raise PlatformError(ErrorKind.AUTH, "no_refresh", "Требуется повторный вход в TikTok")
            try:
                tokens = self.tiktok().refresh(stored["refresh"])
            except PlatformError as e:
                if e.kind == ErrorKind.AUTH:
                    self._mark_expired(s, acc, str(e))
                raise
            self._store_tokens(acc, tokens)
            s.commit()
            log.info("Обновлён токен TikTok %s", acc.display_name)
            return tokens.access_token

    def _mark_expired(self, s: Session, acc: Account, reason: str) -> None:
        acc.status = AccountStatus.EXPIRED
        acc.last_error = reason
        s.commit()
        log.error("Аккаунт %s требует повторного входа: %s", acc.display_name, reason,
                  extra={"event": "account_expired"})

    def disconnect(self, s: Session, acc: Account) -> None:
        stored = self.secrets.get_json(acc.secret_key) or {}
        if stored.get("access"):
            try:
                self.tiktok().revoke(stored["access"])
            except NotConfigured:
                pass
        self.secrets.delete(acc.secret_key)
        s.delete(acc)

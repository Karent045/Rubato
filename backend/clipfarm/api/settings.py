from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from keyring.errors import KeyringError
from sqlalchemy.orm import Session

from ..config import AppConfig
from ..schemas import AppSettings, AppSettingsOut, SecretIn, SecretsStatus
from ..secrets import KNOWN_SECRETS, MAX_SECRET_LEN, SecretStore
from ..services import settings_store
from .deps import get_config, get_secrets, get_session

router = APIRouter(tags=["settings"])
log = logging.getLogger("clipfarm.settings")


@router.get("/settings", response_model=AppSettingsOut)
def get_settings(s: Annotated[Session, Depends(get_session)], cfg: Annotated[AppConfig, Depends(get_config)]):
    return settings_store.to_out(settings_store.load_settings(s), cfg.paths)


@router.put("/settings", response_model=AppSettingsOut)
def put_settings(
    data: AppSettings,
    s: Annotated[Session, Depends(get_session)],
    cfg: Annotated[AppConfig, Depends(get_config)],
):
    for field in ("recordings_dir", "clips_dir"):
        raw = getattr(data, field)
        if raw is not None and raw.strip() == "":
            setattr(data, field, None)
        elif raw:
            try:
                setattr(data, field, settings_store.validate_dir(raw))
            except (OSError, ValueError) as e:
                raise HTTPException(422, f"Папка недоступна: {e}") from None
    # Привязкой Telegram управляет бот (/api/telegram/*): форма с устаревшими данными не должна её сбросить.
    cur = settings_store.load_settings(s)
    data.telegram_chat_id = cur.telegram_chat_id
    data.telegram_enabled = cur.telegram_enabled if cur.telegram_chat_id else False
    settings_store.save_settings(s, data)
    log.info("Настройки сохранены")
    return settings_store.to_out(data, cfg.paths)


@router.get("/secrets", response_model=SecretsStatus)
def secrets_status(secrets: Annotated[SecretStore, Depends(get_secrets)]):
    """Только факт наличия: значения секретов наружу не отдаются никогда."""
    return SecretsStatus(secrets=secrets.status(), labels=KNOWN_SECRETS)


def _check_name(name: str) -> None:
    if name not in KNOWN_SECRETS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Неизвестный секрет")


@router.put("/secrets/{name}", status_code=status.HTTP_204_NO_CONTENT)
def set_secret(name: str, body: SecretIn, secrets: Annotated[SecretStore, Depends(get_secrets)]):
    _check_name(name)
    value = body.value.strip()
    if not value:
        raise HTTPException(422, "Пустое значение")
    if len(value) > MAX_SECRET_LEN:
        raise HTTPException(422, "Слишком длинное значение")
    try:
        secrets.set(name, value)
    except KeyringError as e:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, f"Credential Manager: {e}") from None
    log.info("Секрет «%s» обновлён", KNOWN_SECRETS[name])


@router.delete("/secrets/{name}", status_code=status.HTTP_204_NO_CONTENT)
def delete_secret(name: str, secrets: Annotated[SecretStore, Depends(get_secrets)]):
    _check_name(name)
    secrets.delete(name)
    log.info("Секрет «%s» удалён", KNOWN_SECRETS[name])

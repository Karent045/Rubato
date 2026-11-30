from __future__ import annotations

from collections.abc import Iterator

from fastapi import Request
from sqlalchemy.orm import Session

from ..config import AppConfig
from ..db import Database
from ..secrets import SecretStore


def get_db(request: Request) -> Database:
    return request.app.state.db


def get_session(request: Request) -> Iterator[Session]:
    db: Database = request.app.state.db
    with db.session() as s:
        yield s


def get_config(request: Request) -> AppConfig:
    return request.app.state.config


def get_secrets(request: Request) -> SecretStore:
    return request.app.state.secrets

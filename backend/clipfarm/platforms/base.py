from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum


class ErrorKind(StrEnum):
    RETRY = "retry"  # временная ошибка: сеть, 5xx, лимит запросов
    AUTH = "auth"  # токен недействителен — нужен refresh или повторный вход
    FATAL = "fatal"  # повтор не поможет (контент, права, лимиты аккаунта)


class PlatformError(Exception):
    def __init__(self, kind: ErrorKind, code: str, message: str, http_status: int | None = None) -> None:
        super().__init__(message)
        self.kind = kind
        self.code = code
        self.message = message
        self.http_status = http_status

    def __str__(self) -> str:
        return f"{self.message} [{self.code}]"


@dataclass
class TokenSet:
    access_token: str
    refresh_token: str | None
    expires_at: datetime | None
    refresh_expires_at: datetime | None
    scopes: list[str] = field(default_factory=list)
    external_id: str | None = None


@dataclass
class Profile:
    external_id: str
    display_name: str
    username: str | None
    avatar_url: str | None

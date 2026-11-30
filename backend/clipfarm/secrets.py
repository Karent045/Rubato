"""Секреты в Windows Credential Manager (через keyring). В БД не хранятся."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path

import keyring
from keyring.errors import KeyringError, PasswordDeleteError

SERVICE = "ClipFarm"

# Белый список: API не позволяет писать произвольные ключи.
KNOWN_SECRETS: dict[str, str] = {
    "twitch_client_id": "Twitch Client ID",
    "twitch_client_secret": "Twitch Client Secret",
    "llm_api_key": "LLM API key",
    "tiktok_client_key": "TikTok Client Key",
    "tiktok_client_secret": "TikTok Client Secret",
    "telegram_bot_token": "Telegram bot token",
    "groq_api_key": "Groq API key (субтитры)",
}

# Credential Manager ограничивает blob ~2560 байт (UTF-16 → ~1280 символов).
MAX_SECRET_LEN = 1200

log = logging.getLogger("clipfarm.secrets")


class FileSecrets:
    """Запасное хранилище для серверов без системного хранилища ключей (Docker/Linux):
    JSON-файл в папке данных с правами только для владельца."""

    def __init__(self, path: Path) -> None:
        self.path = path

    def _load(self) -> dict[str, str]:
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def get(self, name: str) -> str | None:
        return self._load().get(name)

    def set(self, name: str, value: str) -> None:
        d = self._load()
        d[name] = value
        self._write(d)

    def delete(self, name: str) -> None:
        d = self._load()
        if d.pop(name, None) is not None:
            self._write(d)

    def _write(self, d: dict[str, str]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, self.path)


def system_keyring_available() -> bool:
    from keyring.backends import fail

    try:
        return not isinstance(keyring.get_keyring(), fail.Keyring)
    except Exception:
        return False


class SecretStore:
    def __init__(self, service: str = SERVICE, fallback_file: Path | None = None) -> None:
        self.service = service
        self._warned = False
        self._file = FileSecrets(fallback_file) if fallback_file and not system_keyring_available() else None
        if self._file:
            log.info("Системное хранилище ключей недоступно — секреты в %s (только для владельца)", fallback_file)

    @property
    def backend_name(self) -> str:
        return "file" if self._file else "keyring"

    def get(self, name: str) -> str | None:
        if self._file:
            return self._file.get(name)
        try:
            return keyring.get_password(self.service, name)
        except KeyringError as e:
            if not self._warned:  # статус опрашивается каждые 5 с — не засоряем лог
                log.error("Хранилище секретов недоступно: %s", e)
                self._warned = True
            return None

    def set(self, name: str, value: str) -> None:
        if self._file:
            return self._file.set(name, value)
        keyring.set_password(self.service, name, value)

    def delete(self, name: str) -> None:
        if self._file:
            return self._file.delete(name)
        try:
            keyring.delete_password(self.service, name)
        except PasswordDeleteError:
            pass

    def get_json(self, name: str) -> dict | None:
        raw = self.get(name)
        if not raw:
            return None
        try:
            v = json.loads(raw)
            return v if isinstance(v, dict) else None
        except ValueError:
            return None

    def set_json(self, name: str, value: dict) -> None:
        self.set(name, json.dumps(value, separators=(",", ":")))

    def status(self) -> dict[str, bool]:
        return {name: bool(self.get(name)) for name in KNOWN_SECRETS}

from __future__ import annotations

import keyring
import pytest
from fastapi.testclient import TestClient
from keyring.backend import KeyringBackend
from keyring.errors import PasswordDeleteError

from clipfarm.app import create_app
from clipfarm.config import AppConfig, Paths


class MemoryKeyring(KeyringBackend):
    priority = 1  # type: ignore[assignment]

    def __init__(self) -> None:
        super().__init__()
        self.store: dict[tuple[str, str], str] = {}

    def get_password(self, service, username):
        return self.store.get((service, username))

    def set_password(self, service, username, password):
        self.store[(service, username)] = password

    def delete_password(self, service, username):
        if (service, username) not in self.store:
            raise PasswordDeleteError()
        del self.store[(service, username)]


@pytest.fixture(autouse=True)
def memory_keyring():
    prev = keyring.get_keyring()
    kr = MemoryKeyring()
    keyring.set_keyring(kr)
    yield kr
    keyring.set_keyring(prev)


@pytest.fixture
def config(tmp_path) -> AppConfig:
    return AppConfig(paths=Paths(tmp_path / "data"))


@pytest.fixture
def client(config):
    app = create_app(config)
    with TestClient(app) as c:
        yield c

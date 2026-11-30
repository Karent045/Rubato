from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

APP_NAME = "ClipFarm"


def default_data_dir() -> Path:
    """%APPDATA%\\ClipFarm on Windows, ~/.local/share/ClipFarm elsewhere."""
    base = os.environ.get("APPDATA") or str(Path.home() / ".local" / "share")
    return Path(base) / APP_NAME


@dataclass(frozen=True)
class Paths:
    root: Path

    @property
    def db(self) -> Path:
        return self.root / "clipfarm.db"

    @property
    def logs(self) -> Path:
        return self.root / "logs"

    @property
    def recordings(self) -> Path:
        return self.root / "recordings"

    @property
    def clips(self) -> Path:
        return self.root / "clips"

    @property
    def tools(self) -> Path:
        """ffmpeg / streamlink binaries downloaded on first run (stage 6)."""
        return self.root / "tools"

    def ensure(self) -> None:
        for p in (self.root, self.logs, self.recordings, self.clips, self.tools):
            p.mkdir(parents=True, exist_ok=True)


@dataclass(frozen=True)
class AppConfig:
    paths: Paths
    # Shared secret between the Tauri shell and the backend. None = dev mode (no auth).
    token: str | None = None
    parent_pid: int | None = None
    port: int = 8765  # нужен для OAuth redirect_uri (http://127.0.0.1:<port>/oauth/...)
    # Серверный режим: вход в веб-интерфейс по паролю (CLIPFARM_PASSWORD), раздача собранного фронтенда
    password: str | None = None
    web_dir: Path | None = None
    public_url: str | None = None  # https://… — адрес сервера для OAuth (TikTok) вне localhost
    # Seconds without heartbeat after which a running task is considered hung.
    heartbeat_stale_after: int = 120
    supervisor_interval: float = 15.0
    extra_cors_origins: list[str] = field(default_factory=list)

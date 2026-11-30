from __future__ import annotations

from pathlib import Path

from sqlalchemy.orm import Session

from ..config import Paths
from ..models import Setting
from ..schemas import AppSettings, AppSettingsOut

_KEY = "app"


def load_settings(s: Session) -> AppSettings:
    row = s.get(Setting, _KEY)
    return AppSettings.model_validate(row.value if row and isinstance(row.value, dict) else {})


def save_settings(s: Session, settings: AppSettings) -> None:
    row = s.get(Setting, _KEY)
    data = settings.model_dump(mode="json")
    if row is None:
        s.add(Setting(key=_KEY, value=data))
    else:
        row.value = data


def effective_dirs(settings: AppSettings, paths: Paths) -> tuple[Path, Path]:
    rec = Path(settings.recordings_dir) if settings.recordings_dir else paths.recordings
    clips = Path(settings.clips_dir) if settings.clips_dir else paths.clips
    return rec, clips


def to_out(settings: AppSettings, paths: Paths) -> AppSettingsOut:
    rec, clips = effective_dirs(settings, paths)
    return AppSettingsOut(
        **settings.model_dump(),
        effective_recordings_dir=str(rec),
        effective_clips_dir=str(clips),
        data_dir=str(paths.root),
    )


def validate_dir(raw: str) -> str:
    """Папка должна быть абсолютной и доступной для записи; создаётся при необходимости."""
    p = Path(raw).expanduser()
    if not p.is_absolute():
        raise ValueError(f"Путь должен быть абсолютным: {raw}")
    p.mkdir(parents=True, exist_ok=True)
    probe = p / ".clipfarm_write_test"
    probe.write_text("ok", encoding="utf-8")
    probe.unlink()
    return str(p)

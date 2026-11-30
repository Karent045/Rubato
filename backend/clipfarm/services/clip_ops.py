"""Операции с роликами, общие для API и Telegram-бота."""

from __future__ import annotations

import logging
from pathlib import Path

from sqlalchemy.orm import Session

from ..config import Paths
from ..models import AccountStatus, Clip, PublicationStatus
from . import media, settings_store
from .publishing import PublishError, schedule_clip

log = logging.getLogger("clipfarm.clips")


class ClipBusy(Exception):
    pass


def delete_clip(s: Session, c: Clip, paths: Paths, delete_file: bool = True) -> None:
    if any(p.status in (PublicationStatus.UPLOADING, PublicationStatus.PROCESSING) for p in c.publications):
        raise ClipBusy("Ролик сейчас загружается — дождитесь окончания")
    if c.render_status == "rendering":
        raise ClipBusy("Ролик сейчас монтируется — дождитесь окончания")
    if delete_file:
        _, clips_dir = settings_store.effective_dirs(settings_store.load_settings(s), paths)
        for f in {c.file_path, c.thumbnail_path, c.source_path}:
            # удаляем только файлы внутри папки роликов приложения
            if f and media.is_inside(Path(f), clips_dir):
                Path(f).unlink(missing_ok=True)
    log.info("Удалён ролик «%s»", c.title or f"#{c.id}", extra={"streamer_id": c.streamer_id})
    s.delete(c)


def publish_to_streamer_accounts(s: Session, c: Clip, when: str) -> int:
    """В очередь/сейчас на все привязанные к стримеру аккаунты. Возвращает число новых публикаций."""
    accounts = [a for a in c.streamer.accounts if a.status == AccountStatus.OK]
    if not accounts:
        if c.streamer.accounts:
            raise PublishError("Аккаунты стримера требуют повторного входа")
        raise PublishError("К стримеру не привязан ни один аккаунт (Публикация → Аккаунты)")
    return len(schedule_clip(s, c, accounts, when=when))

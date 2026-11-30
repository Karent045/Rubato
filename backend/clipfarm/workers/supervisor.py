"""Супервизор задач.

Этап 1: восстановление после перезапуска и watchdog зависших задач.
Этапы 2–5 регистрируют здесь реальные воркеры (запись/монтаж/публикация).
"""

from __future__ import annotations

import asyncio
import logging
from datetime import timedelta

from sqlalchemy import select

from ..db import Database, utcnow
from ..models import Streamer, Task, TaskStatus
from ..services.streamers import ensure_tasks

log = logging.getLogger("clipfarm.supervisor")


class Supervisor:
    def __init__(self, db: Database, *, stale_after_s: int = 120, interval_s: float = 15.0) -> None:
        self.db = db
        self.stale_after_s = stale_after_s
        self.interval_s = interval_s
        self._task: asyncio.Task | None = None
        self._stop = asyncio.Event()

    # ---- жизненный цикл ----

    def recover(self) -> int:
        """После рестарта процесса ни один воркер не жив: снимаем локи и ставим задачи в очередь."""
        n = 0
        with self.db.session() as s:
            for st in s.scalars(select(Streamer)):
                ensure_tasks(s, st)
            for t in s.scalars(select(Task).where(Task.locked_by.is_not(None) | (Task.status == TaskStatus.RUNNING))):
                t.locked_by = None
                t.locked_at = None
                t.status = TaskStatus.QUEUED
                n += 1
        if n:
            log.warning("Восстановлено после перезапуска задач: %d", n)
        return n

    def check_stale(self) -> int:
        """Задача RUNNING без heartbeat дольше порога → ERROR + снятие lock (воркер перезапустит)."""
        cutoff = utcnow() - timedelta(seconds=self.stale_after_s)
        n = 0
        with self.db.session() as s:
            q = select(Task).where(Task.status == TaskStatus.RUNNING)
            for t in s.scalars(q):
                hb = t.heartbeat_at or t.locked_at
                if hb is None or hb < cutoff:
                    t.status = TaskStatus.QUEUED
                    t.last_error = f"Нет heartbeat более {self.stale_after_s} с — задача перезапущена"
                    t.locked_by = None
                    t.locked_at = None
                    n += 1
                    log.error("Задача %s#%d зависла, перезапуск", t.kind, t.id, extra={"streamer_id": t.streamer_id})
        return n

    async def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                await asyncio.to_thread(self.check_stale)
            except Exception:
                log.exception("Ошибка в цикле супервизора")
            try:
                await asyncio.wait_for(self._stop.wait(), timeout=self.interval_s)
            except asyncio.TimeoutError:
                pass

    def start(self) -> None:
        self.recover()
        self._stop.clear()
        self._task = asyncio.create_task(self._loop(), name="supervisor")
        log.info("Супервизор запущен")

    async def stop(self) -> None:
        self._stop.set()
        if self._task:
            await self._task
            self._task = None

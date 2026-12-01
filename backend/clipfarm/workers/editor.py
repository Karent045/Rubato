"""Монтаж-анализ: каждая готовая часть записи → поиск моментов → ролики → очередь рендера.

Части живого стрима анализируются с задержкой ~2 минуты после окончания: за это время зрители
успевают наделать клипов, которые служат сильным сигналом.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import timedelta

from sqlalchemy import func, select

from ..config import Paths
from ..db import Database, utcnow
from ..models import Recording, RecordingStatus, Streamer, Task, TaskKind, TaskStatus
from ..secrets import SecretStore
from ..services import locks
from ..services.moments import (
    TwitchService,
    analyze_recording,
    make_llm,
    make_scan,
    make_speech,
)

log = logging.getLogger("clipfarm.editor")
OWNER = "editor"


class EditorWorker:
    def __init__(self, db: Database, paths: Paths, twitch: TwitchService, secrets: SecretStore, *,
                 interval_s: float = 10, live_delay_s: float = 120, llm_http=None) -> None:
        self.db, self.paths, self.twitch, self.secrets = db, paths, twitch, secrets
        self.interval_s, self.live_delay_s = interval_s, live_delay_s
        self.llm_http = llm_http
        self._stop = asyncio.Event()
        self._task: asyncio.Task | None = None
        self.busy: int | None = None

    def start(self) -> None:
        self._stop.clear()
        self._task = asyncio.create_task(self._loop(), name="editor")

    async def stop(self) -> None:
        self._stop.set()
        if self._task:
            await self._task

    async def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                rid = await asyncio.to_thread(self.next_recording)
                if rid is not None:
                    self.busy = rid
                    try:
                        await asyncio.to_thread(self.process, rid)
                    finally:
                        self.busy = None
                    continue
            except Exception:
                log.exception("Ошибка цикла монтажа")
            try:
                await asyncio.wait_for(self._stop.wait(), timeout=self.interval_s)
            except asyncio.TimeoutError:
                pass

    def next_recording(self) -> int | None:
        cutoff = utcnow() - timedelta(seconds=self.live_delay_s)
        with self.db.session() as s:
            q = (select(Recording).join(Streamer).where(
                Recording.status == RecordingStatus.DONE, Streamer.enabled.is_(True), Streamer.edit_enabled.is_(True),
            ).order_by(Recording.started_at))
            ready: dict[int, list[Recording]] = {}
            for r in s.scalars(q.limit(300)):
                end = r.started_at + timedelta(seconds=r.duration_s or 0)
                if r.kind != "live" or end <= cutoff:
                    ready.setdefault(r.streamer_id, []).append(r)
            if not ready:
                return None
            # по кругу между стримерами: долгая очередь одного не задерживает остальных
            last = dict(s.execute(select(Recording.streamer_id, func.max(Recording.analyzed_at))
                                  .where(Recording.streamer_id.in_(list(ready))).group_by(Recording.streamer_id)).all())
            epoch = utcnow() - timedelta(days=3650)
            sid = min(ready, key=lambda k: last.get(k) or epoch)
            parts = ready[sid]
            # сильно отстали (> часа эфира) — сначала свежие части: ролики нужнее, пока стрим горячий
            return (parts[-1] if len(parts) > 6 else parts[0]).id

    def process(self, rec_id: int) -> int:
        with self.db.session() as s:
            rec = s.get(Recording, rec_id)
            if not rec or rec.status != RecordingStatus.DONE:
                return 0
            sid = rec.streamer_id
            task = s.scalar(select(Task).where(Task.streamer_id == sid, Task.kind == TaskKind.EDIT))
            if task and not locks.acquire(s, task.id, OWNER):
                return 0  # уже монтируется в другом потоке
            try:
                rec = s.get(Recording, rec_id)
                llm = make_llm(s, self.secrets, http=self.llm_http)
                clips = analyze_recording(s, rec, self.paths, twitch=self.twitch, llm=llm,
                                          speech=make_speech(s, self.secrets, self.paths, rec) if llm else None,
                                          scan=make_scan(s, self.secrets, self.paths, rec))
                s.commit()
                if task:
                    locks.release(s, task.id, OWNER)
                return len(clips)
            except Exception as e:
                s.rollback()
                rec = s.get(Recording, rec_id)
                if rec:
                    rec.status, rec.error = RecordingStatus.ERROR, str(e)[:1000]
                    s.commit()
                log.error("Анализ записи не удался: %s", e, extra={"streamer_id": sid})
                if task:
                    locks.release(s, task.id, OWNER, error=str(e))
                return 0
            finally:
                if task:
                    t = s.get(Task, task.id)
                    if t and t.status == TaskStatus.RUNNING and t.locked_by is None:
                        t.status = TaskStatus.IDLE
                        s.commit()

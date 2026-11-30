from __future__ import annotations

import logging
import queue
import sys
import threading
import time
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path

from sqlalchemy import delete, func, select

from .db import Database
from .models import LogEntry

_FMT = "%(asctime)s %(levelname)-7s %(name)s: %(message)s"
MAX_DB_LOG_ROWS = 20_000


class DBLogHandler(logging.Handler):
    """Пишет логи `clipfarm.*` в SQLite, чтобы показывать их в UI.

    Запись идёт из отдельного потока пачками: если писать синхронно, лог внутри
    открытой транзакции запроса упрётся в блокировку SQLite (один писатель).
    Стример указывается через extra={"streamer_id": id}.
    """

    def __init__(self, db: Database, level: int = logging.INFO, flush_interval: float = 0.5) -> None:
        super().__init__(level)
        self.db = db
        self.flush_interval = flush_interval
        self._queue: queue.SimpleQueue[LogEntry | None] = queue.SimpleQueue()
        self._flushed = threading.Condition()
        self._pending = 0
        self._thread = threading.Thread(target=self._run, name="db-log-writer", daemon=True)
        self._thread.start()

    def emit(self, record: logging.LogRecord) -> None:
        try:
            msg = record.getMessage()
            if record.exc_info:
                msg += "\n" + logging.Formatter().formatException(record.exc_info)
            entry = LogEntry(
                ts=datetime.fromtimestamp(record.created, tz=timezone.utc),
                level=record.levelname,
                source=record.name.removeprefix("clipfarm.") or "core",
                streamer_id=getattr(record, "streamer_id", None),
                message=msg[:10_000],
                event=getattr(record, "event", None),
                ref=getattr(record, "ref", None),
            )
            with self._flushed:
                self._pending += 1
            self._queue.put(entry)
        except Exception:  # pragma: no cover
            self.handleError(record)

    def _run(self) -> None:
        stop = False
        while not stop:
            batch: list[LogEntry] = []
            try:
                item = self._queue.get(timeout=self.flush_interval)
                if item is None:
                    stop = True
                else:
                    batch.append(item)
                while True:
                    item = self._queue.get_nowait()
                    if item is None:
                        stop = True
                    else:
                        batch.append(item)
            except queue.Empty:
                pass
            if not batch:
                continue
            for attempt in range(5):
                try:
                    with self.db.session() as s:
                        s.add_all(batch)
                    break
                except Exception as e:  # БД занята — повторим; в файловом логе запись уже есть
                    if attempt == 4:
                        print(f"[clipfarm] не удалось записать {len(batch)} логов в БД: {e}", file=sys.stderr)
                    time.sleep(0.5 * (attempt + 1))
            with self._flushed:
                self._pending -= len(batch)
                self._flushed.notify_all()

    def flush(self, timeout: float = 5.0) -> None:
        with self._flushed:
            self._flushed.wait_for(lambda: self._pending <= 0, timeout=timeout)

    def close(self) -> None:
        self._queue.put(None)
        self._thread.join(timeout=5)
        super().close()


def setup_logging(logs_dir: Path, db: Database) -> DBLogHandler:
    logs_dir.mkdir(parents=True, exist_ok=True)
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    # Повторный вызов (тесты) не должен дублировать хендлеры.
    for h in list(root.handlers):
        if getattr(h, "_clipfarm", False):
            root.removeHandler(h)

    fh = RotatingFileHandler(logs_dir / "clipfarm.log", maxBytes=5 * 1024 * 1024, backupCount=5, encoding="utf-8")
    fh.setFormatter(logging.Formatter(_FMT))
    fh._clipfarm = True  # type: ignore[attr-defined]
    root.addHandler(fh)

    sh = logging.StreamHandler()  # в dev видно в терминале; в Tauri stdout/stderr уходят в файл
    sh.setFormatter(logging.Formatter(_FMT))
    sh._clipfarm = True  # type: ignore[attr-defined]
    root.addHandler(sh)

    app_logger = logging.getLogger("clipfarm")
    for h in list(app_logger.handlers):
        if isinstance(h, DBLogHandler):
            app_logger.removeHandler(h)
            h.close()
    handler = DBLogHandler(db)
    app_logger.addHandler(handler)
    return handler


def prune_db_logs(db: Database, keep: int = MAX_DB_LOG_ROWS) -> int:
    with db.session() as s:
        total = s.scalar(select(func.count(LogEntry.id))) or 0
        if total <= keep:
            return 0
        cutoff = s.scalar(select(LogEntry.id).order_by(LogEntry.id.desc()).offset(keep).limit(1))
        res = s.execute(delete(LogEntry).where(LogEntry.id <= cutoff))
        return res.rowcount or 0

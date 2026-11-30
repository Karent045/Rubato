"""Атомарные lock/heartbeat задач через условный UPDATE в SQLite.

Гарантирует, что один этап одного стримера не выполняется двумя воркерами
одновременно (например, монтаж в два потока).
"""

from __future__ import annotations

from datetime import timedelta

from sqlalchemy import or_, update
from sqlalchemy.orm import Session

from ..db import utcnow
from ..models import Task, TaskStatus


def acquire(s: Session, task_id: int, owner: str, stale_after_s: int = 120) -> bool:
    now = utcnow()
    stale = now - timedelta(seconds=stale_after_s)
    res = s.execute(
        update(Task)
        .where(Task.id == task_id)
        .where(
            or_(
                Task.locked_by.is_(None),
                Task.locked_by == owner,
                Task.heartbeat_at.is_(None) & (Task.locked_at < stale),
                Task.heartbeat_at < stale,
            )
        )
        .values(
            locked_by=owner,
            locked_at=now,
            heartbeat_at=now,
            last_run_at=now,
            status=TaskStatus.RUNNING,
            attempts=Task.attempts + 1,
        )
        .execution_options(synchronize_session=False)
    )
    s.commit()
    return (res.rowcount or 0) == 1


def heartbeat(s: Session, task_id: int, owner: str) -> bool:
    res = s.execute(
        update(Task)
        .where(Task.id == task_id, Task.locked_by == owner)
        .values(heartbeat_at=utcnow())
        .execution_options(synchronize_session=False)
    )
    s.commit()
    return (res.rowcount or 0) == 1


def release(s: Session, task_id: int, owner: str, *, error: str | None = None) -> bool:
    values: dict = {"locked_by": None, "locked_at": None}
    if error:
        values.update(status=TaskStatus.ERROR, last_error=error[:4000])
    else:
        values.update(status=TaskStatus.IDLE, last_error=None, attempts=0)
    res = s.execute(
        update(Task)
        .where(Task.id == task_id, Task.locked_by == owner)
        .values(**values)
        .execution_options(synchronize_session=False)
    )
    s.commit()
    return (res.rowcount or 0) == 1

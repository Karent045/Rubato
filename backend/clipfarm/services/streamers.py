from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..models import Streamer, Task, TaskKind, TaskStatus
from ..schemas import EditSettings, PublishSettings, StreamerCreate, StreamerUpdate


class StreamerExists(Exception):
    pass


def get_all(s: Session) -> list[Streamer]:
    return list(s.scalars(select(Streamer).options(selectinload(Streamer.tasks), selectinload(Streamer.accounts)).order_by(Streamer.id)))


def get_one(s: Session, streamer_id: int) -> Streamer | None:
    return s.scalar(select(Streamer).options(selectinload(Streamer.tasks), selectinload(Streamer.accounts)).where(Streamer.id == streamer_id))


def ensure_tasks(s: Session, streamer: Streamer) -> None:
    """У каждого стримера ровно по одной задаче на этап."""
    have = {t.kind for t in streamer.tasks}
    for kind in TaskKind:
        if kind not in have:
            streamer.tasks.append(Task(kind=kind, status=TaskStatus.IDLE))


def create(s: Session, data: StreamerCreate) -> Streamer:
    if s.scalar(select(Streamer.id).where(Streamer.login == data.login)):
        raise StreamerExists(data.login)
    st = Streamer(
        login=data.login,
        display_name=(data.display_name or "").strip() or data.login,
        record_mode=data.record_mode,
        backup_retention_hours=data.backup_retention_hours,
        stop_record_with_edit=data.stop_record_with_edit,
        edit_settings=EditSettings().model_dump(mode="json"),
        publish_settings=PublishSettings().model_dump(mode="json"),
        tasks=[],
    )
    ensure_tasks(s, st)
    s.add(st)
    s.flush()
    return st


def update(s: Session, st: Streamer, data: StreamerUpdate) -> Streamer:
    patch = data.model_dump(exclude_unset=True)
    if "edit_settings" in patch:
        merged = {**(st.edit_settings or {}), **(patch.pop("edit_settings") or {})}
        st.edit_settings = EditSettings.model_validate(merged).model_dump(mode="json")
    if "publish_settings" in patch:
        merged = {**(st.publish_settings or {}), **(patch.pop("publish_settings") or {})}
        st.publish_settings = PublishSettings.model_validate(merged).model_dump(mode="json")
    for k, v in patch.items():
        if v is None and k != "display_name":
            continue
        if k == "display_name":
            v = (v or "").strip() or st.login
        setattr(st, k, v)
    s.flush()
    return st

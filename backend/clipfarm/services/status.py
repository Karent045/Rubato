"""Сводный статус стримера для карточек «Обзор»: три этапа + список проблем."""

from __future__ import annotations

from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import utcnow
from ..models import (
    AccountStatus,
    Clip,
    ClipStatus,
    Recording,
    RecordingStatus,
    Streamer,
    TaskKind,
    TaskStatus,
)
from ..schemas import StageStatus, StreamerOut, StreamerOverview, StreamerStats, TaskOut

STAGE_TITLES = {TaskKind.RECORD: "Запись", TaskKind.EDIT: "Монтаж", TaskKind.PUBLISH: "Публикация"}


def _stage(streamer: Streamer, kind: TaskKind, stale_after_s: int) -> tuple[StageStatus, str | None]:
    task = streamer.task(kind)
    task_out = TaskOut.model_validate(task) if task else None
    title = STAGE_TITLES[kind]

    if not streamer.stage_enabled(kind):
        return StageStatus(kind=kind, state="off", task=task_out), None
    if task is None:
        msg = f"{title}: задача не создана"
        return StageStatus(kind=kind, state="error", detail=msg, task=None), msg

    if task.status == TaskStatus.RUNNING:
        hb = task.heartbeat_at or task.locked_at
        if hb and utcnow() - hb > timedelta(seconds=stale_after_s):
            mins = int((utcnow() - hb).total_seconds() // 60)
            msg = f"{title}: задача не отвечает {mins} мин"
            return StageStatus(kind=kind, state="error", detail=msg, task=task_out), msg
        return StageStatus(kind=kind, state="running", task=task_out), None

    if task.status == TaskStatus.ERROR:
        msg = f"{title}: {task.last_error or 'ошибка'}"
        return StageStatus(kind=kind, state="error", detail=task.last_error, task=task_out), msg

    return StageStatus(kind=kind, state="on", task=task_out), None


def config_problems(streamer: Streamer, secrets: dict[str, bool]) -> list[str]:
    problems: list[str] = []
    if streamer.stage_enabled(TaskKind.RECORD) and not (
        secrets.get("twitch_client_id") and secrets.get("twitch_client_secret")
    ):
        problems.append("Не заданы ключи Twitch API (Настройки)")
    if streamer.stage_enabled(TaskKind.EDIT) and not secrets.get("llm_api_key"):
        problems.append("Не задан ключ LLM — поиск моментов будет без LLM (Настройки)")
    if streamer.stage_enabled(TaskKind.PUBLISH):
        if not streamer.accounts:
            problems.append("Не привязаны аккаунты для публикации")
        for a in streamer.accounts:
            if a.status != AccountStatus.OK:
                problems.append(f"Аккаунт {a.display_name}: нужен повторный вход")
    return problems


def stats_for(s: Session, streamer_id: int) -> StreamerStats:
    rec_count, rec_last = s.execute(
        select(func.count(Recording.id), func.max(Recording.started_at)).where(Recording.streamer_id == streamer_id)
    ).one()
    rows = s.execute(
        select(Clip.status, func.count(Clip.id)).where(Clip.streamer_id == streamer_id).group_by(Clip.status)
    ).all()
    by_status = {st: n for st, n in rows}
    # func.max наследует тип колонки (UTCDateTime) → приходит aware datetime
    last_clip = s.scalar(select(func.max(Clip.created_at)).where(Clip.streamer_id == streamer_id))
    waiting, oldest = s.execute(select(func.count(Recording.id), func.min(Recording.started_at)).where(
        Recording.streamer_id == streamer_id, Recording.status == RecordingStatus.DONE)).one()
    render_waiting = s.scalar(select(func.count(Clip.id)).where(
        Clip.streamer_id == streamer_id, Clip.render_status.in_(("queued", "rendering")))) or 0
    last = s.execute(select(Recording.analyzed_at, Recording.error).where(
        Recording.streamer_id == streamer_id, Recording.status.in_((RecordingStatus.PROCESSED, RecordingStatus.ERROR)),
        Recording.analyzed_at.is_not(None) | Recording.error.is_not(None)).order_by(Recording.started_at.desc()).limit(1)).first()
    return StreamerStats(
        parts_waiting=waiting or 0,
        oldest_wait_min=int((utcnow() - oldest).total_seconds() // 60) if oldest else None,
        render_waiting=render_waiting,
        last_analysis_at=last[0] if last else None,
        last_analysis_error=(last[1] or None) if last else None,
        recordings=rec_count or 0,
        last_recording_at=rec_last,
        clips_total=sum(by_status.values()),
        clips_pending=by_status.get(ClipStatus.PENDING_PUBLISH, 0),
        clips_published=by_status.get(ClipStatus.PUBLISHED, 0),
        last_clip_at=last_clip,
    )


def overview_for(s: Session, streamer: Streamer, secrets: dict[str, bool], stale_after_s: int) -> StreamerOverview:
    stages: list[StageStatus] = []
    problems: list[str] = []
    for kind in (TaskKind.RECORD, TaskKind.EDIT, TaskKind.PUBLISH):
        st, problem = _stage(streamer, kind, stale_after_s)
        stages.append(st)
        if problem:
            problems.append(problem)
    problems.extend(config_problems(streamer, secrets))
    return StreamerOverview(
        streamer=StreamerOut.model_validate(streamer),
        stages=stages,
        problems=problems,
        stats=stats_for(s, streamer.id),
    )

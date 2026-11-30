"""Очередь публикаций: планирование слотов по расписанию, постановка в очередь, статусы роликов."""

from __future__ import annotations

import random
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import utcnow
from ..models import (
    ACTIVE_PUBLICATION,
    Account,
    AccountStatus,
    Clip,
    ClipStatus,
    Publication,
    PublicationStatus,
    Streamer,
)
from ..schemas import PublishSettings

PUBLISHABLE = (ClipStatus.RENDERED, ClipStatus.PENDING_PUBLISH, ClipStatus.PUBLISHED, ClipStatus.ERROR)


class PublishError(Exception):
    pass


# ---------- расписание ----------

def _local(dt: datetime) -> datetime:
    return dt.astimezone()  # локальный часовой пояс ПК


def in_quiet_hours(dt: datetime, quiet_from: int, quiet_to: int) -> bool:
    if quiet_from == quiet_to:
        return False
    h = _local(dt).hour
    return quiet_from <= h < quiet_to if quiet_from < quiet_to else (h >= quiet_from or h < quiet_to)


def skip_quiet_hours(dt: datetime, quiet_from: int, quiet_to: int) -> datetime:
    if not in_quiet_hours(dt, quiet_from, quiet_to):
        return dt
    loc = _local(dt)
    end = loc.replace(hour=quiet_to, minute=0, second=0, microsecond=0)
    if end <= loc:
        end += timedelta(days=1)
    return end.astimezone(timezone.utc)


def next_slot(
    s: Session, account_id: int, ps: PublishSettings, *, now: datetime | None = None, rng: random.Random | None = None
) -> datetime:
    """Ближайшее допустимое время публикации в аккаунт с учётом интервала, лимита в сутки,
    случайного сдвига и тихих часов."""
    now = now or utcnow()
    rng = rng or random.Random()
    times = sorted(
        t for (t,) in s.execute(
            select(Publication.scheduled_at).where(
                Publication.account_id == account_id,
                Publication.status.in_((*ACTIVE_PUBLICATION, PublicationStatus.PUBLISHED)),
                Publication.scheduled_at >= now - timedelta(days=1),
            )
        )
    )
    t = max(now, times[-1] + timedelta(minutes=ps.min_interval_min)) if times else now
    if ps.jitter_min:
        t += timedelta(minutes=rng.uniform(0, ps.jitter_min))
    for _ in range(400):  # защита от бесконечного цикла при экзотических настройках
        t = skip_quiet_hours(t, ps.quiet_from, ps.quiet_to)
        window = [x for x in times if t - timedelta(days=1) < x <= t]
        if len(window) < ps.per_day:
            # минимальный интервал до соседей в обе стороны
            clash = next((x for x in times if abs((x - t).total_seconds()) < ps.min_interval_min * 60), None)
            if clash is None:
                return t
            t = clash + timedelta(minutes=ps.min_interval_min)
            continue
        t = window[0] + timedelta(days=1, seconds=1)
    return t


# ---------- постановка в очередь ----------

def schedule_clip(
    s: Session, clip: Clip, accounts: list[Account], *, when: str = "queue", at: datetime | None = None,
    rng: random.Random | None = None,
) -> list[Publication]:
    if not clip.file_path:
        raise PublishError("У ролика нет видеофайла — сначала смонтируйте его")
    if clip.status == ClipStatus.CANDIDATE:
        raise PublishError("Ролик ещё не смонтирован")
    if not accounts:
        raise PublishError("Не выбран ни один аккаунт. Привяжите аккаунт к стримеру в колонке «Публикация»")
    ps = PublishSettings.model_validate(clip.streamer.publish_settings or {})
    created: list[Publication] = []
    for acc in accounts:
        busy = next((p for p in clip.publications if p.account_id == acc.id and p.status in ACTIVE_PUBLICATION), None)
        if busy:
            if when == "now" and busy.status == PublicationStatus.SCHEDULED:
                busy.scheduled_at = utcnow()
                busy.next_attempt_at = None
            continue
        if when == "now":
            ts = utcnow()
        elif when == "at" and at is not None:
            ts = at if at.tzinfo else at.replace(tzinfo=timezone.utc)
        else:
            ts = next_slot(s, acc.id, ps, rng=rng)
        pub = Publication(clip=clip, account=acc, scheduled_at=ts, status=PublicationStatus.SCHEDULED)
        s.add(pub)
        s.flush()
        created.append(pub)
    sync_clip_status(clip)
    return created


def sync_clip_status(clip: Clip) -> None:
    pubs = clip.publications
    if clip.status == ClipStatus.CANDIDATE:
        return
    urls = {p.account.platform.value if p.account else str(p.account_id): p.url for p in pubs
            if p.status == PublicationStatus.PUBLISHED and p.url}
    clip.published_urls = urls
    active = [p for p in pubs if p.status in ACTIVE_PUBLICATION]
    if active:
        clip.status = ClipStatus.PENDING_PUBLISH
        clip.scheduled_at = min(p.scheduled_at for p in active)
    elif any(p.status == PublicationStatus.PUBLISHED for p in pubs):
        clip.status, clip.scheduled_at = ClipStatus.PUBLISHED, None
    elif any(p.status == PublicationStatus.FAILED for p in pubs):
        clip.status, clip.scheduled_at = ClipStatus.ERROR, None
        clip.error = next(p.error for p in reversed(pubs) if p.status == PublicationStatus.FAILED)
    elif clip.file_path:
        clip.status, clip.scheduled_at = ClipStatus.RENDERED, None


def auto_schedule(s: Session) -> int:
    """Режим «Авто»: готовые ролики стримеров с включённой публикацией сами встают в очередь."""
    n = 0
    for st in s.scalars(select(Streamer).where(Streamer.enabled.is_(True), Streamer.publish_enabled.is_(True))):
        ps = PublishSettings.model_validate(st.publish_settings or {})
        accounts = [a for a in st.accounts if a.status == AccountStatus.OK]
        if ps.approval != "auto" or not accounts:
            continue
        clips = s.scalars(
            select(Clip).where(Clip.streamer_id == st.id, Clip.status == ClipStatus.RENDERED, ~Clip.publications.any())
            .order_by(Clip.score.desc(), Clip.created_at)
        )
        for clip in clips:
            schedule_clip(s, clip, accounts)
            n += 1
    return n


def counts_24h(s: Session, account_id: int) -> tuple[int, int]:
    since = utcnow() - timedelta(days=1)
    published = s.scalar(select(func.count(Publication.id)).where(
        Publication.account_id == account_id, Publication.status == PublicationStatus.PUBLISHED,
        Publication.finished_at >= since)) or 0
    queued = s.scalar(select(func.count(Publication.id)).where(
        Publication.account_id == account_id, Publication.status.in_(ACTIVE_PUBLICATION))) or 0
    return published, queued

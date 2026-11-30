from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Column,
    Enum,
    Float,
    ForeignKey,
    Integer,
    String,
    Table,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base, UTCDateTime, utcnow


def _enum(e: type[StrEnum]) -> Enum:
    return Enum(e, native_enum=False, length=32, values_callable=lambda x: [m.value for m in x])


class RecordMode(StrEnum):
    PC = "pc"  # постоянная запись на ПК
    BACKUP = "backup"  # резервная запись с автоудалением через N часов


class TaskKind(StrEnum):
    RECORD = "record"
    EDIT = "edit"
    PUBLISH = "publish"


class TaskStatus(StrEnum):
    IDLE = "idle"
    QUEUED = "queued"
    RUNNING = "running"
    ERROR = "error"


class RecordingStatus(StrEnum):
    RECORDING = "recording"
    DONE = "done"  # записан, ждёт анализа
    PROCESSED = "processed"
    ERROR = "error"
    DELETED = "deleted"


class ClipStatus(StrEnum):
    CANDIDATE = "candidate"
    RENDERED = "rendered"
    PENDING_PUBLISH = "pending_publish"
    PUBLISHED = "published"
    ERROR = "error"


class Platform(StrEnum):
    TIKTOK = "tiktok"
    YOUTUBE = "youtube"
    INSTAGRAM = "instagram"


class AccountStatus(StrEnum):
    OK = "ok"
    EXPIRED = "expired"  # нужен повторный вход
    ERROR = "error"


class PublicationStatus(StrEnum):
    SCHEDULED = "scheduled"  # ждёт своего времени
    UPLOADING = "uploading"
    PROCESSING = "processing"  # загружено, платформа обрабатывает
    PUBLISHED = "published"
    FAILED = "failed"
    CANCELLED = "cancelled"


ACTIVE_PUBLICATION = (PublicationStatus.SCHEDULED, PublicationStatus.UPLOADING, PublicationStatus.PROCESSING)

streamer_accounts = Table(
    "streamer_accounts",
    Base.metadata,
    Column("streamer_id", ForeignKey("streamers.id", ondelete="CASCADE"), primary_key=True),
    Column("account_id", ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True),
)


class Streamer(Base):
    __tablename__ = "streamers"

    id: Mapped[int] = mapped_column(primary_key=True)
    login: Mapped[str] = mapped_column(String(25), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(64))
    twitch_user_id: Mapped[str | None] = mapped_column(String(32), default=None)
    avatar_url: Mapped[str | None] = mapped_column(String(512), default=None)

    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    record_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    edit_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    publish_enabled: Mapped[bool] = mapped_column(Boolean, default=False)

    record_mode: Mapped[RecordMode] = mapped_column(_enum(RecordMode), default=RecordMode.PC)
    backup_retention_hours: Mapped[int] = mapped_column(Integer, default=24)
    stop_record_with_edit: Mapped[bool] = mapped_column(Boolean, default=False)

    edit_settings: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    publish_settings: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)

    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    tasks: Mapped[list[Task]] = relationship(back_populates="streamer", cascade="all, delete-orphan")
    recordings: Mapped[list[Recording]] = relationship(back_populates="streamer", cascade="all, delete-orphan")
    clips: Mapped[list[Clip]] = relationship(back_populates="streamer", cascade="all, delete-orphan")
    accounts: Mapped[list[Account]] = relationship(secondary=streamer_accounts, back_populates="streamers")

    @property
    def account_ids(self) -> list[int]:
        return [a.id for a in self.accounts]

    def task(self, kind: TaskKind) -> Task | None:
        return next((t for t in self.tasks if t.kind == kind), None)

    def stage_enabled(self, kind: TaskKind) -> bool:
        return self.enabled and {
            TaskKind.RECORD: self.record_enabled,
            TaskKind.EDIT: self.edit_enabled,
            TaskKind.PUBLISH: self.publish_enabled,
        }[kind]


class Recording(Base):
    """Один кусок записи (10–15 мин). Файл: login_YYYYMMDD_HHMMSS.ts"""

    __tablename__ = "recordings"

    id: Mapped[int] = mapped_column(primary_key=True)
    streamer_id: Mapped[int] = mapped_column(ForeignKey("streamers.id", ondelete="CASCADE"), index=True)
    stream_id: Mapped[str | None] = mapped_column(String(32), index=True)  # Twitch stream id
    segment_index: Mapped[int] = mapped_column(Integer, default=0)
    file_path: Mapped[str] = mapped_column(String(1024))
    chat_path: Mapped[str | None] = mapped_column(String(1024))
    started_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    duration_s: Mapped[float | None] = mapped_column(Float)
    size_bytes: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[RecordingStatus] = mapped_column(_enum(RecordingStatus), default=RecordingStatus.RECORDING)
    delete_after: Mapped[datetime | None] = mapped_column(UTCDateTime)  # для резервной записи
    kind: Mapped[str | None] = mapped_column(String(8), default="live")  # live | vod | import
    stream_title: Mapped[str | None] = mapped_column(String(300))
    game: Mapped[str | None] = mapped_column(String(120))
    analysis: Mapped[dict | None] = mapped_column(JSON)  # ряды сигналов для таймлайна
    analyzed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)

    streamer: Mapped[Streamer] = relationship(back_populates="recordings")


class Clip(Base):
    __tablename__ = "clips"

    id: Mapped[int] = mapped_column(primary_key=True)
    streamer_id: Mapped[int] = mapped_column(ForeignKey("streamers.id", ondelete="CASCADE"), index=True)
    recording_id: Mapped[int | None] = mapped_column(ForeignKey("recordings.id", ondelete="SET NULL"))
    stream_id: Mapped[str | None] = mapped_column(String(32), index=True)
    source_start_s: Mapped[float] = mapped_column(Float)  # от начала стрима
    source_end_s: Mapped[float] = mapped_column(Float)
    score: Mapped[float] = mapped_column(Float, default=0)
    signals: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # разбивка оценки
    title: Mapped[str] = mapped_column(String(200), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    hashtags: Mapped[list[str]] = mapped_column(JSON, default=list)
    transcript: Mapped[str | None] = mapped_column(Text)
    file_path: Mapped[str | None] = mapped_column(String(1024))
    thumbnail_path: Mapped[str | None] = mapped_column(String(1024))
    origin: Mapped[str | None] = mapped_column(String(16), default="auto")  # auto | import
    source_path: Mapped[str | None] = mapped_column(String(1024))  # исходник до монтажа
    render_status: Mapped[str | None] = mapped_column(String(16), default="none")  # none|queued|rendering|done|error
    render_progress: Mapped[float | None] = mapped_column(Float, default=0)
    render_error: Mapped[str | None] = mapped_column(Text)
    render_notes: Mapped[list[str] | None] = mapped_column(JSON, default=list)
    rendered_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    subtitles: Mapped[bool | None] = mapped_column(Boolean)  # «Применить субтитры» для этого ролика
    words: Mapped[list[dict] | None] = mapped_column(JSON)  # кеш распознанной речи [{start,end,text}]
    duration_s: Mapped[float | None] = mapped_column(Float)
    width: Mapped[int | None] = mapped_column(Integer)
    height: Mapped[int | None] = mapped_column(Integer)
    size_bytes: Mapped[int | None] = mapped_column(BigInteger)
    status: Mapped[ClipStatus] = mapped_column(_enum(ClipStatus), default=ClipStatus.CANDIDATE, index=True)
    published_urls: Mapped[dict[str, str]] = mapped_column(JSON, default=dict)  # {"youtube": url, ...}
    scheduled_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    streamer: Mapped[Streamer] = relationship(back_populates="clips")
    publications: Mapped[list[Publication]] = relationship(
        back_populates="clip", cascade="all, delete-orphan", order_by="Publication.id"
    )

    def caption(self, limit: int = 2200) -> str:
        """Подпись для платформы: заголовок + описание + хэштеги."""
        tags = " ".join("#" + h.lstrip("#") for h in (self.hashtags or []) if h.strip())
        parts = [p.strip() for p in (self.title, self.description, tags) if p and p.strip()]
        return "\n\n".join(parts)[:limit]


class Banner(Base):
    """Рекламный баннер, который вставляется в середину роликов."""

    __tablename__ = "banners"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    file_path: Mapped[str] = mapped_column(String(1024))
    thumb_path: Mapped[str | None] = mapped_column(String(1024))
    kind: Mapped[str] = mapped_column(String(8))  # image | gif | video
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    duration_s: Mapped[float | None] = mapped_column(Float)
    has_alpha: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Account(Base):
    """Подключённый аккаунт платформы. Токены — в Credential Manager, не здесь."""

    __tablename__ = "accounts"
    __table_args__ = (UniqueConstraint("platform", "external_id", name="uq_account_platform_ext"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    platform: Mapped[Platform] = mapped_column(_enum(Platform))
    external_id: Mapped[str] = mapped_column(String(128))  # TikTok open_id
    display_name: Mapped[str] = mapped_column(String(128), default="")
    username: Mapped[str | None] = mapped_column(String(128))
    avatar_url: Mapped[str | None] = mapped_column(String(1024))
    status: Mapped[AccountStatus] = mapped_column(_enum(AccountStatus), default=AccountStatus.OK)
    scopes: Mapped[list[str]] = mapped_column(JSON, default=list)
    token_expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    refresh_expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_error: Mapped[str | None] = mapped_column(Text)
    settings: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    creator_info: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    streamers: Mapped[list[Streamer]] = relationship(secondary=streamer_accounts, back_populates="accounts")

    @property
    def secret_key(self) -> str:
        return f"account:{self.platform}:{self.id}"


class Publication(Base):
    """Публикация одного ролика в один аккаунт — элемент очереди."""

    __tablename__ = "publications"

    id: Mapped[int] = mapped_column(primary_key=True)
    clip_id: Mapped[int] = mapped_column(ForeignKey("clips.id", ondelete="CASCADE"), index=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    status: Mapped[PublicationStatus] = mapped_column(
        _enum(PublicationStatus), default=PublicationStatus.SCHEDULED, index=True
    )
    scheduled_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    next_attempt_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    progress: Mapped[float] = mapped_column(Float, default=0)
    privacy_level: Mapped[str | None] = mapped_column(String(32))
    external_id: Mapped[str | None] = mapped_column(String(128))  # TikTok publish_id
    post_id: Mapped[str | None] = mapped_column(String(128))
    url: Mapped[str | None] = mapped_column(String(1024))
    note: Mapped[str | None] = mapped_column(Text)
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    clip: Mapped[Clip] = relationship(back_populates="publications")
    account: Mapped[Account] = relationship()


class Task(Base):
    """Одна долгоживущая задача на (стример, этап). Lock + heartbeat для надёжности."""

    __tablename__ = "tasks"
    __table_args__ = (UniqueConstraint("streamer_id", "kind", name="uq_task_streamer_kind"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    streamer_id: Mapped[int] = mapped_column(ForeignKey("streamers.id", ondelete="CASCADE"), index=True)
    kind: Mapped[TaskKind] = mapped_column(_enum(TaskKind))
    status: Mapped[TaskStatus] = mapped_column(_enum(TaskStatus), default=TaskStatus.IDLE)
    heartbeat_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_run_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    next_run_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    locked_by: Mapped[str | None] = mapped_column(String(64))
    locked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_error: Mapped[str | None] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    progress: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # произвольное состояние этапа

    streamer: Mapped[Streamer] = relationship(back_populates="tasks")


class LogEntry(Base):
    __tablename__ = "log_entries"

    id: Mapped[int] = mapped_column(primary_key=True)
    ts: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    level: Mapped[str] = mapped_column(String(10))
    source: Mapped[str] = mapped_column(String(64))
    streamer_id: Mapped[int | None] = mapped_column(ForeignKey("streamers.id", ondelete="SET NULL"), index=True)
    message: Mapped[str] = mapped_column(Text)
    # Если задано — событие показывается в UI всплывающим уведомлением.
    event: Mapped[str | None] = mapped_column(String(32), index=True)
    ref: Mapped[int | None] = mapped_column(Integer)  # id ролика, к которому относится событие


class Marker(Base):
    """«Клип сейчас!» — отметка момента во время эфира (кнопка, Telegram, !clip в чате)."""

    __tablename__ = "markers"

    id: Mapped[int] = mapped_column(primary_key=True)
    streamer_id: Mapped[int] = mapped_column(ForeignKey("streamers.id", ondelete="CASCADE"), index=True)
    ts: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    source: Mapped[str] = mapped_column(String(16), default="button")  # button | telegram | chat
    note: Mapped[str] = mapped_column(String(200), default="")
    clip_id: Mapped[int | None] = mapped_column(ForeignKey("clips.id", ondelete="SET NULL"))


class Setting(Base):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[Any] = mapped_column(JSON)

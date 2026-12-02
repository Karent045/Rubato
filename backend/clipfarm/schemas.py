from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .models import (
    AccountStatus,
    ClipStatus,
    Platform,
    PublicationStatus,
    RecordMode,
    TaskKind,
    TaskStatus,
)

TWITCH_LOGIN_RE = re.compile(r"^[a-z0-9_]{3,25}$")
_TWITCH_URL_RE = re.compile(r"^(?:https?://)?(?:www\.|m\.)?twitch\.tv/([A-Za-z0-9_]+)/?.*$")


# ---------- Настройки монтажа / публикации стримера ----------

class WebcamRect(BaseModel):
    """Прямоугольник вебки в долях кадра (0..1)."""

    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)


class EditSettings(BaseModel):
    template: Literal["webcam_top", "blur_center", "crop"] = "webcam_top"
    text_template: str = Field(default="default", max_length=64)
    webcam_mode: Literal["auto", "manual"] = "auto"
    webcam_rect: WebcamRect | None = None  # задан вручную
    webcam_auto: WebcamRect | None = None  # найден автоматически
    cam_height_pct: int = Field(default=33, ge=20, le=50)
    style_id: str = Field(default="hype_yellow", max_length=64)
    title_mode: Literal["always", "hook", "off"] = "always"
    auto_render: bool = True
    quality: Literal["fast", "best"] = "fast"
    banner_enabled: bool = False
    banner_id: int | None = None
    banner_start: Literal["middle", "after_hook", "custom"] = "middle"
    banner_at_s: float = Field(default=10, ge=0, le=600)
    banner_duration_s: float = Field(default=6, ge=1, le=30)
    banner_width_pct: int = Field(default=92, ge=30, le=100)
    banner_y_pct: int | None = Field(default=None, ge=5, le=95)
    banner_anim: Literal["slide", "pop", "fade", "none"] = "slide"
    banner_radius: int = Field(default=28, ge=0, le=120)
    min_score: int = Field(default=45, ge=0, le=100)
    # Сколько роликов брать за час эфира (лучшие по оценке); раньше был только лимит на весь стрим
    clips_per_hour: int = Field(default=8, ge=1, le=60)
    # В тихой части без явных пиков всё равно брать лучший момент
    guarantee_clip: bool = True
    # !clip / !клип в чате: сколько зрителей за 30 с должны написать команду, чтобы появился ролик (0 — выкл.)
    chat_clip_min: int = Field(default=2, ge=0, le=50)
    max_clips_per_stream: int = Field(default=200, ge=1, le=500)
    clip_min_s: int = Field(default=15, ge=5, le=180)
    clip_max_s: int = Field(default=60, ge=10, le=180)
    language: str = Field(default="ru", min_length=2, max_length=8)
    subtitles: bool = True

    @model_validator(mode="before")
    @classmethod
    def _migrate(cls, v):
        # v0.6 и раньше: лимит 8 роликов на весь стрим молча останавливал нарезку длинных эфиров
        if isinstance(v, dict) and "clips_per_hour" not in v and v.get("max_clips_per_stream") in (8, None):
            v = {**v, "max_clips_per_stream": 200}
            if v.get("min_score") == 60:
                v["min_score"] = 45
        return v

    @model_validator(mode="after")
    def _check_range(self) -> EditSettings:
        if self.clip_min_s >= self.clip_max_s:
            raise ValueError("clip_min_s должен быть меньше clip_max_s")
        return self


class PublishSettings(BaseModel):
    approval: Literal["manual", "auto"] = "manual"
    per_day: int = Field(default=3, ge=1, le=50)
    min_interval_min: int = Field(default=120, ge=10, le=1440)
    jitter_min: int = Field(default=20, ge=0, le=240)
    quiet_from: int = Field(default=1, ge=0, le=23)  # час, локальное время
    quiet_to: int = Field(default=9, ge=0, le=23)


# ---------- Стример ----------

def normalize_login(v: str) -> str:
    v = v.strip()
    m = _TWITCH_URL_RE.match(v)
    if m:
        v = m.group(1)
    v = v.lstrip("@").lower()
    if not TWITCH_LOGIN_RE.match(v):
        raise ValueError("Логин Twitch: 3–25 символов, латиница, цифры и _")
    return v


class StreamerCreate(BaseModel):
    login: str
    display_name: str | None = Field(default=None, max_length=64)
    record_mode: RecordMode = RecordMode.PC
    backup_retention_hours: int = Field(default=24, ge=1, le=720)
    stop_record_with_edit: bool = False

    @field_validator("login")
    @classmethod
    def _norm_login(cls, v: str) -> str:
        return normalize_login(v)


class StreamerUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=64)
    enabled: bool | None = None
    record_enabled: bool | None = None
    edit_enabled: bool | None = None
    publish_enabled: bool | None = None
    record_mode: RecordMode | None = None
    backup_retention_hours: int | None = Field(default=None, ge=1, le=720)
    stop_record_with_edit: bool | None = None
    # Частичные обновления: сливаются с текущими значениями и валидируются целиком.
    edit_settings: dict[str, Any] | None = None
    publish_settings: dict[str, Any] | None = None


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    kind: TaskKind
    status: TaskStatus
    heartbeat_at: datetime | None
    last_run_at: datetime | None
    next_run_at: datetime | None
    locked_by: str | None
    locked_at: datetime | None
    last_error: str | None
    attempts: int
    progress: dict[str, Any]


class StreamerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    login: str
    display_name: str
    twitch_user_id: str | None
    avatar_url: str | None
    enabled: bool
    record_enabled: bool
    edit_enabled: bool
    publish_enabled: bool
    record_mode: RecordMode
    backup_retention_hours: int
    stop_record_with_edit: bool
    edit_settings: EditSettings
    publish_settings: PublishSettings
    created_at: datetime
    tasks: list[TaskOut]
    account_ids: list[int] = Field(default_factory=list)


StageState = Literal["off", "on", "running", "error"]


class StageStatus(BaseModel):
    kind: TaskKind
    state: StageState
    detail: str | None = None
    task: TaskOut | None = None


class StreamerStats(BaseModel):
    recordings: int = 0
    last_recording_at: datetime | None = None
    clips_total: int = 0
    clips_pending: int = 0  # ждут публикации
    clips_published: int = 0
    last_clip_at: datetime | None = None
    # очередь: сколько частей записи ждут поиска моментов и сколько роликов ждут монтажа
    parts_waiting: int = 0
    oldest_wait_min: int | None = None
    render_waiting: int = 0
    last_analysis_at: datetime | None = None
    last_analysis_error: str | None = None


class StreamerOverview(BaseModel):
    streamer: StreamerOut
    stages: list[StageStatus]
    problems: list[str]
    stats: StreamerStats


class PublicationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    clip_id: int
    account_id: int
    status: PublicationStatus
    scheduled_at: datetime
    next_attempt_at: datetime | None
    started_at: datetime | None
    finished_at: datetime | None
    attempts: int
    progress: float
    privacy_level: str | None
    post_id: str | None
    url: str | None
    note: str | None
    error: str | None
    updated_at: datetime | None = None


class ClipOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    streamer_id: int
    source_start_s: float
    source_end_s: float
    score: float
    signals: dict[str, Any]
    title: str
    description: str
    hashtags: list[str]
    status: ClipStatus
    origin: str | None
    subtitles: bool | None = None
    has_words: bool = False
    duration_s: float | None
    width: int | None
    height: int | None
    size_bytes: int | None
    has_video: bool = False
    has_thumbnail: bool = False
    has_source: bool = False
    render_status: str | None = "none"
    render_progress: float | None = 0
    render_error: str | None = None
    render_notes: list[str] | None = None
    rendered_at: datetime | None = None
    published_urls: dict[str, str]
    scheduled_at: datetime | None
    error: str | None
    created_at: datetime
    publications: list[PublicationOut] = Field(default_factory=list)


class ClipUpdate(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    hashtags: list[str] | None = Field(default=None, max_length=30)

    @field_validator("hashtags")
    @classmethod
    def _tags(cls, v: list[str] | None) -> list[str] | None:
        if v is None:
            return v
        out: list[str] = []
        for t in v:
            t = t.strip().lstrip("#").replace(" ", "")
            if t and t.lower() not in {x.lower() for x in out}:
                out.append(t[:50])
        return out


class PublishRequest(BaseModel):
    account_ids: list[int] | None = None  # None = все аккаунты стримера
    when: Literal["now", "queue", "at"] = "queue"
    at: datetime | None = None

    @model_validator(mode="after")
    def _at(self) -> PublishRequest:
        if self.when == "at" and self.at is None:
            raise ValueError("Укажите время публикации")
        return self


class TikTokAccountSettings(BaseModel):
    post_mode: Literal["direct", "inbox"] = "direct"  # inbox = в черновики TikTok
    privacy_level: Literal["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"] = "SELF_ONLY"
    disable_comment: bool = False
    disable_duet: bool = False
    disable_stitch: bool = False
    is_aigc: bool = False
    cover_timestamp_ms: int = Field(default=1000, ge=0, le=600_000)


class AccountOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    platform: Platform
    external_id: str
    display_name: str
    username: str | None
    avatar_url: str | None
    status: AccountStatus
    scopes: list[str]
    token_expires_at: datetime | None
    refresh_expires_at: datetime | None
    last_error: str | None
    settings: TikTokAccountSettings
    creator_info: dict[str, Any]
    created_at: datetime
    published_24h: int = 0
    queued: int = 0


class AccountUpdate(BaseModel):
    settings: dict[str, Any]


class StreamerAccountsIn(BaseModel):
    account_ids: list[int]


class OAuthStartOut(BaseModel):
    flow_id: str
    auth_url: str
    redirect_uri: str


class OAuthFlowOut(BaseModel):
    status: Literal["pending", "done", "error"]
    account_id: int | None = None
    error: str | None = None


class PlatformSetupOut(BaseModel):
    platform: Platform
    configured: bool
    redirect_uri: str
    redirect_uri_pattern: str
    scopes: list[str]


class QueueItemOut(PublicationOut):
    clip_title: str
    streamer_id: int
    streamer_name: str
    account_name: str
    platform: Platform
    has_thumbnail: bool


class DashboardOut(BaseModel):
    streamers: int
    clips_ready: int
    queued: int
    publishing: int
    published_24h: int
    failed_24h: int
    next_publication_at: datetime | None
    accounts_need_attention: int


# ---------- Глобальные настройки ----------

class AppSettings(BaseModel):
    recordings_dir: str | None = None  # None = папка по умолчанию в данных приложения
    clips_dir: str | None = None
    disk_limit_gb: int = Field(default=200, ge=5, le=100_000)
    # Качество записи стримов. auto: 720p на слабом сервере, иначе лучшее
    record_quality: Literal["auto", "best", "1080p", "720p", "480p"] = "auto"
    # Через сколько часов после нарезки удалять запись (ролики остаются). 0 — хранить до лимита диска.
    recordings_keep_h: int = Field(default=0, ge=0, le=720)
    autostart: bool = False
    minimize_to_tray: bool = True
    llm_provider: Literal["openai", "anthropic", "openai_compatible"] = "openai"
    llm_model: str = Field(default="", max_length=128)
    llm_base_url: str | None = Field(default=None, max_length=512)
    whisper_model: Literal["tiny", "base", "small", "medium", "large-v3"] = "small"
    whisper_device: Literal["auto", "cuda", "cpu"] = "auto"
    # Субтитры: manual — только по кнопке «Применить субтитры»; auto — во всех роликах
    subtitles_mode: Literal["manual", "auto"] = "manual"
    # Распознавание: cloud — Whisper Large v3 через Groq (ключ groq_api_key), local — faster-whisper на этом ПК
    stt_engine: Literal["auto", "cloud", "local"] = "auto"
    stt_cloud_model: Literal["whisper-large-v3", "whisper-large-v3-turbo"] = "whisper-large-v3"
    # Умные заголовки: LLM слышит, что сказал стример (речь распознаётся в облаке, субтитры при этом не включаются)
    titles_use_speech: bool = True
    # Искать моменты по речи: вся запись расшифровывается (Groq Whisper Turbo), ИИ выбирает смешное
    speech_scan: bool = True
    rubato_url: str = Field(default="https://my-tg-bot-hblz.onrender.com", max_length=300,
                            pattern=r"^https?://[^\s/]+(:\d+)?/?$")
    telegram_enabled: bool = False
    telegram_chat_id: str | None = Field(default=None, max_length=64)


class AppSettingsOut(AppSettings):
    effective_recordings_dir: str
    effective_clips_dir: str
    data_dir: str


class SecretsStatus(BaseModel):
    secrets: dict[str, bool]
    labels: dict[str, str]


class SecretIn(BaseModel):
    value: str = Field(min_length=1)


class LogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    ts: datetime
    level: str
    source: str
    streamer_id: int | None
    message: str
    event: str | None = None
    ref: int | None = None


class ProcessOut(BaseModel):
    pid: int
    name: str
    kind: str  # streamlink | ffmpeg | whisper | other
    cmdline: str
    cpu_percent: float
    memory_mb: float
    started_at: datetime


class SystemStats(BaseModel):
    cpu_percent: float
    memory_percent: float
    disk_total_gb: float
    disk_used_gb: float
    disk_free_gb: float
    data_dir_size_gb: float | None
    gpu: list[dict[str, Any]]
    processes: list[ProcessOut]


class BannerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    kind: str
    width: int
    height: int
    duration_s: float | None
    has_alpha: bool
    created_at: datetime


class FontOut(BaseModel):
    id: str
    family: str
    label: str
    builtin: bool


class PreviewRequest(BaseModel):
    streamer_id: int
    clip_id: int | None = None
    at_s: float = Field(default=2, ge=0, le=3600)
    edit: dict[str, Any] | None = None  # несохранённые изменения настроек
    style: dict[str, Any] | None = None  # несохранённый стиль из редактора

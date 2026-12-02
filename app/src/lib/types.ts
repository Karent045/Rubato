// Зеркало pydantic-схем бэкенда (clipfarm/schemas.py).

export type TaskKind = "record" | "edit" | "publish";
export type TaskStatus = "idle" | "queued" | "running" | "error";
export type StageState = "off" | "on" | "running" | "error";
export type RecordMode = "pc" | "backup";
export type ClipStatus = "candidate" | "rendered" | "pending_publish" | "published" | "error";

export interface Task {
  id: number;
  kind: TaskKind;
  status: TaskStatus;
  heartbeat_at: string | null;
  last_run_at: string | null;
  next_run_at: string | null;
  locked_by: string | null;
  locked_at: string | null;
  last_error: string | null;
  attempts: number;
  progress: Record<string, unknown>;
}

export interface WebcamRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EditSettings {
  template: "webcam_top" | "blur_center" | "crop";
  text_template: string;
  webcam_mode: "auto" | "manual";
  webcam_rect: WebcamRect | null;
  webcam_auto: WebcamRect | null;
  cam_height_pct: number;
  style_id: string;
  title_mode: "always" | "hook" | "off";
  auto_render: boolean;
  quality: "fast" | "best";
  banner_enabled: boolean;
  banner_id: number | null;
  banner_start: "middle" | "after_hook" | "custom";
  banner_at_s: number;
  banner_duration_s: number;
  banner_width_pct: number;
  banner_y_pct: number | null;
  banner_anim: "slide" | "pop" | "fade" | "none";
  banner_radius: number;
  min_score: number;
  chat_clip_min: number;
  clips_per_hour: number;
  guarantee_clip: boolean;
  max_clips_per_stream: number;
  clip_min_s: number;
  clip_max_s: number;
  language: string;
  subtitles: boolean;
}

export type Platform = "youtube" | "tiktok" | "instagram";

export interface PublishSettings {
  approval: "manual" | "auto";
  per_day: number;
  min_interval_min: number;
  jitter_min: number;
  quiet_from: number;
  quiet_to: number;
}

export interface Streamer {
  id: number;
  login: string;
  display_name: string;
  twitch_user_id: string | null;
  avatar_url: string | null;
  enabled: boolean;
  record_enabled: boolean;
  edit_enabled: boolean;
  publish_enabled: boolean;
  record_mode: RecordMode;
  backup_retention_hours: number;
  stop_record_with_edit: boolean;
  edit_settings: EditSettings;
  publish_settings: PublishSettings;
  created_at: string;
  tasks: Task[];
  account_ids: number[];
}

export interface StageStatus {
  kind: TaskKind;
  state: StageState;
  detail: string | null;
  task: Task | null;
}

export interface StreamerStats {
  recordings: number;
  last_recording_at: string | null;
  clips_total: number;
  clips_pending: number;
  clips_published: number;
  last_clip_at: string | null;
  parts_waiting: number;
  oldest_wait_min: number | null;
  render_waiting: number;
  last_analysis_at: string | null;
  last_analysis_error: string | null;
}

export interface StreamerOverview {
  streamer: Streamer;
  stages: StageStatus[];
  problems: string[];
  stats: StreamerStats;
}

export interface StreamerCreate {
  login: string;
  display_name?: string | null;
  record_mode: RecordMode;
  backup_retention_hours: number;
  stop_record_with_edit: boolean;
}

export type StreamerUpdate = Partial<
  Pick<
    Streamer,
    | "display_name"
    | "enabled"
    | "record_enabled"
    | "edit_enabled"
    | "publish_enabled"
    | "record_mode"
    | "backup_retention_hours"
    | "stop_record_with_edit"
  >
> & {
  edit_settings?: Partial<EditSettings>;
  publish_settings?: Partial<PublishSettings>;
};

export type PublicationStatus = "scheduled" | "uploading" | "processing" | "published" | "failed" | "cancelled";

export interface Publication {
  id: number;
  clip_id: number;
  account_id: number;
  status: PublicationStatus;
  scheduled_at: string;
  next_attempt_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  attempts: number;
  progress: number;
  privacy_level: string | null;
  post_id: string | null;
  url: string | null;
  note: string | null;
  error: string | null;
  updated_at: string | null;
}

export interface QueueItem extends Publication {
  clip_title: string;
  streamer_id: number;
  streamer_name: string;
  account_name: string;
  platform: Platform;
  has_thumbnail: boolean;
}

export interface Clip {
  id: number;
  streamer_id: number;
  source_start_s: number;
  source_end_s: number;
  score: number;
  signals: Record<string, unknown>;
  title: string;
  description: string;
  hashtags: string[];
  status: ClipStatus;
  origin: string | null;
  subtitles: boolean | null;
  has_words: boolean;
  duration_s: number | null;
  width: number | null;
  height: number | null;
  size_bytes: number | null;
  has_video: boolean;
  has_thumbnail: boolean;
  has_source: boolean;
  render_status: "none" | "queued" | "rendering" | "done" | "error" | null;
  render_progress: number | null;
  render_error: string | null;
  render_notes: string[] | null;
  rendered_at: string | null;
  published_urls: Record<string, string>;
  scheduled_at: string | null;
  error: string | null;
  created_at: string;
  publications: Publication[];
}

export type PrivacyLevel = "PUBLIC_TO_EVERYONE" | "MUTUAL_FOLLOW_FRIENDS" | "FOLLOWER_OF_CREATOR" | "SELF_ONLY";

export interface TikTokSettings {
  post_mode: "direct" | "inbox";
  privacy_level: PrivacyLevel;
  disable_comment: boolean;
  disable_duet: boolean;
  disable_stitch: boolean;
  is_aigc: boolean;
  cover_timestamp_ms: number;
}

export interface Account {
  id: number;
  platform: Platform;
  external_id: string;
  display_name: string;
  username: string | null;
  avatar_url: string | null;
  status: "ok" | "expired" | "error";
  scopes: string[];
  token_expires_at: string | null;
  refresh_expires_at: string | null;
  last_error: string | null;
  settings: TikTokSettings;
  creator_info: {
    privacy_level_options?: PrivacyLevel[];
    max_video_post_duration_sec?: number;
    creator_nickname?: string;
    comment_disabled?: boolean;
    duet_disabled?: boolean;
    stitch_disabled?: boolean;
  };
  created_at: string;
  published_24h: number;
  queued: number;
}

export interface PlatformSetup {
  platform: Platform;
  configured: boolean;
  redirect_uri: string;
  redirect_uri_pattern: string;
  scopes: string[];
}

export interface Dashboard {
  streamers: number;
  clips_ready: number;
  queued: number;
  publishing: number;
  published_24h: number;
  failed_24h: number;
  next_publication_at: string | null;
  accounts_need_attention: number;
}

export interface PublishRequest {
  account_ids?: number[] | null;
  when: "now" | "queue" | "at";
  at?: string | null;
}

export interface AppSettings {
  recordings_dir: string | null;
  clips_dir: string | null;
  disk_limit_gb: number;
  recordings_keep_h: number;
  record_quality: "auto" | "best" | "1080p" | "720p" | "480p";
  autostart: boolean;
  minimize_to_tray: boolean;
  llm_provider: "openai" | "anthropic" | "openai_compatible";
  llm_model: string;
  llm_base_url: string | null;
  whisper_model: "tiny" | "base" | "small" | "medium" | "large-v3";
  whisper_device: "auto" | "cuda" | "cpu";
  subtitles_mode: "manual" | "auto";
  stt_engine: "auto" | "cloud" | "local";
  stt_cloud_model: "whisper-large-v3" | "whisper-large-v3-turbo";
  titles_use_speech: boolean;
  speech_scan: boolean;
  telegram_enabled: boolean;
  telegram_chat_id: string | null;
  rubato_url: string;
}

export interface AppSettingsOut extends AppSettings {
  effective_recordings_dir: string;
  effective_clips_dir: string;
  data_dir: string;
}

export interface SecretsStatus {
  secrets: Record<string, boolean>;
  labels: Record<string, string>;
}

export interface LogEntry {
  id: number;
  ts: string;
  level: string;
  source: string;
  streamer_id: number | null;
  message: string;
  event: string | null;
}

export interface ProcessInfo {
  pid: number;
  name: string;
  kind: string;
  cmdline: string;
  cpu_percent: number;
  memory_mb: number;
  started_at: string;
}

export interface SystemStats {
  cpu_percent: number;
  memory_percent: number;
  disk_total_gb: number;
  disk_used_gb: number;
  disk_free_gb: number;
  data_dir_size_gb: number | null;
  gpu: { name: string; util: number; mem_used_mb: number; mem_total_mb: number }[];
  processes: ProcessInfo[];
}

export interface Marker {
  id: number;
  streamer_id: number;
  ts: string;
  source: "button" | "telegram" | "chat";
  note: string;
  clip_id: number | null;
}

export interface TelegramStatus {
  token: boolean;
  linked: boolean;
  enabled: boolean;
  bot: string | null;
  error: string | null;
}

export interface FarmStats {
  days: string[];
  clips: number[];
  published: number[];
  markers: number[];
  totals: { clips: number; published: number; markers: number; hours_recorded: number };
  origins: Record<string, number>;
  categories: Record<string, number>;
  streamers: { id: number; name: string; clips: number }[];
  top: {
    id: number;
    title: string;
    score: number;
    streamer_id: number;
    streamer: string;
    duration_s: number | null;
    status: string;
    has_thumb: boolean;
    origin: string;
  }[];
  feed: { id: number; ts: string; event: string; message: string; streamer_id: number | null; ref: number | null }[];
}

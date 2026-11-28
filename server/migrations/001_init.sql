-- Rubato: initial schema
-- Large binary files never live in PostgreSQL: only object-storage keys are stored here.

CREATE TABLE IF NOT EXISTS users (
  id              BIGSERIAL PRIMARY KEY,
  tg_id           BIGINT UNIQUE NOT NULL,
  username        TEXT,
  first_name      TEXT NOT NULL DEFAULT '',
  last_name       TEXT,
  photo_url       TEXT,
  avatar_key      TEXT,
  bio             TEXT,
  language_code   TEXT,
  is_banned       BOOLEAN NOT NULL DEFAULT FALSE,
  ban_reason      TEXT,
  -- privacy: profile_public, show_activity, show_history, show_favorites
  privacy         JSONB NOT NULL DEFAULT '{"profile_public":true,"show_activity":true,"show_history":false,"show_favorites":true}',
  -- player prefs synced across devices: crossfade_sec, volume, radio
  prefs           JSONB NOT NULL DEFAULT '{"crossfade_sec":0,"radio":true}',
  now_playing_track_id TEXT,
  now_playing_at  TIMESTAMPTZ,
  storage_bytes   BIGINT NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tracks (
  id              TEXT PRIMARY KEY,
  owner_id        BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  artist          TEXT NOT NULL DEFAULT 'Неизвестный исполнитель',
  album           TEXT,
  genre           TEXT,
  mood            TEXT,
  cover_key       TEXT,
  audio_key       TEXT,
  original_name   TEXT,
  duration_ms     INTEGER NOT NULL DEFAULT 0,
  format          TEXT,             -- stored playback format: mp3 / m4a
  source_format   TEXT,             -- detected input container/codec
  mime            TEXT,
  size_bytes      BIGINT NOT NULL DEFAULT 0,
  bitrate         INTEGER,
  peaks           JSONB,            -- ~120 normalized waveform peaks
  kind            TEXT NOT NULL DEFAULT 'audio' CHECK (kind IN ('audio','embed')),
  source          TEXT NOT NULL CHECK (source IN ('upload','video_upload','telegram_audio','telegram_video','tiktok_embed')),
  source_url      TEXT,
  embed           JSONB,            -- oEmbed info for kind='embed'
  visibility      TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','unlisted','public')),
  allow_save      BOOLEAN NOT NULL DEFAULT TRUE,   -- others may add to library / playlists
  rights_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  rights_note     TEXT,
  lyrics          TEXT,
  lyrics_synced   JSONB,            -- [{t: ms, text}] parsed from LRC
  status          TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','ready','failed','removed')),
  error           TEXT,
  play_count      INTEGER NOT NULL DEFAULT 0,
  tg_file_id      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  search_vector   TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(artist,'') || ' ' || coalesce(album,'') || ' ' || coalesce(genre,''))
  ) STORED
);
CREATE INDEX IF NOT EXISTS tracks_owner_idx ON tracks(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tracks_public_idx ON tracks(visibility, status, created_at DESC);
CREATE INDEX IF NOT EXISTS tracks_search_idx ON tracks USING GIN(search_vector);
CREATE INDEX IF NOT EXISTS tracks_mood_idx ON tracks(mood);

-- User's library: own uploads are added automatically, others' public tracks by reference
CREATE TABLE IF NOT EXISTS library_items (
  user_id   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id  TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  added_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, track_id)
);
CREATE INDEX IF NOT EXISTS library_user_idx ON library_items(user_id, added_at DESC);

CREATE TABLE IF NOT EXISTS favorites (
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id   TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, track_id)
);

CREATE TABLE IF NOT EXISTS playlists (
  id          TEXT PRIMARY KEY,
  owner_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  description TEXT,
  cover_key   TEXT,          -- uploaded cover
  collage_key TEXT,          -- auto-generated collage
  collage_sig TEXT,          -- which covers the collage was built from
  visibility  TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','unlisted','public')),
  kind        TEXT NOT NULL DEFAULT 'playlist' CHECK (kind IN ('playlist','collection')),
  mood        TEXT,
  play_count  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS playlists_owner_idx ON playlists(owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS playlist_tracks (
  id          BIGSERIAL PRIMARY KEY,
  playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id    TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS playlist_tracks_idx ON playlist_tracks(playlist_id, position);

CREATE TABLE IF NOT EXISTS plays (
  id           BIGSERIAL PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id     TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  context_type TEXT,
  context_id   TEXT,
  listened_ms  INTEGER NOT NULL DEFAULT 0,
  position_ms  INTEGER NOT NULL DEFAULT 0,
  completed    BOOLEAN NOT NULL DEFAULT FALSE,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plays_user_idx ON plays(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS plays_track_idx ON plays(track_id);

CREATE TABLE IF NOT EXISTS search_history (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query      TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, query)
);

-- Postgres-backed job queue (FOR UPDATE SKIP LOCKED): no extra infrastructure needed
CREATE TABLE IF NOT EXISTS jobs (
  id          BIGSERIAL PRIMARY KEY,
  type        TEXT NOT NULL,
  payload     JSONB NOT NULL DEFAULT '{}',
  status      TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error  TEXT,
  user_id     BIGINT REFERENCES users(id) ON DELETE SET NULL,
  track_id    TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_pick_idx ON jobs(status, run_at);

CREATE TABLE IF NOT EXISTS reports (
  id          BIGSERIAL PRIMARY KEY,
  reporter_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('track','playlist','user')),
  target_id   TEXT NOT NULL,
  reason      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','rejected')),
  resolution  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS login_tokens (
  token      TEXT PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS rooms (
  id          TEXT PRIMARY KEY,
  host_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id    TEXT REFERENCES tracks(id) ON DELETE SET NULL,
  position_ms INTEGER NOT NULL DEFAULT 0,
  is_playing  BOOLEAN NOT NULL DEFAULT FALSE,
  state_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at   TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS room_members (
  room_id   TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);
INSERT INTO settings(key, value) VALUES
  ('uploads_enabled', 'true'),
  ('max_upload_mb', '100'),
  ('user_quota_mb', '2048'),
  ('public_uploads_enabled', 'true'),
  ('maintenance_message', '""')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS admin_audit (
  id         BIGSERIAL PRIMARY KEY,
  admin      TEXT NOT NULL,
  action     TEXT NOT NULL,
  target     TEXT,
  details    JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS error_log (
  id         BIGSERIAL PRIMARY KEY,
  scope      TEXT NOT NULL,
  message    TEXT NOT NULL,
  details    JSONB,
  user_id    BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

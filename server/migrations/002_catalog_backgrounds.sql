-- Ready-made catalog (licensed music) + custom animated backgrounds

ALTER TABLE tracks DROP CONSTRAINT IF EXISTS tracks_source_check;
ALTER TABLE tracks ADD CONSTRAINT tracks_source_check
  CHECK (source IN ('upload','video_upload','telegram_audio','telegram_video','tiktok_embed','catalog'));
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS license_name TEXT;
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS license_url TEXT;
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS attribution TEXT;      -- e.g. "Artist — Title, via Jamendo"
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS external_provider TEXT; -- jamendo / folder
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS external_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS tracks_external_uidx ON tracks(external_provider, external_id) WHERE external_id IS NOT NULL AND status <> 'removed';
CREATE INDEX IF NOT EXISTS tracks_catalog_idx ON tracks(source, genre) WHERE source = 'catalog';

-- System account that owns catalog tracks (never logs in)
INSERT INTO users(tg_id, first_name, username, privacy)
VALUES (0, 'Каталог Rubato', NULL, '{"profile_public":true,"show_activity":false,"show_history":false,"show_favorites":false}')
ON CONFLICT (tg_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS backgrounds (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('video','image')),
  file_key   TEXT NOT NULL,
  poster_key TEXT,
  size_bytes BIGINT NOT NULL DEFAULT 0,
  sort       INTEGER NOT NULL DEFAULT 0,
  enabled    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Lyrics found in LRCLIB (lrclib.net, community lyrics DB) for tracks whose owner didn't add a text.
-- Cached per track; `hidden` lets the admin take a text down (e.g. on a rights holder's request).
CREATE TABLE IF NOT EXISTS lyrics_cache (
  track_id    TEXT PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  status      TEXT NOT NULL,            -- found | none | instrumental
  plain       TEXT,
  synced      JSONB,
  source_id   BIGINT,
  hidden      BOOLEAN NOT NULL DEFAULT FALSE,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO settings(key, value) VALUES ('lyrics_external', 'true') ON CONFLICT (key) DO NOTHING;

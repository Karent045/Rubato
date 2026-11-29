-- Imports of track lists (Spotify link / pasted list / exported file). Kept in the DB so progress, the found/missing
-- lists and the playlist survive restarts, and a repeated import of the same source updates instead of duplicating.
CREATE TABLE IF NOT EXISTS music_imports (
  id          TEXT PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source      TEXT NOT NULL,                 -- spotify:playlist:<id> | spotify:album:<id> | spotify:track:<id> | list:<hash>
  kind        TEXT NOT NULL,                 -- track | album | playlist | list
  name        TEXT NOT NULL DEFAULT '',
  owner       TEXT,
  image       TEXT,
  status      TEXT NOT NULL DEFAULT 'reading',   -- reading | matching | done | error
  error       TEXT,
  error_code  TEXT,
  to_library  BOOLEAN NOT NULL DEFAULT TRUE,
  items       JSONB NOT NULL DEFAULT '[]',   -- [{title, artists[], album, duration_ms, state, track_id, via, match, score}]
  playlist_id TEXT REFERENCES playlists(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS music_imports_user_idx ON music_imports(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS music_imports_source_idx ON music_imports(user_id, source);

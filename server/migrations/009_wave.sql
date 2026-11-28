-- "Моя волна": what the listener liked / disliked / skipped, to steer the personal stream
CREATE TABLE IF NOT EXISTS track_feedback (
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id   TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  value      SMALLINT NOT NULL,          -- 2 like, -1 skip, -3 dislike
  artist     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, track_id)
);
CREATE INDEX IF NOT EXISTS track_feedback_user_idx ON track_feedback(user_id, created_at DESC);

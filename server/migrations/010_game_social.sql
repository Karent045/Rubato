-- «Угадай мелодию»: one row per game; rounds are fixed at start so a friend can replay the same set (challenge)
CREATE TABLE IF NOT EXISTS game_sessions (
  id           TEXT PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode         TEXT NOT NULL,
  challenge_of TEXT,
  rounds       JSONB NOT NULL,          -- [{track_id, options:[track_id x4], correct, start_ms}]
  answers      JSONB NOT NULL DEFAULT '[]',
  score        INTEGER NOT NULL DEFAULT 0,
  correct      INTEGER NOT NULL DEFAULT 0,
  best_combo   INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS game_sessions_board_idx ON game_sessions(finished_at DESC, score DESC) WHERE finished_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS game_sessions_user_idx ON game_sessions(user_id, created_at DESC);

-- Achievements: unlocked badges (computed from activity, remembered so "new" can be announced once)
CREATE TABLE IF NOT EXISTS user_achievements (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code        TEXT NOT NULL,
  unlocked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  seen        BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (user_id, code)
);

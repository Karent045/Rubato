-- "Sign in with Telegram" for the desktop app / browsers: the app shows a request, the user confirms it in the bot, the app polls.
CREATE TABLE IF NOT EXISTS login_requests (
  code       TEXT PRIMARY KEY,
  user_id    BIGINT REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS login_requests_exp_idx ON login_requests(expires_at);

-- Background videos encoded with the light phone-friendly preset get enc_v = 2; older ones are re-encoded in the background.
ALTER TABLE backgrounds ADD COLUMN IF NOT EXISTS enc_v INT NOT NULL DEFAULT 1;

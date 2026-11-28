-- Personal backgrounds: uploaded by a user, visible only to that user (owner_id NULL = global, added by admins)
ALTER TABLE backgrounds ADD COLUMN IF NOT EXISTS owner_id BIGINT REFERENCES users(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS backgrounds_owner_idx ON backgrounds(owner_id) WHERE owner_id IS NOT NULL;

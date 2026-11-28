-- Links people share (SoundCloud / TikTok) are public by default and appear in the shared catalog.
-- Users can opt out in settings (privacy.links_public = false).
UPDATE users SET privacy = privacy || '{"links_public": true}'::jsonb WHERE NOT (privacy ? 'links_public');
ALTER TABLE users ALTER COLUMN privacy SET DEFAULT '{"profile_public":true,"show_activity":true,"show_history":false,"show_favorites":true,"links_public":true}';
UPDATE tracks SET visibility = 'public' WHERE source IN ('soundcloud_embed','tiktok_embed') AND visibility = 'private' AND status = 'ready';
CREATE INDEX IF NOT EXISTS tracks_link_catalog_idx ON tracks(source, visibility, status, created_at DESC) WHERE source IN ('catalog','soundcloud_embed','tiktok_embed');

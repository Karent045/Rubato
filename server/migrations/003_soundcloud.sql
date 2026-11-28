-- SoundCloud tracks saved by link and played through the official embedded SoundCloud player
ALTER TABLE tracks DROP CONSTRAINT IF EXISTS tracks_source_check;
ALTER TABLE tracks ADD CONSTRAINT tracks_source_check
  CHECK (source IN ('upload','video_upload','telegram_audio','telegram_video','tiktok_embed','catalog','soundcloud_embed'));

-- Mandatory channel subscription before using the app/bot (empty string = off). Editable in the admin panel.
INSERT INTO settings(key, value) VALUES ('required_channel', '"@RubatoSy"') ON CONFLICT (key) DO NOTHING;

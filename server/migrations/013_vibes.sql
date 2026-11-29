-- Mood playlists → «вайбы»: old mood ids are renamed to the vibes they became.
UPDATE tracks SET mood = CASE mood WHEN 'sad' THEN 'depression' WHEN 'workout' THEN 'gym' WHEN 'night' THEN 'drift' WHEN 'romance' THEN 'love'
  WHEN 'energy' THEN 'party' WHEN 'focus' THEN 'study' WHEN 'calm' THEN 'sleep' ELSE mood END
WHERE mood IN ('sad','workout','night','romance','energy','focus','calm');
UPDATE playlists SET mood = CASE mood WHEN 'sad' THEN 'depression' WHEN 'workout' THEN 'gym' WHEN 'night' THEN 'drift' WHEN 'romance' THEN 'love'
  WHEN 'energy' THEN 'party' WHEN 'focus' THEN 'study' WHEN 'calm' THEN 'sleep' ELSE mood END
WHERE mood IN ('sad','workout','night','romance','energy','focus','calm');
-- curated tags on SoundCloud entries follow the same rename
UPDATE tracks SET embed = jsonb_set(embed, '{curated}', (SELECT coalesce(jsonb_agg(DISTINCT CASE x WHEN 'sad' THEN 'depression' WHEN 'workout' THEN 'gym' WHEN 'night' THEN 'drift'
  WHEN 'romance' THEN 'love' WHEN 'energy' THEN 'party' WHEN 'focus' THEN 'study' WHEN 'calm' THEN 'sleep' ELSE x END), '[]'::jsonb) FROM jsonb_array_elements_text(embed->'curated') x))
WHERE embed ? 'curated' AND jsonb_typeof(embed->'curated') = 'array';

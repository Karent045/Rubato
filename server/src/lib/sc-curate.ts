/**
 * Fills mood playlists and the "popular" shelves with tracks from SoundCloud (official API).
 * Runs in the background every 12 hours when SoundCloud credentials are set. Tracks are stored as
 * embedded SoundCloud entries owned by the catalog user (audio stays on SoundCloud).
 */
import { q, one } from '../db/index.js';
import { soundCloudSearchEnabled, searchSoundCloudRaw, type ScApiTrack } from './soundcloud-api.js';
import { saveSoundCloudFromApi } from '../routes/upload.js';
import { catalogOwnerId } from './catalog.js';
import { logError } from './log.js';

// What to search on SoundCloud for each mood ("hits" feeds the popular shelves).
export const CURATED: Record<string, string[]> = {
  hits: ['русский рэп хиты', 'хиты 2026', 'russian rap', 'phonk', 'pop hits'],
  focus: ['lofi study', 'deep focus music', 'lofi hip hop beats', 'ambient study'],
  energy: ['energy music', 'русский поп хиты', 'upbeat pop', 'dance hits'],
  calm: ['chill music', 'acoustic chill', 'relaxing piano', 'chillhop'],
  night: ['night drive', 'synthwave', 'dark trap', 'ночной вайб'],
  sad: ['грустные песни', 'sad songs', 'sad rap', 'грустный рэп'],
  party: ['party hits', 'club mix', 'house music', 'вечеринка хиты'],
  romance: ['love songs', 'песни о любви', 'r&b love', 'romantic'],
  workout: ['workout music', 'gym phonk', 'workout rap', 'drift phonk'],
};
const PER_MOOD = 30;
const MIN_PLAYS = 5000; // skip obscure uploads

let running = false;

export async function curateSoundCloud(log: (m: string) => void = console.log, fetchImpl: typeof fetch = fetch) {
  if (!soundCloudSearchEnabled() || running) return 0;
  running = true;
  let added = 0;
  try {
    const owner = await catalogOwnerId();
    for (const [key, queries] of Object.entries(CURATED)) {
      const seen = new Map<number, ScApiTrack>();
      for (const query of queries) {
        try { for (const t of await searchSoundCloudRaw(query, 50, fetchImpl)) if (!seen.has(t.id)) seen.set(t.id, t); }
        catch (e) { await logError('sc_curate.search', e, { query }); }
      }
      // full tracks only, most played first, at most 2 per artist so a mood isn't one uploader
      const perArtist = new Map<string, number>();
      const picked = [...seen.values()]
        .filter((t) => t.access === 'playable' && (t.playback_count ?? 0) >= MIN_PLAYS && t.duration > 60_000 && t.duration < 15 * 60_000)
        .sort((a, b) => (b.playback_count ?? 0) - (a.playback_count ?? 0))
        .filter((t) => { const a = (t.user?.username ?? '').toLowerCase(); const n = perArtist.get(a) ?? 0; perArtist.set(a, n + 1); return n < 2; })
        .slice(0, PER_MOOD);
      for (const s of picked) {
        try {
          const t = await saveSoundCloudFromApi(owner, String(s.id), false, fetchImpl, s);
          const mood = key === 'hits' ? null : key;
          // tag curated entries; never overwrite a mood someone set on their own track
          if (!t.embed?.curated) added++;
          await q(`UPDATE tracks SET embed = embed || jsonb_build_object('sc_plays', $2::bigint,
              'curated', (SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(coalesce(embed->'curated', '[]'::jsonb) || to_jsonb($5::text)) x)),
            mood = CASE WHEN owner_id=$3 THEN coalesce($4, mood) ELSE mood END,
            visibility = CASE WHEN owner_id=$3 THEN 'public' ELSE visibility END WHERE id=$1`,
            [t.id, s.playback_count ?? 0, owner, mood, key]);
        } catch (e: any) { /* blocked / removed tracks are skipped */ }
      }
      log(`soundcloud curate: ${key} → ${picked.length}`);
    }
  } finally { running = false; }
  return added;
}

/** Runs the curation now if the last run is older than 12 hours, then every 12 hours. */
export function scheduleSoundCloudCuration(log: (m: string) => void = console.log) {
  if (!soundCloudSearchEnabled()) return () => {};
  const tick = async () => {
    try {
      const last = await one<{ value: any }>(`SELECT value FROM settings WHERE key='sc_curated_at'`);
      if (last?.value && Date.now() - new Date(last.value).getTime() < 12 * 3600_000) return;
      await q(`INSERT INTO settings(key, value) VALUES ('sc_curated_at', to_jsonb(now())) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
      await curateSoundCloud(log);
    } catch (e) { await logError('sc_curate', e); }
  };
  const first = setTimeout(tick, 20_000);
  const timer = setInterval(tick, 60 * 60_000);
  return () => { clearTimeout(first); clearInterval(timer); };
}

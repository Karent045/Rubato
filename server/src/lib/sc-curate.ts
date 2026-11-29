/**
 * Fills mood playlists and the "popular" shelves with tracks from SoundCloud (official API).
 * Runs in the background every 12 hours when SoundCloud credentials are set. Tracks are stored as
 * embedded SoundCloud entries owned by the catalog user (audio stays on SoundCloud).
 */
import { MOODS } from './moods.js';
import { q, one } from '../db/index.js';
import { soundCloudSearchEnabled, searchSoundCloudRaw, type ScApiTrack } from './soundcloud-api.js';
import { saveSoundCloudFromApi } from '../routes/upload.js';
import { catalogOwnerId } from './catalog.js';
import { logError } from './log.js';

// What to search on SoundCloud for each mood ("hits" feeds the popular shelves).
export const CURATED: Record<string, string[]> = {
  hits: ['русский рэп хиты', 'хиты 2026', 'russian rap', 'phonk', 'pop hits'],
  ...Object.fromEntries(MOODS.map((m) => [m.id, m.queries])),
};
export const CURATION_VERSION = 3;   // bump → re-curate right after deploy (new vibes)
const PER_MOOD = 40;
const songKey = (title: string) => title.toLowerCase().replace(/[([].*?[)\]]/g, ' ').replace(/\b(slowed|reverb|bass boosted|sped up|speed up|remix|prod\.?.*)$/g, ' ')
  .split(/\s[-–—]\s/).pop()!.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// not music for a playlist: compilations, mashups, ringtones, speeches, Bollywood "full song" uploads
const JUNK = /mashup|full song|full album|ringtone|status|speech|motivational speech|podcast|интервью|1 hour|1 час|10 hours|nonstop|non-stop|bollywood|punjabi|hindi|bewafa|jukebox|playlist|mix 20\d\d|megamix|попурри|детские|армейск|под гитару|про вдв|караоке|минусовка/i;
const MIN_PLAYS = 3000; // skip obscure uploads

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
      const perArtist = new Map<string, number>(); const seenSong = new Set<string>();
      const picked = [...seen.values()]
        .filter((t) => t.access === 'playable' && (t.playback_count ?? 0) >= MIN_PLAYS && t.duration > 60_000 && t.duration < 9 * 60_000 && !JUNK.test(`${t.title} ${t.user?.username ?? ''}`))
        .sort((a, b) => (b.playback_count ?? 0) - (a.playback_count ?? 0))
        .filter((t) => { const a = (t.user?.username ?? '').toLowerCase(); const n = perArtist.get(a) ?? 0; perArtist.set(a, n + 1); return n < 2; })
        // one copy of a song (re-uploads and slowed copies of the same title count as the same song)
        .filter((t) => { const k = songKey(t.title); if (!k || seenSong.has(k)) return false; seenSong.add(k); return true; })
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
      // the shelf follows the latest picks: tracks that dropped out leave the vibe
      if (picked.length >= 10) {
        const ids = (await q<{ id: string }>(`SELECT id FROM tracks WHERE external_provider='soundcloud' AND external_id = ANY($1::text[])`, [picked.map((p) => String(p.id))])).map((r) => r.id);
        await q(`UPDATE tracks SET embed = jsonb_set(embed, '{curated}', (embed->'curated') - $1::text),
            mood = CASE WHEN owner_id=$3 AND mood=$1 THEN NULL ELSE mood END
          WHERE embed->'curated' ? $1 AND NOT (id = ANY($2::text[]))`, [key, ids, owner]);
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
      const ver = await one<{ value: any }>(`SELECT value FROM settings WHERE key='sc_curated_v'`);
      if (last?.value && Number(ver?.value ?? 1) >= CURATION_VERSION && Date.now() - new Date(last.value).getTime() < 12 * 3600_000) return;
      await q(`INSERT INTO settings(key, value) VALUES ('sc_curated_at', to_jsonb(now())) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
      await q(`INSERT INTO settings(key, value) VALUES ('sc_curated_v', to_jsonb($1::int)) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [CURATION_VERSION]);
      await curateSoundCloud(log);
    } catch (e) { await logError('sc_curate', e); }
  };
  const first = setTimeout(tick, 20_000);
  const timer = setInterval(tick, 60 * 60_000);
  return () => { clearTimeout(first); clearInterval(timer); };
}

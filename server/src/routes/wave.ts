/**
 * "Моя волна" — an endless personal stream.
 * Mix of: (1) what SoundCloud considers similar to what you like/play to the end,
 *         (2) tracks in Rubato that match your taste (artists, genres, moods),
 *         (3) a little discovery from what is popular right now.
 * Dislikes remove the track and push the artist down; quick skips count a little; likes pull similar music up.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q, one } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { serializeTrack } from '../lib/serialize.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';
import { MOODS, moodSql as vibeSql, normalizeMood } from '../lib/moods.js';
import { soundCloudSearchEnabled, relatedSoundCloud, scIdFromWidget, searchSoundCloudRaw } from '../lib/soundcloud-api.js';
import { saveSoundCloudFromApi } from './upload.js';
import { catalogOwnerId } from '../lib/catalog.js';

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const PLAYABLE = `t.status='ready' AND (t.kind='audio' OR (t.source='soundcloud_embed' AND coalesce((t.embed->>'preview_only')::boolean,false)=false)) AND NOT u.is_banned`;

export async function waveBatch(me: number, opts: { exclude: string[]; mood?: string; limit: number }, log?: (m: string) => void) {
  const ex = opts.exclude.slice(-300);
  const moodFilter = opts.mood ? `AND ${vibeSql('t', '$4')}` : '';
  const params: unknown[] = [me, ex, opts.limit * 3]; if (opts.mood) params.push(opts.mood);
  // (2) taste-matched tracks already in Rubato
  const taste = await q(`WITH taste AS (
      SELECT t.artist, t.genre, t.mood, 2 AS w FROM favorites f JOIN tracks t ON t.id=f.track_id WHERE f.user_id=$1
      UNION ALL SELECT t.artist, t.genre, t.mood, 1 FROM (SELECT track_id FROM plays WHERE user_id=$1 AND (completed OR listened_ms > 60000) ORDER BY started_at DESC LIMIT 150) p JOIN tracks t ON t.id=p.track_id
      UNION ALL SELECT tf.artist, NULL, NULL, tf.value FROM track_feedback tf WHERE tf.user_id=$1 AND tf.artist IS NOT NULL
    ), artists AS (SELECT lower(artist) a, sum(w) s FROM taste GROUP BY 1)
    SELECT ${TRACK_COLS},
      ( coalesce((SELECT s FROM artists WHERE a = lower(t.artist)), 0) * 2.5
      + (SELECT count(*) FROM taste WHERE taste.genre IS NOT NULL AND taste.genre = t.genre) * 1.2
      + (SELECT count(*) FROM taste WHERE taste.mood IS NOT NULL AND taste.mood = t.mood) * 1.2
      + ln(1 + coalesce((t.embed->>'sc_plays')::bigint, 0) / 10000.0 + t.play_count) * 0.6
      + random() * 4 ) AS score
    FROM ${TRACK_FROM}
    WHERE ${PLAYABLE} AND (t.visibility='public' OR t.owner_id=$1) AND NOT (t.id = ANY($2::text[])) ${moodFilter}
      AND NOT EXISTS (SELECT 1 FROM track_feedback tf WHERE tf.user_id=$1 AND tf.track_id=t.id AND tf.value < 0)
      AND NOT EXISTS (SELECT 1 FROM plays p WHERE p.user_id=$1 AND p.track_id=t.id AND p.started_at > now() - interval '3 hours')
    ORDER BY score DESC LIMIT $3`, params);

  // (1) similar to recent likes / full listens, straight from SoundCloud (a couple of seeds per batch)
  let related: any[] = [];
  if (soundCloudSearchEnabled() && !opts.mood) {
    const seeds = await q<{ embed: any }>(`SELECT t.embed FROM tracks t WHERE t.source='soundcloud_embed' AND t.id IN (
        SELECT track_id FROM favorites WHERE user_id=$1 UNION SELECT track_id FROM track_feedback WHERE user_id=$1 AND value > 0
        UNION SELECT track_id FROM (SELECT track_id FROM plays WHERE user_id=$1 AND completed ORDER BY started_at DESC LIMIT 30) c)
      ORDER BY random() LIMIT 2`, [me]);
    try {
      const owner = await catalogOwnerId();
      for (const s of seeds) {
        const id = scIdFromWidget(s.embed?.widget_url); if (!id) continue;
        const rel = (await relatedSoundCloud(id, 20).catch(() => [])).filter((r) => (r.playback_count ?? 0) > 2000).slice(0, 4);
        for (const r of rel) { const t = await saveSoundCloudFromApi(owner, String(r.id), false, fetch, r).catch(() => null); if (t && !ex.includes(t.id)) related.push(t.id); }
      }
      if (related.length) related = await q(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.id = ANY($2::text[]) AND ${PLAYABLE}
          AND NOT EXISTS (SELECT 1 FROM track_feedback tf WHERE tf.user_id=$1 AND tf.track_id=t.id AND tf.value < 0)`, [me, related]);
    } catch (e: any) { log?.(`wave related failed: ${e.message}`); }
  }

  // a vibe never runs dry: when its shelf is played through, pull fresh tracks for it from SoundCloud
  if (opts.mood && taste.length < opts.limit && soundCloudSearchEnabled()) {
    const vibe = MOODS.find((m) => m.id === opts.mood);
    if (vibe) {
      try {
        const owner = await catalogOwnerId(); const got: string[] = [];
        const qy = vibe.queries[Math.floor(Math.random() * vibe.queries.length)];
        const found = (await searchSoundCloudRaw(qy, 40, fetch, Math.floor(Math.random() * 4) * 40).catch(() => []))
          .filter((r) => r.access === 'playable' && (r.playback_count ?? 0) > 1500 && r.duration > 60_000 && r.duration < 12 * 60_000);
        for (const r of found.slice(0, opts.limit * 2)) {
          const t = await saveSoundCloudFromApi(owner, String(r.id), false, fetch, r).catch(() => null);
          if (!t || ex.includes(t.id)) continue;
          await q(`UPDATE tracks SET embed = embed || jsonb_build_object('curated', (SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(coalesce(embed->'curated','[]'::jsonb) || to_jsonb($2::text)) x)) WHERE id=$1`, [t.id, vibe.id]);
          got.push(t.id);
        }
        if (got.length) taste.push(...await q(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.id = ANY($2::text[]) AND ${PLAYABLE}
          AND NOT EXISTS (SELECT 1 FROM track_feedback tf WHERE tf.user_id=$1 AND tf.track_id=t.id AND tf.value < 0)`, [me, got]));
      } catch (e: any) { log?.(`wave vibe refill failed: ${e.message}`); }
    }
  }

  // mix: similar first, then taste; nothing twice (same song title), at most 2 per artist per batch
  const out: any[] = []; const seenT = new Set<string>(); const perArtist = new Map<string, number>();
  const take = (t: any) => {
    const k = norm(t.title), a = norm(t.artist);
    if (out.length >= opts.limit || seenT.has(k) || (perArtist.get(a) ?? 0) >= 2) return;
    seenT.add(k); perArtist.set(a, (perArtist.get(a) ?? 0) + 1); out.push(t);
  };
  const tq = [...taste];
  for (const r of related) { take(r); if (tq.length) take(tq.shift()); }
  for (const t of tq) take(t);
  return out;
}

export default async function waveRoutes(app: FastifyInstance) {
  app.get('/api/wave', { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const p = z.object({ exclude: z.string().max(8000).optional(), mood: z.string().max(30).optional().transform((m) => normalizeMood(m) ?? undefined), limit: z.coerce.number().int().min(1).max(25).default(10) }).parse(req.query);
    const me = uid(req);
    const rows = await waveBatch(me, { exclude: (p.exclude ?? '').split(',').filter(Boolean), mood: p.mood, limit: p.limit }, (m) => req.log.warn(m));
    return { items: rows.map((r) => serializeTrack(r, me)) };
  });

  // 👍 / 👎 / skipped quickly
  app.post('/api/wave/feedback', { preHandler: requireUser }, async (req) => {
    const b = z.object({ track_id: z.string().max(20), value: z.enum(['like', 'dislike', 'skip']) }).parse(req.body);
    const me = uid(req);
    const t = await one<{ artist: string }>('SELECT artist FROM tracks WHERE id=$1', [b.track_id]);
    if (!t) return { ok: false };
    const v = b.value === 'like' ? 2 : b.value === 'dislike' ? -3 : -1;
    // a skip never overrides a like/dislike already given
    await q(`INSERT INTO track_feedback(user_id, track_id, value, artist) VALUES ($1,$2,$3,$4)
      ON CONFLICT (user_id, track_id) DO UPDATE SET value = CASE WHEN EXCLUDED.value = -1 AND track_feedback.value <> -1 THEN track_feedback.value ELSE EXCLUDED.value END, created_at = now()`,
      [me, b.track_id, v, t.artist]);
    return { ok: true };
  });
}

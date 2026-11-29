import { subscriptionState } from '../lib/subscription.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { displayName, avatarUrl, serializeTrack, serializePlaylist } from '../lib/serialize.js';
import { saveImage } from '../lib/images.js';
import { storage } from '../lib/storage/index.js';
import { badRequest } from '../lib/errors.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';
import { VISIBLE_SQL } from '../lib/access.js';
import { MOODS, moodSql, publicMoods } from '../lib/moods.js';
import { coverUrl } from '../lib/serialize.js';
import { shareLinks } from '../config.js';
import { readImagePart } from './upload.js';

export const PLAYLIST_COLS = `p.*, u.first_name AS owner_name,
  (SELECT count(*) FROM playlist_tracks pt JOIN tracks tt ON tt.id = pt.track_id AND tt.status <> 'removed' WHERE pt.playlist_id = p.id) AS track_count,
  (SELECT coalesce(sum(tt.duration_ms),0) FROM playlist_tracks pt JOIN tracks tt ON tt.id = pt.track_id AND tt.status <> 'removed' WHERE pt.playlist_id = p.id) AS duration_ms,
  ARRAY(SELECT tt.cover_key FROM playlist_tracks pt JOIN tracks tt ON tt.id = pt.track_id WHERE pt.playlist_id = p.id AND tt.cover_key IS NOT NULL AND tt.status <> 'removed' ORDER BY pt.position LIMIT 4) AS covers`;

export async function meSummary(userId: number) {
  const u = (await one('SELECT * FROM users WHERE id=$1', [userId]))!;
  const c = (await one(`SELECT
    (SELECT count(*) FROM library_items WHERE user_id=$1) AS library,
    (SELECT count(*) FROM tracks WHERE owner_id=$1 AND status <> 'removed') AS uploads,
    (SELECT count(*) FROM playlists WHERE owner_id=$1) AS playlists,
    (SELECT count(*) FROM favorites WHERE user_id=$1) AS favorites,
    (SELECT coalesce(sum(listened_ms),0) FROM plays WHERE user_id=$1) AS listened_ms`, [userId]))!;
  return {
    id: u.id, tg_id: u.tg_id, name: displayName(u), first_name: u.first_name, username: u.username, bio: u.bio,
    avatar_url: avatarUrl(u), privacy: u.privacy, prefs: u.prefs, storage_bytes: Number(u.storage_bytes), created_at: u.created_at,
    counts: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, Number(v)])),
    share: shareLinks('profile', String(u.id)),
  };
}

export default async function meRoutes(app: FastifyInstance) {
  app.get('/api/me', { preHandler: requireUser }, async (req) => ({ ...(await meSummary(uid(req))), subscription: await subscriptionState(req.user!) }));
  // "I subscribed" button: re-check right now
  app.post('/api/subscription', { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => subscriptionState(req.user!, true));

  app.patch('/api/me', { preHandler: requireUser }, async (req) => {
    const b = z.object({
      bio: z.string().max(300).nullable().optional(),
      privacy: z.object({ profile_public: z.boolean(), show_activity: z.boolean(), show_history: z.boolean(), show_favorites: z.boolean(), links_public: z.boolean() }).partial().optional(),
      prefs: z.object({ crossfade_sec: z.number().min(0).max(12), radio: z.boolean(), volume: z.number().min(0).max(1),
        background: z.string().max(80), bg_dim: z.number().min(0).max(0.9), bg_motion: z.boolean() }).partial().optional(),
    }).parse(req.body);
    if (b.bio !== undefined) await q('UPDATE users SET bio=$2 WHERE id=$1', [uid(req), b.bio?.trim() || null]);
    if (b.privacy) await q('UPDATE users SET privacy = privacy || $2::jsonb WHERE id=$1', [uid(req), JSON.stringify(b.privacy)]);
    if (b.prefs) await q('UPDATE users SET prefs = prefs || $2::jsonb WHERE id=$1', [uid(req), JSON.stringify(b.prefs)]);
    // apply the links setting to links already shared, too
    if (b.privacy?.links_public !== undefined) await q(`UPDATE tracks SET visibility=$2, updated_at=now() WHERE owner_id=$1 AND source IN ('soundcloud_embed','tiktok_embed') AND status <> 'removed'`, [uid(req), b.privacy.links_public ? 'public' : 'private']);
    if (b.privacy?.show_activity === false) await q('UPDATE users SET now_playing_track_id=NULL WHERE id=$1', [uid(req)]);
    return meSummary(uid(req));
  });

  app.post('/api/me/avatar', { preHandler: requireUser }, async (req) => {
    const buf = await readImagePart(req);
    const key = `avatars/${uid(req)}-${Date.now().toString(36)}.webp`;
    await saveImage(key, buf, 400);
    const old = await one<{ avatar_key: string | null }>('SELECT avatar_key FROM users WHERE id=$1', [uid(req)]);
    await q('UPDATE users SET avatar_key=$2 WHERE id=$1', [uid(req), key]);
    if (old?.avatar_key) await storage.delete(old.avatar_key).catch(() => {});
    return meSummary(uid(req));
  });
  app.delete('/api/me/avatar', { preHandler: requireUser }, async (req) => {
    const old = await one<{ avatar_key: string | null }>('SELECT avatar_key FROM users WHERE id=$1', [uid(req)]);
    await q('UPDATE users SET avatar_key=NULL WHERE id=$1', [uid(req)]);
    if (old?.avatar_key) await storage.delete(old.avatar_key).catch(() => {});
    return meSummary(uid(req));
  });

  // Music Activity: what the user is listening to right now (respecting privacy)
  app.post('/api/me/now-playing', { preHandler: requireUser }, async (req) => {
    const { track_id } = z.object({ track_id: z.string().max(20).nullable() }).parse(req.body);
    if (!req.user!.privacy.show_activity) return { ok: true, shared: false };
    await q('UPDATE users SET now_playing_track_id=$2, now_playing_at=now() WHERE id=$1', [uid(req), track_id]);
    return { ok: true, shared: true };
  });

  app.get('/api/moods', async () => vibesWithCovers());

  app.get('/api/home', { preHandler: requireUser }, async (req) => {
    const me = uid(req);
    const vis = VISIBLE_SQL('t', '$1');
    const [recent, popular, fresh, playlists, cont, myNew] = await Promise.all([
      q(`SELECT * FROM (SELECT DISTINCT ON (t.id) ${TRACK_COLS}, pl.started_at AS last_played FROM plays pl JOIN ${TRACK_FROM} ON t.id = pl.track_id
          WHERE pl.user_id = $1 AND ${vis} ORDER BY t.id, pl.started_at DESC) x ORDER BY last_played DESC LIMIT 12`, [me]),
      q(`SELECT ${TRACK_COLS}, (SELECT count(*) FROM plays p2 WHERE p2.track_id = t.id AND p2.started_at > now() - interval '30 days') AS recent_plays
          FROM ${TRACK_FROM} WHERE ${vis} AND (t.visibility = 'public' OR t.owner_id = $1) AND t.status='ready'
          ORDER BY recent_plays DESC, t.play_count DESC, t.created_at DESC LIMIT 12`, [me]),
      q(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.visibility = 'public' AND t.status = 'ready' AND ${vis}
          ORDER BY t.created_at DESC LIMIT 12`, [me]),
      q(`SELECT ${PLAYLIST_COLS} FROM playlists p JOIN users u ON u.id = p.owner_id WHERE p.owner_id = $1 ORDER BY p.updated_at DESC LIMIT 10`, [me]),
      one(`SELECT ${TRACK_COLS}, pl.position_ms AS resume_ms, pl.context_type, pl.context_id FROM plays pl JOIN ${TRACK_FROM} ON t.id = pl.track_id
          WHERE pl.user_id = $1 AND ${vis} AND t.status='ready' AND pl.started_at > now() - interval '14 days'
          ORDER BY pl.started_at DESC LIMIT 1`, [me]),
      q(`SELECT ${TRACK_COLS}, li.added_at FROM library_items li JOIN ${TRACK_FROM} ON t.id = li.track_id WHERE li.user_id=$1 AND ${vis}
          ORDER BY li.added_at DESC LIMIT 12`, [me]),
    ]);
    const recommendations = await recommend(me, 12);
    const catalog = await q(`SELECT * FROM (SELECT DISTINCT ON (coalesce(t.source_url, t.id::text)) ${TRACK_COLS} FROM ${TRACK_FROM}
      WHERE t.source IN ('catalog','soundcloud_embed','tiktok_embed') AND t.status='ready' AND t.visibility='public' AND NOT u.is_banned
      ORDER BY coalesce(t.source_url, t.id::text), t.created_at) x ORDER BY x.play_count DESC, random() LIMIT 14`, [me]);
    // most played on SoundCloud (refreshed every 12h by the curation job)
    const scTop = await q(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.source='soundcloud_embed' AND t.status='ready' AND t.visibility='public'
      AND t.embed->'curated' ? 'hits' AND NOT u.is_banned ORDER BY (t.embed->>'sc_plays')::bigint DESC NULLS LAST LIMIT 20`, [me]);
    // real listens in Rubato first, then the most played on SoundCloud
    const played = popular.filter((t: any) => Number(t.recent_plays) > 0 || t.play_count > 0);
    const popIds = new Set(played.map((t: any) => t.id));
    const popularFilled = [...played, ...scTop.filter((t: any) => !popIds.has(t.id))].slice(0, 12);
    if (!popularFilled.length) popularFilled.push(...popular);
    const c = cont as any;
    const showContinue = c && c.kind === 'audio' && c.resume_ms > 10_000 && c.resume_ms < c.duration_ms - 10_000;
    return {
      user: { name: req.user!.first_name || displayName(req.user!), avatar_url: avatarUrl(req.user!) },
      continue: showContinue ? { track: serializeTrack(c, me), position_ms: c.resume_ms, context: { type: c.context_type, id: c.context_id } } : null,
      recent: recent.map((t) => serializeTrack(t, me)),
      popular: popularFilled.map((t) => serializeTrack(t, me)),
      sc_top: scTop.map((t) => serializeTrack(t, me)),
      fresh: fresh.map((t) => serializeTrack(t, me)),
      recently_added: myNew.map((t) => serializeTrack(t, me)),
      recommendations: recommendations.map((t) => serializeTrack(t, me)),
      playlists: playlists.map((p) => serializePlaylist(p, me)),
      catalog: catalog.map((t) => serializeTrack(t, me)),
      moods: await vibesWithCovers(),
    };
  });
}

/** Recommendations: tracks the user can play but hasn't saved, scored by taste overlap (artists, genres, moods) and popularity. */
export async function recommend(me: number, limit: number) {
  return q(`WITH taste AS (
      SELECT t.artist, t.genre, t.mood FROM tracks t WHERE t.id IN (
        SELECT track_id FROM favorites WHERE user_id = $1
        UNION SELECT track_id FROM (SELECT track_id FROM plays WHERE user_id = $1 ORDER BY started_at DESC LIMIT 100) r)
    )
    SELECT ${TRACK_COLS},
      ( (SELECT count(*) FROM taste WHERE lower(taste.artist) = lower(t.artist)) * 3
      + (SELECT count(*) FROM taste WHERE taste.genre IS NOT NULL AND taste.genre = t.genre) * 2
      + (SELECT count(*) FROM taste WHERE taste.mood IS NOT NULL AND taste.mood = t.mood) * 2
      + ln(1 + t.play_count) + random() ) AS score
    FROM ${TRACK_FROM}
    WHERE t.visibility = 'public' AND t.status = 'ready' AND (t.kind = 'audio' OR t.source = 'soundcloud_embed') AND t.owner_id <> $1 AND NOT u.is_banned
      AND NOT EXISTS (SELECT 1 FROM library_items li WHERE li.user_id = $1 AND li.track_id = t.id)
    ORDER BY score DESC LIMIT $2`, [me, limit]);
}

/** Vibes for tiles: each with three covers of its most played tracks (cached for 10 minutes). */
let vibeCache: { at: number; data: any[] } | null = null;
export async function vibesWithCovers() {
  if (vibeCache && Date.now() - vibeCache.at < 10 * 60_000) return vibeCache.data;
  const data = await Promise.all(publicMoods().map(async (m) => {
    const rows = await q<{ cover_key: string; n: number }>(`SELECT t.cover_key, count(*) OVER ()::int n FROM tracks t
      WHERE ${moodSql('t', '$1')} AND t.status='ready' AND t.visibility='public' AND t.cover_key IS NOT NULL
      ORDER BY coalesce((t.embed->>'sc_plays')::bigint, 0) + t.play_count * 1000 DESC LIMIT 3`, [m.id]);
    return { ...m, covers: rows.map((r) => coverUrl(r.cover_key)), count: rows[0]?.n ?? 0 };
  }));
  vibeCache = { at: Date.now(), data };
  return data;
}

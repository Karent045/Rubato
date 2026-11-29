import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { notFound } from '../lib/errors.js';
import { VISIBLE_SQL } from '../lib/access.js';
import { serializePlaylist, serializeTrack, displayName, avatarUrl } from '../lib/serialize.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';
import { PLAYLIST_COLS } from './me.js';
import { MOODS, MOOD_IDS, moodSql, normalizeMood, publicMoods } from '../lib/moods.js';

export default async function searchRoutes(app: FastifyInstance) {
  app.get('/api/search', { preHandler: requireUser }, async (req) => {
    const { q: raw, save } = z.object({ q: z.string().trim().min(1).max(100), save: z.enum(['0', '1']).default('1') }).parse(req.query);
    const me = uid(req);
    const like = `%${raw.toLowerCase().replace(/[%_\\]/g, (c) => '\\' + c)}%`;
    const tsq = raw.split(/\s+/).filter(Boolean).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).map((w) => `${w}:*`).join(' & ');
    // Tracks: own + library + public (unlisted only if already in your library)
    const tracks = await q(`SELECT ${TRACK_COLS},
        (CASE WHEN lower(t.title) = lower($2) THEN 5 ELSE 0 END + CASE WHEN lower(t.title) LIKE $3 THEN 2 ELSE 0 END
         + CASE WHEN lower(t.artist) LIKE $3 THEN 1.5 ELSE 0 END + CASE WHEN t.owner_id = $1 THEN 1 ELSE 0 END
         + ${tsq ? `ts_rank(t.search_vector, to_tsquery('simple', $4))` : '0'} + ln(1 + t.play_count) * 0.2) AS rank
      FROM ${TRACK_FROM} WHERE ${VISIBLE_SQL('t', '$1')}
        AND (t.visibility = 'public' OR t.owner_id = $1 OR EXISTS (SELECT 1 FROM library_items li WHERE li.user_id=$1 AND li.track_id=t.id))
        AND (lower(t.title) LIKE $3 OR lower(t.artist) LIKE $3 OR lower(coalesce(t.album,'')) LIKE $3 ${tsq ? `OR t.search_vector @@ to_tsquery('simple', $4)` : ''})
      ORDER BY rank DESC, t.created_at DESC LIMIT 40`, tsq ? [me, raw, like, tsq] : [me, raw, like]);
    const artists = await q(`SELECT t.artist AS name, count(*)::int AS tracks, (array_agg(t.cover_key ORDER BY t.play_count DESC) FILTER (WHERE t.cover_key IS NOT NULL))[1] AS cover_key
      FROM ${TRACK_FROM} WHERE ${VISIBLE_SQL('t', '$1')} AND (t.visibility='public' OR t.owner_id=$1) AND lower(t.artist) LIKE $2
      GROUP BY t.artist ORDER BY count(*) DESC LIMIT 12`, [me, like]);
    const playlists = await q(`SELECT ${PLAYLIST_COLS} FROM playlists p JOIN users u ON u.id = p.owner_id
      WHERE (p.owner_id = $1 OR (p.visibility='public' AND NOT u.is_banned)) AND (lower(p.title) LIKE $2 OR lower(coalesce(p.description,'')) LIKE $2)
      ORDER BY (p.owner_id = $1) DESC, p.play_count DESC LIMIT 20`, [me, like]);
    const users = await q(`SELECT * FROM users WHERE NOT is_banned AND (privacy->>'profile_public')::boolean AND id <> $1
      AND (lower(first_name || ' ' || coalesce(last_name,'')) LIKE $2 OR lower(coalesce(username,'')) LIKE $2) LIMIT 10`, [me, like]);
    if (save === '1') await q(`INSERT INTO search_history(user_id, query) VALUES ($1,$2) ON CONFLICT (user_id, query) DO UPDATE SET created_at=now()`, [me, raw.slice(0, 100)]);
    const { coverUrl } = await import('../lib/serialize.js');
    return {
      tracks: tracks.map((t) => serializeTrack(t, me)),
      artists: artists.map((a) => ({ name: a.name, tracks: a.tracks, cover_url: coverUrl(a.cover_key) })),
      playlists: playlists.map((p) => serializePlaylist(p, me)),
      users: users.map((u) => ({ id: u.id, name: displayName(u), username: u.username, avatar_url: avatarUrl(u) })),
    };
  });

  app.get('/api/search/history', { preHandler: requireUser }, async (req) =>
    ({ items: await q('SELECT id, query, created_at FROM search_history WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20', [uid(req)]) }));
  app.delete('/api/search/history', { preHandler: requireUser }, async (req) => { await q('DELETE FROM search_history WHERE user_id=$1', [uid(req)]); return { ok: true }; });
  app.delete('/api/search/history/:id', { preHandler: requireUser }, async (req) => {
    await q('DELETE FROM search_history WHERE user_id=$1 AND id=$2', [uid(req), Number((req.params as any).id)]);
    return { ok: true };
  });

  app.get('/api/artists/:name', { preHandler: requireUser }, async (req) => {
    const name = decodeURIComponent((req.params as { name: string }).name).slice(0, 200);
    const me = uid(req);
    const rows = await q(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE lower(t.artist) = lower($2) AND ${VISIBLE_SQL('t', '$1')}
      AND (t.visibility='public' OR t.owner_id=$1 OR EXISTS (SELECT 1 FROM library_items li WHERE li.user_id=$1 AND li.track_id=t.id))
      ORDER BY t.play_count DESC, t.created_at DESC LIMIT 200`, [me, name]);
    return { name, tracks: rows.map((r) => serializeTrack(r, me)) };
  });

  // Mood Playlists: tracks tagged with a mood from your library + public catalogue
  app.get('/api/moods/:mood', { preHandler: requireUser }, async (req) => {
    const mood = normalizeMood(String((req.params as any).mood));
    if (!mood) throw notFound('Такого вайба нет');
    const me = uid(req);
    const rows = await q(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE ${moodSql('t', '$2')} AND (t.kind='audio' OR t.source='soundcloud_embed') AND t.status='ready' AND ${VISIBLE_SQL('t', '$1')}
      AND (t.visibility='public' OR t.owner_id=$1 OR EXISTS (SELECT 1 FROM library_items li WHERE li.user_id=$1 AND li.track_id=t.id))
      ORDER BY (EXISTS (SELECT 1 FROM library_items li WHERE li.user_id=$1 AND li.track_id=t.id)) DESC,
        coalesce((t.embed->>'sc_plays')::bigint, 0) + t.play_count * 1000 DESC LIMIT 120`, [me, mood]);
    const tracks = rows.map((r) => serializeTrack(r, me));
    // a gentle shuffle that keeps the strongest tracks near the top
    const mixed = tracks.map((t, i) => ({ t, k: i + Math.random() * 18 })).sort((a, b) => a.k - b.k).map((x) => x.t);
    return { mood: publicMoods().find((m) => m.id === mood), tracks: mixed };
  });
}

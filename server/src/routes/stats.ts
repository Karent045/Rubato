import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q, one } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { serializeTrack, coverUrl } from '../lib/serialize.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';

export default async function statsRoutes(app: FastifyInstance) {
  app.get('/api/stats', { preHandler: requireUser }, async (req) => {
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(3650).default(30) }).parse(req.query);
    const me = uid(req);
    const since = `now() - ($2 || ' days')::interval`;
    const totals = await one(`SELECT count(*)::int AS plays, coalesce(sum(listened_ms),0)::bigint AS listened_ms,
        count(DISTINCT track_id)::int AS unique_tracks, count(*) FILTER (WHERE completed)::int AS completed
      FROM plays WHERE user_id=$1 AND started_at > ${since}`, [me, String(days)]);
    const allTime = await one(`SELECT count(*)::int AS plays, coalesce(sum(listened_ms),0)::bigint AS listened_ms FROM plays WHERE user_id=$1`, [me]);
    const topTracks = await q(`SELECT ${TRACK_COLS}, s.n AS my_plays, s.ms AS my_ms FROM (
        SELECT track_id, count(*)::int n, sum(listened_ms)::bigint ms FROM plays WHERE user_id=$1 AND started_at > ${since} GROUP BY track_id
      ) s JOIN ${TRACK_FROM} ON t.id = s.track_id WHERE t.status <> 'removed' ORDER BY s.n DESC, s.ms DESC LIMIT 10`, [me, String(days)]);
    const topArtists = await q(`SELECT t.artist AS name, count(*)::int AS plays, sum(p.listened_ms)::bigint AS listened_ms,
        (array_agg(t.cover_key) FILTER (WHERE t.cover_key IS NOT NULL))[1] AS cover_key
      FROM plays p JOIN tracks t ON t.id = p.track_id WHERE p.user_id=$1 AND p.started_at > ${since} AND t.status <> 'removed'
      GROUP BY t.artist ORDER BY plays DESC LIMIT 8`, [me, String(days)]);
    const daily = await q(`SELECT to_char(d, 'YYYY-MM-DD') AS day, coalesce(sum(p.listened_ms),0)::bigint AS listened_ms, count(p.id)::int AS plays
      FROM generate_series(date_trunc('day', now()) - (least($2::int, 60) - 1) * interval '1 day', date_trunc('day', now()), interval '1 day') d
      LEFT JOIN plays p ON p.user_id=$1 AND date_trunc('day', p.started_at) = d GROUP BY d ORDER BY d`, [me, days]);
    const hours = await q(`SELECT extract(hour FROM started_at)::int AS hour, count(*)::int AS plays FROM plays
      WHERE user_id=$1 AND started_at > ${since} GROUP BY 1 ORDER BY 1`, [me, String(days)]);
    const topPlaylist = await one(`SELECT p.id, p.title, p.cover_key, p.collage_key, count(*)::int AS plays FROM plays pl JOIN playlists p ON p.id = pl.context_id
      WHERE pl.user_id=$1 AND pl.context_type='playlist' AND pl.started_at > ${since} GROUP BY p.id ORDER BY plays DESC LIMIT 1`, [me, String(days)]);
    const recent = await q(`SELECT ${TRACK_COLS}, pl.started_at AS played_at FROM plays pl JOIN ${TRACK_FROM} ON t.id = pl.track_id
      WHERE pl.user_id=$1 AND t.status <> 'removed' ORDER BY pl.started_at DESC LIMIT 8`, [me]);
    const moods = await q(`SELECT t.mood, count(*)::int AS plays FROM plays p JOIN tracks t ON t.id=p.track_id
      WHERE p.user_id=$1 AND p.started_at > ${since} AND t.mood IS NOT NULL GROUP BY t.mood ORDER BY plays DESC`, [me, String(days)]);
    return {
      days,
      totals: { ...totals, listened_ms: Number(totals?.listened_ms ?? 0) },
      all_time: { plays: allTime?.plays ?? 0, listened_ms: Number(allTime?.listened_ms ?? 0) },
      top_tracks: topTracks.map((t: any) => ({ ...serializeTrack(t, me), my_plays: t.my_plays, my_ms: Number(t.my_ms) })),
      top_artists: topArtists.map((a) => ({ name: a.name, plays: a.plays, listened_ms: Number(a.listened_ms), cover_url: coverUrl(a.cover_key) })),
      daily: daily.map((d) => ({ day: d.day, listened_ms: Number(d.listened_ms), plays: d.plays })),
      hours, moods,
      top_playlist: topPlaylist ? { id: topPlaylist.id, title: topPlaylist.title, plays: topPlaylist.plays, cover_url: coverUrl(topPlaylist.cover_key || topPlaylist.collage_key) } : null,
      recent: recent.map((t: any) => ({ ...serializeTrack(t, me), played_at: t.played_at })),
    };
  });
}

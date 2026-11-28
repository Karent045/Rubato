import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { getTrackFor, VISIBLE_SQL } from '../lib/access.js';
import { serializeTrack } from '../lib/serialize.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';
import { notFound } from '../lib/errors.js';

const SORTS: Record<string, string> = {
  recent: 'li.added_at DESC', title: 'lower(t.title) ASC', artist: 'lower(t.artist) ASC, lower(t.title) ASC',
  duration: 't.duration_ms DESC', plays: 't.play_count DESC',
};

export default async function libraryRoutes(app: FastifyInstance) {
  app.get('/api/library', { preHandler: requireUser }, async (req) => {
    const { filter, sort, q: search, limit, offset } = z.object({
      filter: z.enum(['all', 'uploaded', 'saved', 'tiktok', 'processing']).default('all'),
      sort: z.enum(['recent', 'title', 'artist', 'duration', 'plays']).default('recent'),
      q: z.string().max(100).optional(), limit: z.coerce.number().min(1).max(500).default(200), offset: z.coerce.number().min(0).default(0),
    }).parse(req.query);
    const me = uid(req);
    const where: string[] = ['li.user_id = $1', VISIBLE_SQL('t', '$1')];
    if (filter === 'uploaded') where.push('t.owner_id = $1');
    if (filter === 'saved') where.push('t.owner_id <> $1');
    if (filter === 'tiktok') where.push(`t.kind = 'embed'`);
    if (filter === 'processing') where.push(`t.status IN ('processing','failed')`);
    const params: unknown[] = [me];
    if (search?.trim()) { params.push(`%${search.trim().toLowerCase()}%`); where.push(`(lower(t.title) LIKE $${params.length} OR lower(t.artist) LIKE $${params.length})`); }
    params.push(limit, offset);
    const rows = await q(`SELECT ${TRACK_COLS}, li.added_at FROM library_items li JOIN ${TRACK_FROM} ON t.id = li.track_id
      WHERE ${where.join(' AND ')} ORDER BY ${SORTS[sort]} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    const total = await one<{ n: number }>(`SELECT count(*)::int AS n FROM library_items li JOIN tracks t ON t.id = li.track_id WHERE ${where.slice(0, 2).join(' AND ')}`, [me]);
    return { items: rows.map((r) => serializeTrack(r, me)), total: total?.n ?? 0 };
  });

  app.get('/api/favorites', { preHandler: requireUser }, async (req) => {
    const me = uid(req);
    const rows = await q(`SELECT ${TRACK_COLS}, f.created_at AS added_at FROM favorites f JOIN ${TRACK_FROM} ON t.id = f.track_id
      WHERE f.user_id = $1 AND ${VISIBLE_SQL('t', '$1')} ORDER BY f.created_at DESC LIMIT 1000`, [me]);
    return { items: rows.map((r) => serializeTrack(r, me)) };
  });

  app.get('/api/history', { preHandler: requireUser }, async (req) => {
    const { limit } = z.object({ limit: z.coerce.number().min(1).max(300).default(100) }).parse(req.query);
    const me = uid(req);
    const rows = await q(`SELECT ${TRACK_COLS}, pl.started_at AS played_at, pl.listened_ms, pl.completed, pl.id AS play_id FROM plays pl
      JOIN ${TRACK_FROM} ON t.id = pl.track_id WHERE pl.user_id = $1 AND ${VISIBLE_SQL('t', '$1')}
      ORDER BY pl.started_at DESC LIMIT $2`, [me, Math.min(1200, limit * 4)]);
    // the same track played several times in a row is shown once, with a counter ("×3")
    const items: any[] = [];
    for (const r of rows as any[]) {
      const last = items[items.length - 1];
      if (last && last.id === r.id) { last.play_times++; continue; }
      if (items.length >= limit) break;
      items.push({ ...serializeTrack(r, me), played_at: r.played_at, listened_ms: r.listened_ms, completed: r.completed, play_id: r.play_id, play_times: 1 });
    }
    return { items };
  });
  app.delete('/api/history', { preHandler: requireUser }, async (req) => {
    await q('DELETE FROM plays WHERE user_id=$1', [uid(req)]);
    return { ok: true };
  });

  // Playback tracking (history, stats, "continue listening")
  app.post('/api/plays', { preHandler: requireUser }, async (req) => {
    const b = z.object({ track_id: z.string().max(20), context_type: z.string().max(20).nullable().optional(), context_id: z.string().max(40).nullable().optional() }).parse(req.body);
    const t = await getTrackFor(b.track_id, uid(req));
    const row = await one<{ id: number }>('INSERT INTO plays(user_id, track_id, context_type, context_id) VALUES ($1,$2,$3,$4) RETURNING id',
      [uid(req), t.id, b.context_type ?? null, b.context_id ?? null]);
    await q('UPDATE tracks SET play_count = play_count + 1 WHERE id=$1', [t.id]);
    if (b.context_type === 'playlist' && b.context_id) await q('UPDATE playlists SET play_count = play_count + 1 WHERE id=$1', [b.context_id]);
    return { play_id: row!.id };
  });
  app.patch('/api/plays/:id', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    const b = z.object({ listened_ms: z.number().int().min(0).max(4 * 3600_000), position_ms: z.number().int().min(0), completed: z.boolean().optional() }).parse(req.body);
    const r = await one(`UPDATE plays SET listened_ms = greatest(listened_ms, $3), position_ms=$4, completed = completed OR $5, updated_at=now()
      WHERE id=$1 AND user_id=$2 RETURNING id`, [Number(id), uid(req), b.listened_ms, b.position_ms, b.completed ?? false]);
    if (!r) throw notFound();
    return { ok: true };
  });
}

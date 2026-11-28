import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { serializeTrack, mediaUrl, coverUrl } from '../lib/serialize.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';
import { MOOD_IDS } from '../lib/moods.js';
import { JAMENDO_GENRES } from '../lib/catalog.js';

export default async function catalogRoutes(app: FastifyInstance) {
  // Ready-made catalog (licensed music added by the admins)
  app.get('/api/catalog', { preHandler: requireUser }, async (req) => {
    const p = z.object({
      genre: z.string().max(40).optional(), mood: z.enum(MOOD_IDS).optional(), q: z.string().max(100).optional(),
      sort: z.enum(['popular', 'new', 'random']).default('popular'), limit: z.coerce.number().min(1).max(200).default(60), offset: z.coerce.number().min(0).default(0),
    }).parse(req.query);
    const me = uid(req);
    const params: unknown[] = [me]; const where = [`t.source = 'catalog'`, `t.status = 'ready'`, `t.visibility = 'public'`];
    if (p.genre) { params.push(p.genre.toLowerCase()); where.push(`lower(t.genre) = $${params.length}`); }
    if (p.mood) { params.push(p.mood); where.push(`t.mood = $${params.length}`); }
    if (p.q) { params.push(`%${p.q.toLowerCase()}%`); where.push(`(lower(t.title) LIKE $${params.length} OR lower(t.artist) LIKE $${params.length})`); }
    const order = p.sort === 'new' ? 't.created_at DESC' : p.sort === 'random' ? 'random()' : 't.play_count DESC, t.created_at DESC';
    params.push(p.limit, p.offset);
    const rows = await q(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    return { items: rows.map((r) => serializeTrack(r, me)) };
  });

  app.get('/api/catalog/genres', { preHandler: requireUser }, async () => {
    const rows = await q<{ genre: string; n: number }>(`SELECT lower(genre) genre, count(*)::int n FROM tracks
      WHERE source='catalog' AND status='ready' AND visibility='public' AND genre IS NOT NULL GROUP BY 1 ORDER BY n DESC`);
    const titles = Object.fromEntries(JAMENDO_GENRES.map((g) => [g.tag, g.title]));
    return rows.map((r) => ({ id: r.genre, title: titles[r.genre] ?? r.genre[0].toUpperCase() + r.genre.slice(1), count: r.n }));
  });

  // Custom animated backgrounds uploaded by admins (built-in ones live in the web app)
  app.get('/api/backgrounds', async () => {
    const rows = await q('SELECT * FROM backgrounds WHERE enabled ORDER BY sort, created_at');
    return rows.map((b) => ({ id: `custom:${b.id}`, title: b.title, kind: b.kind, url: mediaUrl('c', b.file_key), poster: coverUrl(b.poster_key) }));
  });
}

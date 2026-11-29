import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { serializeTrack, mediaUrl, coverUrl } from '../lib/serialize.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';
import { MOOD_IDS, moodSql, moodInput } from '../lib/moods.js';
import { serializeBg, saveBackground, deleteBackground } from '../lib/backgrounds.js';
import { one } from '../db/index.js';
import { badRequest, notFound } from '../lib/errors.js';

const MAX_PERSONAL_BGS = 5;
import { JAMENDO_GENRES } from '../lib/catalog.js';

export default async function catalogRoutes(app: FastifyInstance) {
  // Ready-made catalog (licensed music added by the admins)
  app.get('/api/catalog', { preHandler: requireUser }, async (req) => {
    const p = z.object({
      genre: z.string().max(40).optional(), mood: moodInput.optional(), q: z.string().max(100).optional(),
      source: z.enum(['all', 'licensed', 'shared']).default('all'),
      sort: z.enum(['popular', 'new', 'random']).default('popular'), limit: z.coerce.number().min(1).max(200).default(60), offset: z.coerce.number().min(0).default(0),
    }).parse(req.query);
    const me = uid(req);
    const params: unknown[] = [me]; const src = p.source === 'licensed' ? `t.source = 'catalog'` : p.source === 'shared' ? `t.source IN ('soundcloud_embed','tiktok_embed')` : `t.source IN ('catalog','soundcloud_embed','tiktok_embed')`;
    const where = [src, `t.status = 'ready'`, `t.visibility = 'public'`, `NOT u.is_banned`];
    if (p.genre) { params.push(p.genre.toLowerCase()); where.push(`lower(t.genre) = $${params.length}`); }
    if (p.mood) { params.push(p.mood); where.push(moodSql('t', `$${params.length}`)); }
    if (p.q) { params.push(`%${p.q.toLowerCase()}%`); where.push(`(lower(t.title) LIKE $${params.length} OR lower(t.artist) LIKE $${params.length})`); }
    const order = p.sort === 'new' ? 'x.created_at DESC' : p.sort === 'random' ? 'random()' : 'x.play_count DESC, x.created_at DESC';
    params.push(p.limit, p.offset);
    // the same link shared by several people shows up once (the earliest share)
    const rows = await q(`SELECT * FROM (SELECT DISTINCT ON (coalesce(t.source_url, t.id::text)) ${TRACK_COLS} FROM ${TRACK_FROM}
      WHERE ${where.join(' AND ')} ORDER BY coalesce(t.source_url, t.id::text), t.created_at) x
      ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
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
    const rows = await q('SELECT * FROM backgrounds WHERE enabled AND owner_id IS NULL ORDER BY sort, created_at');
    return rows.map(serializeBg);
  });

  // Personal backgrounds: your own video or picture, visible only to you (sound is removed)
  app.get('/api/me/backgrounds', { preHandler: requireUser }, async (req) =>
    (await q('SELECT * FROM backgrounds WHERE owner_id=$1 ORDER BY created_at DESC', [uid(req)])).map(serializeBg));
  app.post('/api/me/backgrounds', { preHandler: requireUser, config: { rateLimit: { max: 6, timeWindow: '10 minutes' } } }, async (req) => {
    const me = uid(req);
    const n = await one<{ n: number }>('SELECT count(*)::int n FROM backgrounds WHERE owner_id=$1', [me]);
    if ((n?.n ?? 0) >= MAX_PERSONAL_BGS) throw badRequest(`Можно хранить до ${MAX_PERSONAL_BGS} своих фонов — удалите один из старых`);
    let buf: Buffer | null = null; let title = 'Мой фон';
    for await (const part of req.parts({ limits: { fileSize: 60 * 1024 * 1024, files: 1 } })) {
      if (part.type === 'file') { buf = await part.toBuffer(); if (part.file.truncated) throw badRequest('Файл больше 60 МБ'); title = (part.filename || title).replace(/\.[^.]+$/, '').slice(0, 40) || title; }
    }
    if (!buf) throw badRequest('Файл не передан');
    const id = await saveBackground(buf, title, me);
    return serializeBg(await one('SELECT * FROM backgrounds WHERE id=$1', [id]));
  });
  app.delete('/api/me/backgrounds/:id', { preHandler: requireUser }, async (req) => {
    const id = String((req.params as any).id).replace(/^custom:/, '');
    if (!(await deleteBackground(id, uid(req)))) throw notFound('Фон не найден');
    return { ok: true };
  });
}

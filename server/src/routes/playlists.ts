import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q, tx } from '../db/index.js';
import { requireUser, optionalUser, uid } from '../lib/auth.js';
import { getPlaylistFor, getOwnPlaylist, getTrackFor, canSave, VISIBLE_SQL } from '../lib/access.js';
import { serializePlaylist, serializeTrack } from '../lib/serialize.js';
import { badRequest, forbidden } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';
import { MOOD_IDS, moodInput } from '../lib/moods.js';
import { saveImage } from '../lib/images.js';
import { storage } from '../lib/storage/index.js';
import { scheduleCollage } from '../jobs/collage.js';
import { readImagePart } from './upload.js';
import { PLAYLIST_COLS } from './me.js';

export async function loadPlaylist(id: string, viewer: number | null) {
  const p = await getPlaylistFor(id, viewer);
  const full = await one(`SELECT ${PLAYLIST_COLS} FROM playlists p JOIN users u ON u.id = p.owner_id WHERE p.id=$1`, [p.id]);
  // only tracks the viewer is allowed to see (a public playlist may contain the owner's private tracks)
  const tracks = await q(`SELECT ${TRACK_COLS}, pt.position, pt.id AS pt_id, pt.added_at FROM playlist_tracks pt JOIN ${TRACK_FROM} ON t.id = pt.track_id
    WHERE pt.playlist_id = $2 AND ${VISIBLE_SQL('t', '$1')} ORDER BY pt.position, pt.id`, [viewer ?? -1, p.id]);
  return { ...serializePlaylist(full, viewer), tracks: tracks.map((t) => serializeTrack(t, viewer)) };
}

const meta = z.object({
  title: z.string().trim().min(1, 'Введите название').max(100),
  description: z.string().trim().max(1000).nullable().optional(),
  visibility: z.enum(['private', 'unlisted', 'public']).default('private'),
  kind: z.enum(['playlist', 'collection']).default('playlist'),
  mood: moodInput.nullable().optional(),
});

export default async function playlistRoutes(app: FastifyInstance) {
  app.get('/api/playlists', { preHandler: requireUser }, async (req) => {
    const { kind } = z.object({ kind: z.enum(['playlist', 'collection', 'all']).default('all') }).parse(req.query);
    const rows = await q(`SELECT ${PLAYLIST_COLS} FROM playlists p JOIN users u ON u.id = p.owner_id WHERE p.owner_id=$1 ${kind !== 'all' ? 'AND p.kind=$2' : ''}
      ORDER BY p.updated_at DESC`, kind !== 'all' ? [uid(req), kind] : [uid(req)]);
    return { items: rows.map((r) => serializePlaylist(r, uid(req))) };
  });

  app.post('/api/playlists', { preHandler: requireUser }, async (req, reply) => {
    const b = meta.parse(req.body);
    const count = await one<{ n: number }>('SELECT count(*)::int n FROM playlists WHERE owner_id=$1', [uid(req)]);
    if ((count?.n ?? 0) >= 500) throw badRequest('Достигнут лимит плей-листов (500)');
    const id = newId();
    await q('INSERT INTO playlists(id, owner_id, title, description, visibility, kind, mood) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, uid(req), b.title, b.description || null, b.visibility, b.kind, b.mood ?? null]);
    const body = (req.body ?? {}) as { track_ids?: unknown };
    if (Array.isArray(body.track_ids) && body.track_ids.length) await addTracks(id, uid(req), z.array(z.string().max(20)).max(500).parse(body.track_ids));
    reply.status(201);
    return loadPlaylist(id, uid(req));
  });

  app.get('/api/playlists/:id', { preHandler: optionalUser }, async (req) => {
    const { id } = req.params as { id: string };
    return loadPlaylist(id, req.user?.id ?? null);
  });

  app.patch('/api/playlists/:id', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    await getOwnPlaylist(id, uid(req));
    const b = meta.partial().parse(req.body);
    const sets: string[] = []; const vals: unknown[] = [id];
    for (const [k, v] of Object.entries(b)) { if (v === undefined) continue; vals.push(v === '' ? null : v); sets.push(`${k}=$${vals.length}`); }
    if (sets.length) await q(`UPDATE playlists SET ${sets.join(', ')}, updated_at=now() WHERE id=$1`, vals);
    return loadPlaylist(id, uid(req));
  });

  app.delete('/api/playlists/:id', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    const p = await getOwnPlaylist(id, uid(req));
    await q('DELETE FROM playlists WHERE id=$1', [id]);
    for (const k of [p.cover_key, p.collage_key]) if (k) await storage.delete(k).catch(() => {});
    return { ok: true };
  });

  app.post('/api/playlists/:id/cover', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    const p = await getOwnPlaylist(id, uid(req));
    const buf = await readImagePart(req);
    const key = `playlists/${id}-${Date.now().toString(36)}.webp`;
    await saveImage(key, buf);
    await q('UPDATE playlists SET cover_key=$2, updated_at=now() WHERE id=$1', [id, key]);
    if (p.cover_key) await storage.delete(p.cover_key).catch(() => {});
    return loadPlaylist(id, uid(req));
  });
  // Remove custom cover -> falls back to the auto-generated collage
  app.delete('/api/playlists/:id/cover', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    const p = await getOwnPlaylist(id, uid(req));
    await q('UPDATE playlists SET cover_key=NULL, updated_at=now() WHERE id=$1', [id]);
    if (p.cover_key) await storage.delete(p.cover_key).catch(() => {});
    await scheduleCollage(id);
    return loadPlaylist(id, uid(req));
  });
  // Explicitly (re)build the collage now
  app.post('/api/playlists/:id/collage', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    await getOwnPlaylist(id, uid(req));
    const { buildPlaylistCollage } = await import('../jobs/collage.js');
    await q('UPDATE playlists SET collage_sig=NULL WHERE id=$1', [id]);
    await buildPlaylistCollage(id);
    return loadPlaylist(id, uid(req));
  });

  app.post('/api/playlists/:id/tracks', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    await getOwnPlaylist(id, uid(req));
    const { track_ids } = z.object({ track_ids: z.array(z.string().max(20)).min(1).max(500) }).parse(req.body);
    const added = await addTracks(id, uid(req), track_ids);
    return { added, playlist: await loadPlaylist(id, uid(req)) };
  });

  app.delete('/api/playlists/:id/tracks/:entryId', { preHandler: requireUser }, async (req) => {
    const { id, entryId } = req.params as { id: string; entryId: string };
    await getOwnPlaylist(id, uid(req));
    await q('DELETE FROM playlist_tracks WHERE playlist_id=$1 AND id=$2', [id, Number(entryId)]);
    await q('UPDATE playlists SET updated_at=now() WHERE id=$1', [id]);
    await scheduleCollage(id);
    return loadPlaylist(id, uid(req));
  });

  // Reorder: full list of entry ids in the new order
  app.put('/api/playlists/:id/order', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    await getOwnPlaylist(id, uid(req));
    const { entry_ids } = z.object({ entry_ids: z.array(z.number().int()).max(5000) }).parse(req.body);
    await tx(async (c) => {
      const existing = (await c.query('SELECT id FROM playlist_tracks WHERE playlist_id=$1', [id])).rows.map((r) => Number(r.id));
      const set = new Set(existing);
      if (entry_ids.length !== existing.length || !entry_ids.every((e) => set.has(e))) throw badRequest('Список треков устарел — обновите страницу');
      await c.query(`UPDATE playlist_tracks pt SET position = x.ord FROM unnest($2::bigint[]) WITH ORDINALITY AS x(id, ord)
        WHERE pt.id = x.id AND pt.playlist_id = $1`, [id, entry_ids]);
      await c.query('UPDATE playlists SET updated_at=now() WHERE id=$1', [id]);
    });
    await scheduleCollage(id);
    return loadPlaylist(id, uid(req));
  });

  // Save a copy of someone's public playlist (only tracks their owners allow saving)
  app.post('/api/playlists/:id/copy', { preHandler: requireUser }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const src = await loadPlaylist(id, uid(req));
    const ids = src.tracks.filter((t) => t.can_save && t.status === 'ready').map((t) => t.id);
    const nid = newId();
    await q(`INSERT INTO playlists(id, owner_id, title, description, visibility, kind) VALUES ($1,$2,$3,$4,'private','playlist')`,
      [nid, uid(req), src.title.slice(0, 100), src.description]);
    if (ids.length) await addTracks(nid, uid(req), ids);
    reply.status(201);
    return loadPlaylist(nid, uid(req));
  });
}

export async function addTracks(playlistId: string, me: number, ids: string[]) {
  let added = 0;
  for (const tid of [...new Set(ids)]) {
    const t = await getTrackFor(tid, me);
    if (!canSave(t, me)) throw forbidden(`«${t.title}»: владелец не разрешил добавлять композицию в плей-листы`);
    const dup = await one('SELECT 1 FROM playlist_tracks WHERE playlist_id=$1 AND track_id=$2', [playlistId, tid]);
    if (dup) continue;
    await q(`INSERT INTO playlist_tracks(playlist_id, track_id, position) VALUES ($1,$2,(SELECT coalesce(max(position),0)+1 FROM playlist_tracks WHERE playlist_id=$1))`, [playlistId, tid]);
    added++;
  }
  await q('UPDATE playlists SET updated_at=now() WHERE id=$1', [playlistId]);
  if (added) await scheduleCollage(playlistId);
  return added;
}

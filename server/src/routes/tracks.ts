import { soundCloudSearchEnabled, relatedSoundCloud, scIdFromWidget } from '../lib/soundcloud-api.js';
import { saveSoundCloudFromApi } from './upload.js';
import { catalogOwnerId } from '../lib/catalog.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db/index.js';
import { requireUser, optionalUser, uid } from '../lib/auth.js';
import { getTrackFor, getOwnTrack, canSave, VISIBLE_SQL, type TrackRow } from '../lib/access.js';
import { serializeTrack } from '../lib/serialize.js';
import { badRequest, forbidden } from '../lib/errors.js';
import { storage } from '../lib/storage/index.js';
import { lyricsFor } from '../lib/lyrics.js';
import { parseLrc, lrcToPlain } from '../lib/lrc.js';
import { MOOD_IDS, moodInput } from '../lib/moods.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';
import { readImagePart } from './upload.js';
import { saveImage } from '../lib/images.js';
import { scheduleCollage } from '../jobs/collage.js';

export async function loadTrackFull(id: string, viewer: number | null) {
  const t = await getTrackFor(id, viewer);
  const row = await one(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.id = $2`, [viewer ?? -1, t.id]);
  return serializeTrack(row, viewer);
}

async function refreshCollagesFor(trackId: string) {
  const pls = await q<{ playlist_id: string }>('SELECT DISTINCT playlist_id FROM playlist_tracks WHERE track_id=$1', [trackId]);
  for (const p of pls) await scheduleCollage(p.playlist_id);
}

export default async function trackRoutes(app: FastifyInstance) {
  app.get('/api/tracks/:id', { preHandler: optionalUser }, async (req) => {
    const { id } = req.params as { id: string };
    return loadTrackFull(id, req.user?.id ?? null);
  });

  app.patch('/api/tracks/:id', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    const t = await getOwnTrack(id, uid(req));
    const b = z.object({
      title: z.string().trim().min(1).max(200), artist: z.string().trim().min(1).max(200),
      album: z.string().trim().max(200).nullable(), genre: z.string().trim().max(60).nullable(),
      mood: moodInput.nullable(), visibility: z.enum(['private', 'unlisted', 'public']), allow_save: z.boolean(),
      rights_note: z.string().max(500).nullable(),
    }).partial().parse(req.body);
    if (t.source === 'tiktok_embed' && b.visibility && b.visibility !== 'private') throw badRequest('Ссылки TikTok остаются приватными закладками');
    const sets: string[] = []; const vals: unknown[] = [id];
    for (const [k, v] of Object.entries(b)) { vals.push(v === '' ? null : v); sets.push(`${k}=$${vals.length}`); }
    if (sets.length) await q(`UPDATE tracks SET ${sets.join(', ')}, updated_at=now() WHERE id=$1`, vals);
    return loadTrackFull(id, uid(req));
  });

  app.delete('/api/tracks/:id', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    const t = await getOwnTrack(id, uid(req));
    await removeTrack(t);
    return { ok: true };
  });

  app.post('/api/tracks/:id/cover', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    const t = await getOwnTrack(id, uid(req));
    const buf = await readImagePart(req);
    const key = `covers/${id}-${Date.now().toString(36)}.webp`;
    await saveImage(key, buf);
    await q('UPDATE tracks SET cover_key=$2, updated_at=now() WHERE id=$1', [id, key]);
    if (t.cover_key) await storage.delete(t.cover_key).catch(() => {});
    await refreshCollagesFor(id);
    return loadTrackFull(id, uid(req));
  });

  // Lyrics: the owner's own text first, otherwise LRCLIB (open lyrics database), cached per track.
  app.get('/api/tracks/:id/lyrics', { preHandler: optionalUser }, async (req) => {
    const { id } = req.params as { id: string };
    const t = await getTrackFor(id, req.user?.id ?? null);
    const can_edit = req.user?.id === t.owner_id;
    if (t.lyrics || t.lyrics_synced) return { plain: t.lyrics, synced: t.lyrics_synced, can_edit, source: 'owner' };
    const ext = await lyricsFor(t as any);
    return { plain: ext?.plain ?? null, synced: ext?.synced ?? null, can_edit, source: ext ? 'lrclib' : null };
  });
  app.put('/api/tracks/:id/lyrics', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    await getOwnTrack(id, uid(req));
    const { text } = z.object({ text: z.string().max(20000) }).parse(req.body);
    const trimmed = text.trim();
    const synced = trimmed ? parseLrc(trimmed) : null;
    const plain = synced ? lrcToPlain(synced) : trimmed || null;
    await q('UPDATE tracks SET lyrics=$2, lyrics_synced=$3, updated_at=now() WHERE id=$1', [id, plain, synced ? JSON.stringify(synced) : null]);
    return { plain, synced, can_edit: true };
  });

  app.post('/api/tracks/:id/favorite', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    await getTrackFor(id, uid(req));
    await q('INSERT INTO favorites(user_id, track_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [uid(req), id]);
    return { is_favorite: true };
  });
  app.delete('/api/tracks/:id/favorite', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    await q('DELETE FROM favorites WHERE user_id=$1 AND track_id=$2', [uid(req), id]);
    return { is_favorite: false };
  });

  // Add someone's public track to my library (by reference — no file copy)
  app.post('/api/tracks/:id/library', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    const t = await getTrackFor(id, uid(req));
    if (!canSave(t, uid(req))) throw forbidden('Владелец не разрешил добавлять эту композицию в чужие библиотеки');
    await q('INSERT INTO library_items(user_id, track_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [uid(req), id]);
    return { in_library: true };
  });
  app.delete('/api/tracks/:id/library', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    const t = await one<TrackRow>('SELECT * FROM tracks WHERE id=$1', [id]);
    if (t?.owner_id === uid(req)) throw badRequest('Свою композицию можно только удалить целиком');
    await q('DELETE FROM library_items WHERE user_id=$1 AND track_id=$2', [uid(req), id]);
    return { in_library: false };
  });

  app.post('/api/tracks/:id/report', { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { id } = req.params as { id: string };
    await getTrackFor(id, uid(req));
    const { reason } = z.object({ reason: z.string().trim().min(3).max(1000) }).parse(req.body);
    await q(`INSERT INTO reports(reporter_id, target_type, target_id, reason) VALUES ($1,'track',$2,$3)`, [uid(req), id, reason]);
    return { ok: true };
  });

  // Radio Mode / Smart Queue: continue from the current track using the accessible library
  app.get('/api/radio', { preHandler: requireUser }, async (req) => {
    const { seed, exclude, limit } = z.object({ seed: z.string().max(20), exclude: z.string().max(4000).optional(), limit: z.coerce.number().min(1).max(50).default(15) }).parse(req.query);
    const me = uid(req);
    const s = await getTrackFor(seed, me);
    const ex = (exclude ?? '').split(',').filter(Boolean).slice(0, 300);
    const rows = await q(`SELECT ${TRACK_COLS},
        ( CASE WHEN lower(t.artist) = lower($2) THEN 3 ELSE 0 END
        + CASE WHEN t.mood IS NOT NULL AND t.mood = $3 THEN 2.5 ELSE 0 END
        + CASE WHEN t.genre IS NOT NULL AND lower(t.genre) = lower($4) THEN 2 ELSE 0 END
        + least(3, (SELECT count(*) FROM playlist_tracks a JOIN playlist_tracks b ON a.playlist_id = b.playlist_id WHERE a.track_id = $5 AND b.track_id = t.id)) * 1.5
        + CASE WHEN EXISTS (SELECT 1 FROM favorites f WHERE f.user_id=$1 AND f.track_id=t.id) THEN 1.5 ELSE 0 END
        + CASE WHEN EXISTS (SELECT 1 FROM library_items l WHERE l.user_id=$1 AND l.track_id=t.id) THEN 1 ELSE 0 END
        - CASE WHEN EXISTS (SELECT 1 FROM plays p WHERE p.user_id=$1 AND p.track_id=t.id AND p.started_at > now() - interval '2 hours') THEN 2 ELSE 0 END
        + ln(1 + t.play_count) * 0.3 + random() * 1.5 ) AS score
      FROM ${TRACK_FROM}
      WHERE t.id <> $5 AND NOT (t.id = ANY($6::text[])) AND (t.kind='audio' OR t.source='soundcloud_embed') AND t.status='ready' AND ${VISIBLE_SQL('t', '$1')}
        AND (t.visibility = 'public' OR t.owner_id = $1 OR EXISTS (SELECT 1 FROM library_items l WHERE l.user_id=$1 AND l.track_id=t.id))
        AND coalesce((t.embed->>'preview_only')::boolean, false) = false
      ORDER BY score DESC LIMIT $7`, [me, s.artist, s.mood, s.genre ?? '', s.id, ex, limit]);
    // after a SoundCloud track: start with what SoundCloud itself considers similar
    let related: any[] = [];
    const scId = s.source === 'soundcloud_embed' ? scIdFromWidget(s.embed?.widget_url) : null;
    if (scId && soundCloudSearchEnabled()) {
      try {
        const owner = await catalogOwnerId();
        const exSet = new Set(ex);
        for (const r of (await relatedSoundCloud(scId, 20)).slice(0, 8)) {
          const t = await saveSoundCloudFromApi(owner, String(r.id), false, fetch, r).catch(() => null);
          if (t && t.id !== s.id && !exSet.has(t.id)) { related.push(t); exSet.add(t.id); }
        }
        if (related.length) related = await q(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.id = ANY($2::text[])`, [me, related.map((t) => t.id)])
          .then((rs) => related.map((t) => rs.find((x: any) => x.id === t.id)).filter(Boolean));
      } catch (e: any) { req.log.warn({ err: e.message }, 'soundcloud related failed'); }
    }
    const seen = new Set(related.map((t) => t.id));
    // related and library picks interleaved: 2 similar from SoundCloud, then 1 from Rubato
    const out: any[] = []; const rest = rows.filter((r: any) => !seen.has(r.id));
    while ((related.length || rest.length) && out.length < limit) {
      for (let i = 0; i < 2 && related.length; i++) out.push(related.shift());
      if (rest.length) out.push(rest.shift());
    }
    return out.map((r) => serializeTrack(r, me));
  });
}

export async function removeTrack(t: TrackRow) {
  await q(`UPDATE tracks SET status='removed', audio_key=NULL, cover_key=NULL, updated_at=now() WHERE id=$1`, [t.id]);
  await q('DELETE FROM library_items WHERE track_id=$1', [t.id]);
  await q('DELETE FROM favorites WHERE track_id=$1', [t.id]);
  const pls = await q<{ playlist_id: string }>('DELETE FROM playlist_tracks WHERE track_id=$1 RETURNING playlist_id', [t.id]);
  for (const p of new Set(pls.map((x) => x.playlist_id))) await scheduleCollage(p);
  if (t.size_bytes) await q('UPDATE users SET storage_bytes = greatest(0, storage_bytes - $2) WHERE id=$1', [t.owner_id, t.size_bytes]);
  if (t.audio_key) await storage.delete(t.audio_key).catch(() => {});
  if (t.cover_key) await storage.delete(t.cover_key).catch(() => {});
}

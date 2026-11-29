import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { badRequest, forbidden, HttpError } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { storage } from '../lib/storage/index.js';
import { saveImage } from '../lib/images.js';
import { enqueue } from '../jobs/queue.js';
import { getSettings } from '../lib/settings.js';
import { serializeTrack } from '../lib/serialize.js';
import { fetchTikTokMeta, isTikTokUrl, TIKTOK_EXPLANATION } from '../lib/tiktok.js';
import { fetchSoundCloudMeta, extractSoundCloudUrl } from '../lib/soundcloud.js';
import { MOOD_IDS, moodInput } from '../lib/moods.js';
import { linkVisibility, type TrackRow } from '../lib/access.js';
import { tiktokSoundQuery } from '../lib/tiktok.js';
import { soundCloudSearchEnabled, searchSoundCloud, getSoundCloudTrack, toResult, type ScApiTrack } from '../lib/soundcloud-api.js';
import { logError } from '../lib/log.js';

const MAX_IMAGE = 8 * 1024 * 1024;
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|flac|ogg|oga|opus|weba|aiff?|wma|amr|caf)$/i;
const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|3gp)$/i;

export async function readImagePart(req: FastifyRequest): Promise<Buffer> {
  const part = await req.file({ limits: { fileSize: MAX_IMAGE } });
  if (!part) throw badRequest('Файл изображения не передан');
  const buf = await part.toBuffer();
  if (part.file.truncated) throw new HttpError(413, 'Изображение слишком большое (максимум 8 МБ)', 'too_large');
  return buf;
}

export function titleFromFilename(name: string) {
  const base = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  const m = base.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return m ? { artist: m[1].trim().slice(0, 200), title: m[2].trim().slice(0, 200) } : { title: base.slice(0, 200) || 'Без названия' };
}

export async function checkQuota(userId: number, incomingBytes: number) {
  const s = await getSettings();
  if (s.uploads_enabled === false) throw forbidden('Загрузка временно отключена администратором');
  const quota = Number(s.user_quota_mb ?? 2048) * 1024 * 1024;
  const u = await one<{ storage_bytes: number }>('SELECT storage_bytes FROM users WHERE id=$1', [userId]);
  if (Number(u?.storage_bytes ?? 0) + incomingBytes > quota) throw forbidden(`Превышен лимит хранилища (${s.user_quota_mb} МБ). Удалите ненужные композиции.`);
  const maxMb = Math.min(config.MAX_UPLOAD_MB, Number(s.max_upload_mb ?? config.MAX_UPLOAD_MB));
  if (incomingBytes > maxMb * 1024 * 1024) throw new HttpError(413, `Файл слишком большой (максимум ${maxMb} МБ)`, 'too_large');
}

/** Creates a track row + stores the original in `incoming/` + enqueues FFmpeg processing. */
export async function createUploadedTrack(o: {
  ownerId: number; filePath: string; originalName: string; source: TrackRow['source'];
  title?: string; artist?: string; album?: string; mood?: string | null; visibility?: TrackRow['visibility'];
  allowSave?: boolean; rightsConfirmed: boolean; coverBuf?: Buffer | null; notifyChatId?: number; playlistId?: string; tgFileId?: string;
  genre?: string | null;
  license?: { name: string; url?: string | null; attribution?: string | null; provider?: string; externalId?: string; sourceUrl?: string | null };
}) {
  const id = newId();
  const guess = titleFromFilename(o.originalName);
  const title = o.title?.trim() || guess.title;
  const artist = o.artist?.trim() || guess.artist || 'Неизвестный исполнитель';
  let coverKey: string | null = null;
  if (o.coverBuf?.length) coverKey = (await saveImage(`covers/${id}.webp`, o.coverBuf)).key;
  const incomingKey = `incoming/${id}`;
  await storage.put(incomingKey, o.filePath, 'application/octet-stream');
  await q(`INSERT INTO tracks(id, owner_id, title, artist, album, mood, cover_key, original_name, source, visibility, allow_save, rights_confirmed, status, tg_file_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'processing',$13)`,
    [id, o.ownerId, title, artist, o.album?.trim() || null, o.mood ?? null, coverKey, o.originalName.slice(0, 255), o.source,
      o.visibility ?? 'private', o.allowSave ?? true, o.rightsConfirmed, o.tgFileId ?? null]);
  if (o.genre || o.license) {
    await q(`UPDATE tracks SET genre=$2, license_name=$3, license_url=$4, attribution=$5, external_provider=$6, external_id=$7, source_url=coalesce($8, source_url) WHERE id=$1`,
      [id, o.genre?.slice(0, 60) ?? null, o.license?.name ?? null, o.license?.url ?? null, o.license?.attribution ?? null,
        o.license?.provider ?? null, o.license?.externalId ?? null, o.license?.sourceUrl ?? null]);
  }
  await q('INSERT INTO library_items(user_id, track_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [o.ownerId, id]);
  if (o.playlistId) {
    const pl = await one('SELECT id FROM playlists WHERE id=$1 AND owner_id=$2', [o.playlistId, o.ownerId]);
    if (pl) await q(`INSERT INTO playlist_tracks(playlist_id, track_id, position) VALUES ($1,$2,(SELECT coalesce(max(position),0)+1 FROM playlist_tracks WHERE playlist_id=$1))`, [o.playlistId, id]);
  }
  await enqueue('process_audio', {
    trackId: id, incomingKey, originalName: o.originalName, userTitle: !!o.title?.trim(), userArtist: !!o.artist?.trim(),
    notifyChatId: o.notifyChatId, fromVideo: o.source.includes('video'),
  }, { userId: o.ownerId, trackId: id });
  return id;
}

export default async function uploadRoutes(app: FastifyInstance) {
  // multipart: file (audio/video) [+ cover image] + fields
  app.post('/api/upload', { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const me = uid(req);
    await checkQuota(me, 0);
    const tmpDir = path.join(config.TMP_DIR, 'up');
    await fsp.mkdir(tmpDir, { recursive: true });
    const tmp = path.join(tmpDir, `${me}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const fields: Record<string, string> = {};
    let fileName = ''; let fileMime = ''; let coverBuf: Buffer | null = null; let gotFile = false;
    try {
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (part.fieldname === 'cover') {
            coverBuf = await part.toBuffer();
            if (part.file.truncated || coverBuf.length > MAX_IMAGE) throw new HttpError(413, 'Обложка слишком большая (максимум 8 МБ)', 'too_large');
          } else if (part.fieldname === 'file') {
            fileName = part.filename || 'audio'; fileMime = part.mimetype;
            await pipeline(part.file, fs.createWriteStream(tmp));
            if (part.file.truncated) throw new HttpError(413, `Файл слишком большой (максимум ${config.MAX_UPLOAD_MB} МБ)`, 'too_large');
            gotFile = true;
          } else { part.file.resume(); }
        } else fields[part.fieldname] = String(part.value ?? '');
      }
      if (!gotFile) throw badRequest('Выберите аудио- или видеофайл');
      const f = z.object({
        title: z.string().max(200).optional(), artist: z.string().max(200).optional(), album: z.string().max(200).optional(),
        mood: moodInput.optional().or(z.literal('').transform(() => undefined)),
        visibility: z.enum(['private', 'unlisted', 'public']).default('private'),
        allow_save: z.enum(['true', 'false']).default('true'),
        rights_confirmed: z.literal('true', { message: 'Подтвердите, что у вас есть права на этот файл' }),
        playlist_id: z.string().max(20).optional(),
      }).parse(fields);
      const s = await getSettings();
      if (f.visibility === 'public' && s.public_uploads_enabled === false) throw forbidden('Публичные загрузки отключены администратором');
      const size = (await fsp.stat(tmp)).size;
      if (size < 1024) throw badRequest('Файл пустой или повреждён');
      await checkQuota(me, size);
      const isVideo = fileMime.startsWith('video/') || VIDEO_EXT.test(fileName);
      if (!isVideo && !fileMime.startsWith('audio/') && !AUDIO_EXT.test(fileName) && fileMime !== 'application/octet-stream') {
        throw badRequest('Поддерживаются аудио (MP3, M4A, AAC, WAV, FLAC, OGG, OPUS) и видео (MP4, MOV, WEBM, MKV)');
      }
      const id = await createUploadedTrack({
        ownerId: me, filePath: tmp, originalName: fileName, source: isVideo ? 'video_upload' : 'upload',
        title: f.title, artist: f.artist, album: f.album, mood: f.mood ?? null, visibility: f.visibility,
        allowSave: f.allow_save === 'true', rightsConfirmed: true, coverBuf, playlistId: f.playlist_id,
      });
      const t = await one<TrackRow>('SELECT * FROM tracks WHERE id=$1', [id]);
      reply.status(201);
      return serializeTrack(t!, me);
    } catch (e) {
      if (!(e instanceof HttpError) && !(e instanceof z.ZodError)) await logError('upload', e, { fileName }, me);
      throw e;
    } finally {
      await fsp.rm(tmp, { force: true }).catch(() => {});
    }
  });

  // TikTok: official oEmbed metadata only
  app.post('/api/tiktok/resolve', { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { url } = z.object({ url: z.string().url().max(500) }).parse(req.body);
    if (!isTikTokUrl(url)) throw badRequest('Это не ссылка на TikTok');
    try {
      const meta = await fetchTikTokMeta(url);
      return { ok: true, meta, can_extract_audio: false, explanation: TIKTOK_EXPLANATION, can_embed: !!meta.embedUrl };
    } catch (e: any) {
      return { ok: false, meta: null, can_extract_audio: false, can_embed: false,
        explanation: `Не удалось получить данные видео (${e.message}). Возможно, оно приватное или удалено. ${TIKTOK_EXPLANATION}` };
    }
  });

  // SoundCloud: preview a link (official oEmbed)
  app.post('/api/soundcloud/resolve', { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { url } = z.object({ url: z.string().max(500) }).parse(req.body);
    const link = extractSoundCloudUrl(url);
    if (!link) throw badRequest('Это не ссылка на SoundCloud');
    try { return { ok: true, meta: await fetchSoundCloudMeta(link) }; }
    catch (e: any) { return { ok: false, meta: null, explanation: `Не удалось открыть трек: ${e.message}.` }; }
  });
  // SoundCloud: save to the library; it plays inside the app through the official SoundCloud widget
  // Search all of SoundCloud (official API; enabled when the server has SoundCloud app credentials)
  app.get('/api/soundcloud/search', { preHandler: requireUser, config: { rateLimit: { max: 40, timeWindow: '1 minute' } } }, async (req) => {
    const p = z.object({ q: z.string().trim().min(1).max(100), offset: z.coerce.number().int().min(0).max(1000).default(0) }).parse(req.query);
    if (!soundCloudSearchEnabled()) return { enabled: false, items: [] };
    try {
      const items = await searchSoundCloud(p.q, 20, p.offset);
      // tracks already in Rubato: the app plays/adds them directly and hides duplicates of its own results
      const ids = items.map((i) => i.sc_id), widgets = items.map((i) => i.widget_url);
      const known = ids.length ? await q<{ id: string; external_id: string | null; w: string | null }>(`SELECT t.id, t.external_id, t.embed->>'widget_url' w FROM tracks t
        WHERE t.source='soundcloud_embed' AND t.status <> 'removed' AND (t.visibility='public' OR t.owner_id=$1)
          AND (t.external_id = ANY($2::text[]) OR t.embed->>'widget_url' = ANY($3::text[]))`, [uid(req), ids, widgets]) : [];
      // the same song re-uploaded by several people shows once (the best-ranked upload)
      const norm = (t: string) => t.toLowerCase().replace(/\s*[([](official|audio|video|lyrics|клип|премьера)[^)\]]*[)\]]/gi, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const seen = new Set<string>();
      return { enabled: true, items: items.filter((i) => { const k = norm(i.title); if (!k || seen.has(k)) return false; seen.add(k); return true; })
        .map((i) => ({ ...i, track_id: known.find((k) => k.external_id === i.sc_id || k.w === i.widget_url)?.id ?? null })) };
    }
    catch (e: any) { req.log.warn({ err: e.message }, 'soundcloud search failed'); throw badRequest(e.message); }
  });
  // Play / save a track picked from SoundCloud search
  app.post('/api/soundcloud/pick', { preHandler: requireUser }, async (req) => {
    const b = z.object({ sc_id: z.string().max(20), save: z.boolean().default(false) }).parse(req.body);
    if (!soundCloudSearchEnabled()) throw badRequest('Поиск по SoundCloud не подключён');
    return serializeTrack(await saveSoundCloudFromApi(uid(req), b.sc_id, b.save), uid(req));
  });

  app.post('/api/soundcloud/save', { preHandler: requireUser }, async (req, reply) => {
    const b = z.object({ url: z.string().max(500) }).parse(req.body);
    const link = extractSoundCloudUrl(b.url);
    if (!link) throw badRequest('Это не ссылка на SoundCloud');
    reply.status(201);
    return serializeTrack((await saveSoundCloudTrack(uid(req), link))!, uid(req));
  });

  // TikTok link → find the same sound on SoundCloud (played as a normal track in our player)
  app.post('/api/tiktok/sound', { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const b = z.object({ url: z.string().url().max(500) }).parse(req.body);
    if (!isTikTokUrl(b.url)) throw badRequest('Это не ссылка на TikTok');
    let meta;
    try { meta = await fetchTikTokMeta(b.url); } catch (e: any) { throw badRequest(`TikTok не вернул данные: ${e.message}`); }
    const query = tiktokSoundQuery(meta);
    const items = query && soundCloudSearchEnabled() ? await searchSoundCloud(query, 8).catch(() => []) : [];
    return { title: meta.title, author: meta.author, thumbnail: meta.thumbnail ?? null, sound: meta.musicTitle ?? null, query, items: items.slice(0, 6) };
  });

  // Save a TikTok link as an embedded entry (played via TikTok's official player)
  app.post('/api/tiktok/save', { preHandler: requireUser }, async (req, reply) => {
    const b = z.object({ url: z.string().url().max(500), title: z.string().max(200).optional(), artist: z.string().max(200).optional() }).parse(req.body);
    if (!isTikTokUrl(b.url)) throw badRequest('Это не ссылка на TikTok');
    let meta;
    try { meta = await fetchTikTokMeta(b.url); } catch (e: any) { throw badRequest(`TikTok не вернул данные: ${e.message}`); }
    if (!meta.embedUrl) throw badRequest('Для этого видео TikTok не предоставляет встроенный плеер');
    const me = uid(req);
    const id = newId();
    let coverKey: string | null = null;
    if (meta.thumbnail) {
      try {
        const r = await fetch(meta.thumbnail, { signal: AbortSignal.timeout(8000) });
        if (r.ok) coverKey = (await saveImage(`covers/${id}.webp`, Buffer.from(await r.arrayBuffer()))).key;
      } catch { /* cover is optional */ }
    }
    await q(`INSERT INTO tracks(id, owner_id, title, artist, cover_key, kind, source, source_url, embed, visibility, allow_save, status)
      VALUES ($1,$2,$3,$4,$5,'embed','tiktok_embed',$6,$7,$8,false,'ready')`,
      [id, me, (b.title || meta.musicTitle || meta.title).slice(0, 200), (b.artist || meta.author).slice(0, 200), coverKey, b.url,
        { provider: 'tiktok', embed_url: meta.embedUrl, author_url: meta.authorUrl, video_id: meta.videoId }, await linkVisibility(me)]);
    await q('INSERT INTO library_items(user_id, track_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [me, id]);
    reply.status(201);
    return serializeTrack((await one<TrackRow>('SELECT * FROM tracks WHERE id=$1', [id]))!, me);
  });
}

export async function saveSoundCloudTrack(ownerId: number, link: string, fetchImpl: typeof fetch = fetch) {
  let meta;
  try { meta = await fetchSoundCloudMeta(link, fetchImpl); } catch (e: any) { throw badRequest(`SoundCloud: ${e.message}`); }
  const existing = await one<TrackRow>(`SELECT * FROM tracks WHERE owner_id=$1 AND source='soundcloud_embed' AND embed->>'widget_url' = $2 AND status <> 'removed'`, [ownerId, meta.widgetUrl]);
  if (existing) return existing;
  const id = newId();
  let coverKey: string | null = null;
  if (meta.thumbnail && /^https:\/\/([a-z0-9-]+\.)*sndcdn\.com\//.test(meta.thumbnail)) {
    try {
      const big = meta.thumbnail.replace(/-(large|t\d+x\d+)\./, '-t500x500.');
      const r = await fetchImpl(big, { signal: AbortSignal.timeout(8000) });
      if (r.ok) coverKey = (await saveImage(`covers/${id}.webp`, Buffer.from(await r.arrayBuffer()))).key;
    } catch { /* cover is optional */ }
  }
  await q(`INSERT INTO tracks(id, owner_id, title, artist, cover_key, kind, source, source_url, embed, visibility, allow_save, status)
    VALUES ($1,$2,$3,$4,$5,'embed','soundcloud_embed',$6,$7,$8,true,'ready')`,
    [id, ownerId, meta.title.slice(0, 200), meta.artist.slice(0, 200), coverKey, meta.url,
      { provider: 'soundcloud', widget_url: meta.widgetUrl, is_playlist: meta.isPlaylist }, await linkVisibility(ownerId)]);
  await q('INSERT INTO library_items(user_id, track_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [ownerId, id]);
  return one<TrackRow>('SELECT * FROM tracks WHERE id=$1', [id]);
}

/**
 * A track picked from SoundCloud search. Metadata is re-fetched from the official API (never trusted from the client).
 * The same SoundCloud track is stored once: everyone who plays it shares the same entry (if it is public).
 */
/** names: proper title/artist (e.g. from a Spotify list) used when the track is stored for the first time. */
export async function saveSoundCloudFromApi(userId: number, scId: string, addToLibrary: boolean, fetchImpl: typeof fetch = fetch, prefetched?: ScApiTrack, names?: { title: string; artist: string }) {
  if (!/^\d{1,20}$/.test(scId)) throw badRequest('Неверный id трека SoundCloud');
  const existing = await one<TrackRow>(`SELECT * FROM tracks WHERE external_provider='soundcloud' AND external_id=$1 AND status <> 'removed'
    AND (visibility='public' OR owner_id=$2) ORDER BY (owner_id=$2) DESC, created_at LIMIT 1`, [scId, userId]);
  let t = existing;
  if (!t) {
    let s;
    try { s = prefetched && String(prefetched.id) === scId ? prefetched : await getSoundCloudTrack(scId, fetchImpl); } catch (e: any) { throw badRequest(e.message); }
    if (s.access === 'blocked' || s.embeddable_by === 'none') throw badRequest('Автор запретил воспроизведение этого трека вне SoundCloud');
    const r = toResult(s);
    // someone may have saved the same track earlier by link
    t = await one<TrackRow>(`SELECT * FROM tracks WHERE source='soundcloud_embed' AND embed->>'widget_url'=$1 AND status <> 'removed' AND (visibility='public' OR owner_id=$2) LIMIT 1`, [r.widget_url, userId]);
    if (!t) {
      const id = newId();
      // external ids are unique: if another user keeps a private copy, store this one without it
      const taken = await one(`SELECT 1 FROM tracks WHERE external_provider='soundcloud' AND external_id=$1 AND status <> 'removed'`, [scId]);
      let coverKey: string | null = null;
      if (r.artwork && /^https:\/\/([a-z0-9-]+\.)*sndcdn\.com\//.test(r.artwork)) {
        try { const res = await fetchImpl(r.artwork, { signal: AbortSignal.timeout(8000) }); if (res.ok) coverKey = (await saveImage(`covers/${id}.webp`, Buffer.from(await res.arrayBuffer()))).key; } catch { /* optional */ }
      }
      await q(`INSERT INTO tracks(id, owner_id, title, artist, cover_key, kind, source, source_url, embed, visibility, allow_save, status, duration_ms, genre, external_provider, external_id)
        VALUES ($1,$2,$3,$4,$5,'embed','soundcloud_embed',$6,$7,$8,true,'ready',$9,$10,'soundcloud',$11)`,
        [id, userId, (names?.title || r.title).slice(0, 200), (names?.artist || r.artist).slice(0, 200), coverKey, r.permalink_url,
          { provider: 'soundcloud', widget_url: r.widget_url, is_playlist: false, preview_only: r.preview_only }, await linkVisibility(userId),
          r.duration_ms, s.genre ? String(s.genre).slice(0, 40) : null, taken ? null : scId]);
      t = await one<TrackRow>('SELECT * FROM tracks WHERE id=$1', [id]);
    }
  }
  if (addToLibrary) await q('INSERT INTO library_items(user_id, track_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, t!.id]);
  return t!;
}

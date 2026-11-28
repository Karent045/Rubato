import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { config } from '../config.js';
import { q, one } from '../db/index.js';
import { storage } from './storage/index.js';
import { transcodeBackground } from './ffmpeg.js';
import { newId } from './ids.js';
import { badRequest } from './errors.js';
import { mediaUrl, coverUrl } from './serialize.js';

/**
 * Validates and stores an animated background. Videos are re-encoded by FFmpeg: max 30 s,
 * sound removed (-an), web-friendly H.264. Images are re-encoded to WebP. ownerId = null → global.
 */
export async function saveBackground(buf: Buffer, title: string, ownerId: number | null) {
  const ft = await fileTypeFromBuffer(buf);
  if (!ft) throw badRequest('Неизвестный формат файла');
  const id = newId();
  if (ft.mime.startsWith('image/') && ft.mime !== 'image/gif') {
    const out = await sharp(buf, { limitInputPixels: 60_000_000 }).rotate().resize(2400, 2400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
    const poster = await sharp(out).resize(480, 480, { fit: 'cover' }).webp({ quality: 75 }).toBuffer();
    await storage.putBuffer(`backgrounds/${id}.webp`, out, 'image/webp');
    await storage.putBuffer(`backgrounds/${id}-poster.webp`, poster, 'image/webp');
    await q('INSERT INTO backgrounds(id, title, kind, file_key, poster_key, size_bytes, owner_id) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, title, 'image', `backgrounds/${id}.webp`, `backgrounds/${id}-poster.webp`, out.length, ownerId]);
  } else if (ft.mime.startsWith('video/') || ft.mime === 'image/gif' || ft.mime === 'application/x-matroska') {
    const dir = path.join(config.TMP_DIR, `bg-${id}`); await fsp.mkdir(dir, { recursive: true });
    try {
      await fsp.writeFile(path.join(dir, 'in'), buf);
      await transcodeBackground(path.join(dir, 'in'), path.join(dir, 'out.mp4'), path.join(dir, 'poster.png'));
      const poster = await sharp(await fsp.readFile(path.join(dir, 'poster.png'))).resize(480, 480, { fit: 'cover' }).webp({ quality: 75 }).toBuffer();
      await storage.put(`backgrounds/${id}.mp4`, path.join(dir, 'out.mp4'), 'video/mp4');
      await storage.putBuffer(`backgrounds/${id}-poster.webp`, poster, 'image/webp');
      const size = (await fsp.stat(path.join(dir, 'out.mp4'))).size;
      await q('INSERT INTO backgrounds(id, title, kind, file_key, poster_key, size_bytes, owner_id, enc_v) VALUES ($1,$2,$3,$4,$5,$6,$7,2)', [id, title, 'video', `backgrounds/${id}.mp4`, `backgrounds/${id}-poster.webp`, size, ownerId]);
    } catch (e: any) { throw badRequest(`Не удалось обработать видео: ${e.message}`); }
    finally { await fsp.rm(dir, { recursive: true, force: true }); }
  } else throw badRequest('Поддерживаются видео (MP4, MOV, WEBM), GIF и изображения (JPG, PNG, WebP)');
  return id;
}

export async function deleteBackground(id: string, ownerId: number | null) {
  const b = await one(ownerId === null ? 'DELETE FROM backgrounds WHERE id=$1 AND owner_id IS NULL RETURNING *' : 'DELETE FROM backgrounds WHERE id=$1 AND owner_id=$2 RETURNING *',
    ownerId === null ? [id] : [id, ownerId]);
  if (b) { await storage.delete(b.file_key).catch(() => {}); if (b.poster_key) await storage.delete(b.poster_key).catch(() => {}); }
  return !!b;
}

export const serializeBg = (b: any) => ({ id: `custom:${b.id}`, title: b.title, kind: b.kind, url: mediaUrl('c', b.file_key, true), poster: b.poster_key ? mediaUrl('c', b.poster_key, true) : null, personal: b.owner_id != null });

/**
 * Videos uploaded before the light preset existed (enc_v < 2) are re-encoded once, in the background:
 * ≤ 960 px, Main profile, fastdecode. Heavy 1280 px High-profile clips are what overloaded iPhones.
 */
export async function reencodeLegacyBackgrounds(log: (m: string) => void = console.log) {
  const rows = await q("SELECT * FROM backgrounds WHERE kind='video' AND enc_v < 2 ORDER BY created_at LIMIT 50");
  for (const b of rows) {
    const dir = path.join(config.TMP_DIR, `bgre-${b.id}`); await fsp.mkdir(dir, { recursive: true });
    try {
      const input = path.join(dir, 'in.mp4');
      await new Promise<void>(async (res, rej) => { try { const rs = await storage.stream(b.file_key); const ws = (await import('node:fs')).createWriteStream(input); rs.on('error', rej); ws.on('error', rej); ws.on('finish', () => res()); rs.pipe(ws); } catch (e) { rej(e); } });
      await transcodeBackground(input, path.join(dir, 'out.mp4'), path.join(dir, 'poster.png'));
      const key = `backgrounds/${b.id}-v2.mp4`, pkey = `backgrounds/${b.id}-v2-poster.webp`;
      const poster = await sharp(await fsp.readFile(path.join(dir, 'poster.png'))).resize(480, 480, { fit: 'cover' }).webp({ quality: 75 }).toBuffer();
      await storage.put(key, path.join(dir, 'out.mp4'), 'video/mp4');
      await storage.putBuffer(pkey, poster, 'image/webp');
      const size = (await fsp.stat(path.join(dir, 'out.mp4'))).size;
      await q('UPDATE backgrounds SET file_key=$2, poster_key=$3, size_bytes=$4, enc_v=2 WHERE id=$1', [b.id, key, pkey, size]);
      await storage.delete(b.file_key).catch(() => {}); if (b.poster_key) await storage.delete(b.poster_key).catch(() => {});
      log(`background ${b.id} re-encoded: ${Math.round(Number(b.size_bytes) / 1024)} KB → ${Math.round(size / 1024)} KB`);
    } catch (e: any) {
      log(`background ${b.id} re-encode failed: ${e.message}`);
      await q('UPDATE backgrounds SET enc_v=2 WHERE id=$1', [b.id]);   // don't retry forever; the old file keeps working
    } finally { await fsp.rm(dir, { recursive: true, force: true }); }
  }
}

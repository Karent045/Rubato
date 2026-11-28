import type { FastifyInstance } from 'fastify';
import { one } from '../db/index.js';
import { storage } from '../lib/storage/index.js';
import { verifyMedia } from '../lib/tokens.js';
import { forbidden, notFound } from '../lib/errors.js';
import { config } from '../config.js';

/** Streams audio/images. Access is proven by a short-lived HMAC signature issued only to authorized viewers. */
export default async function mediaRoutes(app: FastifyInstance) {
  app.get('/api/media/:kind/:key', async (req, reply) => {
    const { kind, key: rawKey } = req.params as { kind: string; key: string };
    const key = decodeURIComponent(rawKey);
    const { exp, sig } = req.query as { exp?: string; sig?: string };
    if (!['a', 'c'].includes(kind) || !verifyMedia(kind, key, Number(exp), String(sig ?? ''))) throw forbidden('Ссылка устарела. Обновите страницу.');

    let storageKey = key; let mime = 'image/webp';
    if (kind === 'a') {
      const t = await one<{ audio_key: string; mime: string; status: string }>('SELECT audio_key, mime, status FROM tracks WHERE id=$1', [key]);
      if (!t || t.status !== 'ready' || !t.audio_key) throw notFound('Композиция недоступна');
      storageKey = t.audio_key; mime = t.mime || 'audio/mpeg';
    } else if (!/^(covers|playlists|collages|avatars|backgrounds|shares)\//.test(key)) throw forbidden();
    else if (key.endsWith('.mp4')) mime = 'video/mp4';
    else if (key.endsWith('.jpg')) mime = 'image/jpeg';

    if (storage.presign && kind === 'a' && config.S3_DIRECT_AUDIO) {
      return reply.redirect(await storage.presign(storageKey, 3600), 302);
    }
    const st = await storage.stat(storageKey);
    if (!st) throw notFound('Файл не найден');
    const cache = kind === 'c' ? 'private, max-age=86400, immutable' : 'private, max-age=3600';
    reply.header('accept-ranges', 'bytes').header('content-type', mime).header('cache-control', cache).header('x-content-type-options', 'nosniff');
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m?.[1] ? Number(m[1]) : NaN; let end = m?.[2] ? Number(m[2]) : st.size - 1;
      if (Number.isNaN(start)) { start = Math.max(0, st.size - end); end = st.size - 1; }
      end = Math.min(end, st.size - 1);
      if (start > end || start >= st.size) return reply.status(416).header('content-range', `bytes */${st.size}`).send();
      reply.status(206).header('content-range', `bytes ${start}-${end}/${st.size}`).header('content-length', end - start + 1);
      return reply.send(await storage.stream(storageKey, { start, end }));
    }
    reply.header('content-length', st.size);
    return reply.send(await storage.stream(storageKey));
  });
}

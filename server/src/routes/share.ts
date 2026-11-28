import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { z } from 'zod';
import { requireUser, uid } from '../lib/auth.js';
import { badRequest } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { storage } from '../lib/storage/index.js';
import { signMedia } from '../lib/tokens.js';
import { config } from '../config.js';

/**
 * Story pictures (a track card, a game result, «Итоги»): the Mini App draws the image, we keep it for a few days and
 * hand back an absolute URL — Telegram's shareToStory() needs a public link to the picture.
 */
export default async function shareRoutes(app: FastifyInstance) {
  app.post('/api/share/image', { preHandler: requireUser, bodyLimit: 6 * 1024 * 1024, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req) => {
    const { data } = z.object({ data: z.string().max(6 * 1024 * 1024) }).parse(req.body);
    const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data);
    if (!m) throw badRequest('Нужна картинка');
    let jpg: Buffer;
    try {
      jpg = await sharp(Buffer.from(m[2], 'base64'), { limitInputPixels: 4096 * 4096 })
        .resize(1080, 1920, { fit: 'cover' }).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
    } catch { throw badRequest('Не удалось обработать картинку'); }
    const key = `shares/${uid(req)}-${newId()}.jpg`;
    await storage.putBuffer(key, jpg, 'image/jpeg');
    const { exp, sig } = signMedia('c', key, 7 * 86400);
    const base = config.PUBLIC_API_URL || config.WEBAPP_URL;
    return { url: `${base}/api/media/c/${encodeURIComponent(key)}?exp=${exp}&sig=${sig}` };
  });
}

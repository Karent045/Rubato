import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser, uid } from '../lib/auth.js';
import { HttpError, notFound } from '../lib/errors.js';
import { getImport, importView, resolveSpotify, spotifyEnabled, startImport } from '../lib/spotify.js';

export default async function spotifyRoutes(app: FastifyInstance) {
  app.post('/api/spotify/import', { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req) => {
    const { url } = z.object({ url: z.string().trim().min(2).max(60_000) }).parse(req.body);
    const many = (url.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\//g) ?? []).length > 1 || url.split(/\r?\n/).filter((l) => l.trim()).length > 1;
    let link: Parameters<typeof startImport>[1] | null;
    if (many) link = { text: url };
    else {
      link = await resolveSpotify(url).catch(() => null);
      if (!link) throw new HttpError(400, 'Это не похоже на ссылку Spotify. Пришлите ссылку на трек, альбом или плейлист — или вставьте список треков.', 'spotify_bad_link');
    }
    try { return await importView(await startImport(uid(req), link)); }
    catch (e: any) { throw new HttpError(400, e.message ?? 'Не удалось начать импорт', 'spotify_failed'); }
  });
  app.get('/api/spotify/import/:id', { preHandler: requireUser }, async (req) => {
    const j = getImport((req.params as { id: string }).id);
    if (!j || j.user_id !== uid(req)) throw notFound('Импорт не найден');
    return importView(j);
  });
  app.get('/api/spotify/status', { preHandler: requireUser }, async () => ({ enabled: spotifyEnabled() }));
  // the Redirect URI registered in the Spotify dashboard (no user sign-in is used — just send people home)
  app.get('/api/spotify/callback', async (_req, reply) => reply.redirect('/'));
}

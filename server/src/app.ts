import Fastify, { type FastifyError } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { config } from './config.js';
import { HttpError } from './lib/errors.js';
import { logError } from './lib/log.js';
import authRoutes from './routes/auth.js';
import meRoutes from './routes/me.js';
import trackRoutes from './routes/tracks.js';
import libraryRoutes from './routes/library.js';
import uploadRoutes from './routes/upload.js';
import playlistRoutes from './routes/playlists.js';
import searchRoutes from './routes/search.js';
import statsRoutes from './routes/stats.js';
import socialRoutes from './routes/social.js';
import roomRoutes from './routes/rooms.js';
import adminRoutes from './routes/admin.js';
import mediaRoutes from './routes/media.js';
import catalogRoutes from './routes/catalog.js';
import waveRoutes from './routes/wave.js';
import gameRoutes from './routes/game.js';
import achievementRoutes from './routes/achievements.js';
import shareRoutes from './routes/share.js';
import spotifyRoutes from './routes/spotify.js';

export async function buildApp(opts: { logger?: boolean } = {}) {
  const app = Fastify({
    logger: opts.logger ?? { level: config.NODE_ENV === 'test' ? 'warn' : 'info' },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  });

  // frameguard off: Telegram Web/Desktop shows Mini Apps inside an iframe
  await app.register(helmet, { contentSecurityPolicy: false, frameguard: false, crossOriginOpenerPolicy: false, crossOriginEmbedderPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } });
  await app.register(cors, {
    origin: config.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  await app.register(rateLimit, {
    max: config.RATE_LIMIT_PER_MIN, timeWindow: '1 minute',
    keyGenerator: (req) => (req.headers.authorization?.slice(-24) ?? '') + req.ip,
    allowList: (req) => req.url.startsWith('/api/media/') || req.url.startsWith('/api/bot/'),
  });
  await app.register(multipart, { limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 2, fields: 20 } });

  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code, message: err.message });
    if (err instanceof ZodError) return reply.status(400).send({ error: 'validation', message: 'Проверьте введённые данные', issues: err.issues });
    const fe = err as FastifyError;
    if (fe.code === 'FST_REQ_FILE_TOO_LARGE') return reply.status(413).send({ error: 'too_large', message: `Файл слишком большой (максимум ${config.MAX_UPLOAD_MB} МБ)` });
    if (fe.statusCode && fe.statusCode < 500) return reply.status(fe.statusCode).send({ error: fe.code ?? 'error', message: fe.message });
    logError('http', err, { url: req.url, method: req.method }, req.user?.id);
    return reply.status(500).send({ error: 'internal', message: 'Внутренняя ошибка сервера' });
  });

  app.get('/api/health', async () => ({ ok: true, name: config.APP_NAME }));

  // All-in-one mode: everything that isn't /api goes to the Next.js server in the same container
  if (config.NEXT_INTERNAL_URL) {
    const proxy = (await import('@fastify/http-proxy')).default;
    await app.register(proxy, { upstream: config.NEXT_INTERNAL_URL, prefix: '/', rewritePrefix: '/', http2: false,
      preHandler: async (req, reply) => { if (req.url.startsWith('/api/')) reply.status(404).send({ error: 'not_found', message: 'Не найдено' }); } });
  }

  for (const r of [authRoutes, meRoutes, trackRoutes, libraryRoutes, uploadRoutes, playlistRoutes, searchRoutes,
    statsRoutes, socialRoutes, roomRoutes, adminRoutes, mediaRoutes, catalogRoutes, waveRoutes, gameRoutes, achievementRoutes, shareRoutes, spotifyRoutes]) await app.register(r);
  return app;
}

import { z } from 'zod';

const bool = (d: boolean) => z.string().optional().transform((v) => (v === undefined || v === '' ? d : ['1', 'true', 'yes'].includes(v.toLowerCase())));

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default('0.0.0.0'),
  APP_NAME: z.string().default('Rubato'),
  DATABASE_URL: z.string().default('postgres://rubato:rubato@localhost:5432/rubato'),
  JWT_SECRET: z.string().min(16).default('dev-only-change-me-please-32chars!!'),
  MEDIA_SECRET: z.string().min(16).default('dev-only-media-secret-change-me!!'),
  BOT_TOKEN: z.string().default(''),
  BOT_USERNAME: z.string().default('rubato_music_bot'),
  BOT_MAIN_APP: bool(false), // true if a Main Mini App is configured in BotFather (enables ?startapp= links). Also auto-detected via getMe.
  BOT_APP_SHORT_NAME: z.string().regex(/^[A-Za-z0-9_]{0,64}$/).default(''), // optional: Mini App made with /newapp → t.me/<bot>/<short>?startapp=
  BOT_MODE: z.enum(['polling', 'webhook', 'off']).default('polling'),
  BOT_WEBHOOK_SECRET: z.string().default(''),
  TELEGRAM_API_ROOT: z.string().default('https://api.telegram.org'),
  WEBAPP_URL: z.string().default('http://localhost:3000'),
  PUBLIC_API_URL: z.string().default(''), // optional absolute API base for media URLs
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_DIR: z.string().default('./data/storage'),
  S3_ENDPOINT: z.string().default(''),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().default('rubato'),
  S3_ACCESS_KEY: z.string().default(''),
  S3_SECRET_KEY: z.string().default(''),
  S3_FORCE_PATH_STYLE: bool(true),
  // true: audio is served by redirecting to a presigned S3 URL (less API traffic; the bucket then needs CORS for the visualizer)
  S3_DIRECT_AUDIO: bool(false),
  TMP_DIR: z.string().default('./data/tmp'),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
  MAX_UPLOAD_MB: z.coerce.number().default(100),
  MAX_DURATION_MIN: z.coerce.number().default(30),
  WORKER_ENABLED: bool(true),
  WORKER_CONCURRENCY: z.coerce.number().default(2),
  // Jamendo API (Creative Commons music catalog): free client id at https://devportal.jamendo.com
  JAMENDO_CLIENT_ID: z.string().default(''),
  // Official SoundCloud API app (Artist Pro → soundcloud.com/you/apps). Enables search across SoundCloud.
  SOUNDCLOUD_CLIENT_ID: z.string().default(''),
  SOUNDCLOUD_CLIENT_SECRET: z.string().default(''),
  SPOTIFY_CLIENT_ID: z.string().default(''),     // Spotify Web API (client credentials) — only to READ track lists for import
  SPOTIFY_CLIENT_SECRET: z.string().default(''),
  ADMIN_USERNAME: z.string().default('admin'),
  ADMIN_PASSWORD_HASH: z.string().default(''), // bcrypt hash; generate with: npm run admin:hash -- <password>
  ADMIN_JWT_SECRET: z.string().min(16).default('dev-only-admin-secret-change-me!!'),
  ADMIN_TG_IDS: z.string().default(''),
  DEV_AUTH: bool(false), // allows /api/auth/dev outside production — never enable in prod
  RATE_LIMIT_PER_MIN: z.coerce.number().default(300),
  TRUST_PROXY: bool(true),
  // All-in-one mode (Render): the API also serves the Next.js app, which runs inside the same container
  NEXT_INTERNAL_URL: z.string().default(''),
  // Simpler alternative to ADMIN_PASSWORD_HASH (kept only in the server's secret env)
  ADMIN_PASSWORD: z.string().default(''),
  // true for external managed Postgres that requires TLS (Supabase, Neon, Render external URL)
  DATABASE_SSL: bool(false),
  // Postgres schema for all Rubato tables. Default in production: "rubato" (keeps clear of other apps' tables in a shared DB)
  DATABASE_SCHEMA: z.string().regex(/^[a-z_][a-z0-9_]*$/).optional(),
});

// Render provides the public hostname automatically
const env = { ...process.env };
if (!env.WEBAPP_URL && env.RENDER_EXTERNAL_HOSTNAME) env.WEBAPP_URL = `https://${env.RENDER_EXTERNAL_HOSTNAME}`;
if (!env.CORS_ORIGINS && env.WEBAPP_URL) env.CORS_ORIGINS = env.WEBAPP_URL;
export const config = schema.parse(env);
export const isProd = config.NODE_ENV === 'production';
export const dbSchema = config.DATABASE_SCHEMA ?? (isProd ? 'rubato' : 'public');

if (isProd) {
  for (const k of ['JWT_SECRET', 'MEDIA_SECRET', 'ADMIN_JWT_SECRET'] as const) {
    if (config[k].startsWith('dev-only')) throw new Error(`${k} must be set in production`);
  }
  if (config.DEV_AUTH) throw new Error('DEV_AUTH must be disabled in production');
}

// getMe().has_main_web_app — refreshed by the bot, so links switch to "open the app" as soon as
// the Main Mini App is turned on in BotFather, without a redeploy
let mainAppDetected = false;
export const setMainAppDetected = (v: boolean) => { mainAppDetected = v; };
export const directAppLinks = () => !!config.BOT_APP_SHORT_NAME || config.BOT_MAIN_APP || mainAppDetected;

/** A t.me link that opens the Mini App itself (straight on the right screen), or the bot chat as a fallback. */
export function appLink(param: string) {
  if (config.BOT_APP_SHORT_NAME) return `https://t.me/${config.BOT_USERNAME}/${config.BOT_APP_SHORT_NAME}?startapp=${param}`;
  if (config.BOT_MAIN_APP || mainAppDetected) return `https://t.me/${config.BOT_USERNAME}?startapp=${param}`;
  return `https://t.me/${config.BOT_USERNAME}?start=${param}`;
}

export function shareLinks(kind: 'track' | 'playlist' | 'profile' | 'room' | 'sc' | 'game', id: string) {
  const param = `${kind}_${id}`;
  return {
    telegram: appLink(param),
    bot: `https://t.me/${config.BOT_USERNAME}?start=${param}`,
    web: kind === 'sc' ? `${config.WEBAPP_URL}/play/sc/${id}` : kind === 'game' ? `${config.WEBAPP_URL}/game?challenge=${id}` : `${config.WEBAPP_URL}/${kind === 'profile' ? 'u' : kind}/${id}`,
  };
}

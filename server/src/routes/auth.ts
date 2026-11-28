import { soundCloudSearchEnabled } from '../lib/soundcloud-api.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config, isProd } from '../config.js';
import { one, q } from '../db/index.js';
import { validateInitData, validateLoginWidget, type TgUser } from '../lib/telegram-auth.js';
import { signSession } from '../lib/tokens.js';
import { badRequest, forbidden, unauthorized } from '../lib/errors.js';
import type { UserRow } from '../lib/access.js';
import { getSettings } from '../lib/settings.js';

export async function upsertTgUser(u: TgUser): Promise<UserRow> {
  const row = await one<UserRow>(`INSERT INTO users(tg_id, username, first_name, last_name, photo_url, language_code)
    VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (tg_id) DO UPDATE SET username=EXCLUDED.username, first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name,
      photo_url=COALESCE(EXCLUDED.photo_url, users.photo_url), language_code=COALESCE(EXCLUDED.language_code, users.language_code), last_seen_at=now()
    RETURNING *`, [u.id, u.username ?? null, u.first_name ?? '', u.last_name ?? null, u.photo_url ?? null, u.language_code ?? null]);
  return row!;
}

async function issue(user: UserRow, extra: Record<string, unknown> = {}) {
  if (user.is_banned) throw forbidden(`Аккаунт заблокирован${user.ban_reason ? `: ${user.ban_reason}` : ''}`);
  return { token: await signSession(user.id), user_id: user.id, ...extra };
}

export default async function authRoutes(app: FastifyInstance) {
  const strict = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

  app.get('/api/config', async () => {
    const s = await getSettings();
    return {
      app_name: config.APP_NAME, bot_username: config.BOT_USERNAME, dev_auth: config.DEV_AUTH && !isProd,
      max_upload_mb: Math.min(config.MAX_UPLOAD_MB, Number(s.max_upload_mb ?? config.MAX_UPLOAD_MB)), main_app: config.BOT_MAIN_APP,
      uploads_enabled: s.uploads_enabled !== false, maintenance_message: s.maintenance_message || '',
      soundcloud_search: soundCloudSearchEnabled(),
    };
  });

  // Telegram Mini App: verify initData signature on the server
  app.post('/api/auth/telegram', strict, async (req) => {
    const { initData } = z.object({ initData: z.string().min(10).max(8192) }).parse(req.body);
    let parsed;
    try { parsed = validateInitData(initData, config.BOT_TOKEN); } catch (e: any) { throw unauthorized(`Подпись Telegram недействительна: ${e.message}`); }
    const user = await upsertTgUser(parsed.user);
    return issue(user, { start_param: parsed.startParam ?? null });
  });

  // Browser on a computer: Telegram Login Widget
  app.post('/api/auth/widget', strict, async (req) => {
    const data = z.record(z.string(), z.union([z.string(), z.number()])).parse(req.body);
    let tg;
    try { tg = validateLoginWidget(data, config.BOT_TOKEN); } catch (e: any) { throw unauthorized(`Подпись Telegram недействительна: ${e.message}`); }
    return issue(await upsertTgUser(tg));
  });

  // Browser on a computer: one-time link issued by the bot (/login)
  app.post('/api/auth/link', strict, async (req) => {
    const { token } = z.object({ token: z.string().min(20).max(80) }).parse(req.body);
    const row = await one<{ user_id: number }>(`UPDATE login_tokens SET used_at=now() WHERE token=$1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`, [token]);
    if (!row) throw unauthorized('Ссылка для входа недействительна или устарела. Отправьте боту /login ещё раз.');
    const user = await one<UserRow>('SELECT * FROM users WHERE id=$1', [row.user_id]);
    return issue(user!);
  });

  // Local development only (no Telegram available)
  app.post('/api/auth/dev', strict, async (req) => {
    if (!config.DEV_AUTH || isProd) throw badRequest('Dev-авторизация отключена');
    const b = z.object({ tg_id: z.number().int().positive().default(1000001), first_name: z.string().max(64).default('Гость'), username: z.string().max(32).optional() }).parse(req.body ?? {});
    return issue(await upsertTgUser({ id: b.tg_id, first_name: b.first_name, username: b.username }));
  });
}

export async function createLoginToken(userId: number, token: string) {
  await q(`INSERT INTO login_tokens(token, user_id, expires_at) VALUES ($1,$2, now() + interval '10 minutes')`, [token, userId]);
}

import crypto from 'node:crypto';

export interface TgUser {
  id: number; first_name?: string; last_name?: string; username?: string;
  language_code?: string; photo_url?: string;
}

function safeEqualHex(a: string, b: string) {
  const ab = Buffer.from(a, 'hex'); const bb = Buffer.from(b, 'hex');
  return ab.length === bb.length && ab.length > 0 && crypto.timingSafeEqual(ab, bb);
}

/** Validates Telegram Mini App initData (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app) */
export function validateInitData(initData: string, botToken: string, maxAgeSec = 86400) {
  if (!botToken) throw new Error('BOT_TOKEN is not configured');
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) throw new Error('hash missing');
  params.delete('hash');
  const dataCheck = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calc = crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
  if (!safeEqualHex(calc, hash)) throw new Error('invalid signature');
  const authDate = Number(params.get('auth_date'));
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSec) throw new Error('initData expired');
  const user = JSON.parse(params.get('user') || 'null') as TgUser | null;
  if (!user?.id) throw new Error('user missing');
  return { user, startParam: params.get('start_param') || undefined, authDate };
}

/** Validates Telegram Login Widget payload (for desktop browsers outside Telegram) */
export function validateLoginWidget(data: Record<string, string | number>, botToken: string, maxAgeSec = 86400) {
  if (!botToken) throw new Error('BOT_TOKEN is not configured');
  const { hash, ...rest } = data;
  if (!hash) throw new Error('hash missing');
  const dataCheck = Object.keys(rest).sort().map((k) => `${k}=${rest[k]}`).join('\n');
  const secret = crypto.createHash('sha256').update(botToken).digest();
  const calc = crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
  if (!safeEqualHex(calc, String(hash))) throw new Error('invalid signature');
  if (Date.now() / 1000 - Number(rest.auth_date) > maxAgeSec) throw new Error('auth expired');
  return { id: Number(rest.id), first_name: String(rest.first_name ?? ''), last_name: rest.last_name as string | undefined,
    username: rest.username as string | undefined, photo_url: rest.photo_url as string | undefined } as TgUser;
}

/** Test helper: builds valid initData for a bot token */
export function signInitData(user: TgUser, botToken: string, extra: Record<string, string> = {}) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user), ...extra });
  const dataCheck = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(dataCheck).digest('hex'));
  return params.toString();
}

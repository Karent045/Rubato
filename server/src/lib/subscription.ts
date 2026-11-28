/**
 * Mandatory channel subscription. The channel comes from the admin setting `required_channel`
 * ("@RubatoSy"; empty = off). Membership is checked with the Bot API getChatMember, which for a
 * channel works only when the bot is an ADMIN of that channel. If Telegram can't answer (bot not
 * admin, channel renamed…), we fail OPEN so nobody gets locked out, and log it for the admin.
 */
import { config } from '../config.js';
import { getSettings } from './settings.js';
import { botApi } from './notify.js';
import { logError } from './log.js';
import type { UserRow } from './access.js';

const cache = new Map<number, { ok: boolean; at: number }>();
const POSITIVE_TTL = 10 * 60_000;   // subscribed users are re-checked every 10 min
const NEGATIVE_TTL = 60_000;        // not subscribed: re-asked at most once a minute unless forced
let lastErrorLog = 0;

export async function requiredChannel(): Promise<string | null> {
  if (config.NODE_ENV === 'test' && !process.env.FORCE_SUBSCRIPTION) return null;
  const s = await getSettings();
  let ch = String(s.required_channel ?? '').trim();
  if (!ch) return null;
  ch = ch.replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '');
  return /^[A-Za-z0-9_]{4,64}$/.test(ch) ? `@${ch}` : null;
}

export const channelUrl = (ch: string) => `https://t.me/${ch.replace(/^@/, '')}`;
const adminIds = () => new Set(config.ADMIN_TG_IDS.split(',').map((x) => x.trim()).filter(Boolean));

export async function isSubscribed(u: Pick<UserRow, 'tg_id'>, force = false): Promise<boolean> {
  const ch = await requiredChannel();
  if (!ch) return true;
  const tgId = Number(u.tg_id);
  if (!tgId || adminIds().has(String(tgId))) return true;
  const c = cache.get(tgId);
  if (c && !force && Date.now() - c.at < (c.ok ? POSITIVE_TTL : NEGATIVE_TTL)) return c.ok;
  const api = botApi();
  if (!api) return true;
  try {
    const m: any = await api.getChatMember(ch, tgId);
    const ok = ['creator', 'administrator', 'member'].includes(m.status) || (m.status === 'restricted' && m.is_member);
    cache.set(tgId, { ok, at: Date.now() });
    return ok;
  } catch (e: any) {
    if (Date.now() - lastErrorLog > 10 * 60_000) { lastErrorLog = Date.now(); await logError('subscription', e, { channel: ch, hint: 'Сделайте бота администратором канала' }); }
    return true;
  }
}

/** For the web app: what the gate screen needs. */
export async function subscriptionState(u: Pick<UserRow, 'tg_id'>, force = false) {
  const ch = await requiredChannel();
  if (!ch) return { required: false, subscribed: true, channel: null, url: null };
  const ok = await isSubscribed(u, force);
  return { required: true, subscribed: ok, channel: ch, url: channelUrl(ch) };
}

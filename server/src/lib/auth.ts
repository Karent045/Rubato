import type { FastifyReply, FastifyRequest } from 'fastify';
import { one, q } from '../db/index.js';
import { verifySession, verifyAdmin } from './tokens.js';
import { forbidden, unauthorized } from './errors.js';
import type { UserRow } from './access.js';
import { isSubscribed, requiredChannel } from './subscription.js';
import { HttpError } from './errors.js';

declare module 'fastify' {
  interface FastifyRequest { user?: UserRow; admin?: string }
}

const lastSeenTouched = new Map<number, number>();

function bearer(req: FastifyRequest) {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  return null;
}

export async function loadUser(req: FastifyRequest): Promise<UserRow | null> {
  if (req.user) return req.user;
  const token = bearer(req);
  if (!token) return null;
  const uid = await verifySession(token);
  if (!uid) return null;
  const u = await one<UserRow>('SELECT * FROM users WHERE id=$1', [uid]);
  if (!u) return null;
  req.user = u;
  const last = lastSeenTouched.get(u.id) ?? 0;
  if (Date.now() - last > 60_000) {
    lastSeenTouched.set(u.id, Date.now());
    q('UPDATE users SET last_seen_at=now() WHERE id=$1', [u.id]).catch(() => {});
  }
  return u;
}

export async function requireUser(req: FastifyRequest, _reply: FastifyReply) {
  const u = await loadUser(req);
  if (!u) throw unauthorized();
  if (u.is_banned) throw forbidden(`Аккаунт заблокирован${u.ban_reason ? `: ${u.ban_reason}` : ''}`);
  // mandatory channel subscription: everything except loading your profile and re-checking is closed until subscribed
  const path = req.url.split('?')[0];
  if (path !== '/api/me' && path !== '/api/subscription' && !(await isSubscribed(u))) {
    const ch = await requiredChannel();
    throw new HttpError(403, `Подпишитесь на канал ${ch}, чтобы пользоваться Rubato`, 'subscribe_required');
  }
}
/** Attaches user if a valid token is present, but doesn't require it. */
export async function optionalUser(req: FastifyRequest) {
  const u = await loadUser(req).catch(() => null);
  if (u?.is_banned) req.user = undefined;
}
export async function requireAdmin(req: FastifyRequest) {
  const t = bearer(req);
  const adm = t ? await verifyAdmin(t) : null;
  if (!adm) throw unauthorized('Требуется вход администратора');
  req.admin = adm;
}
export const uid = (req: FastifyRequest) => req.user!.id;

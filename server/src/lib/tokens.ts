import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { config } from '../config.js';

const userKey = new TextEncoder().encode(config.JWT_SECRET);
const adminKey = new TextEncoder().encode(config.ADMIN_JWT_SECRET);

export async function signSession(userId: number) {
  return new SignJWT({ uid: userId }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('30d').setAudience('user').sign(userKey);
}
export async function verifySession(token: string): Promise<number | null> {
  try {
    const { payload } = await jwtVerify(token, userKey, { audience: 'user' });
    return typeof payload.uid === 'number' ? payload.uid : null;
  } catch { return null; }
}
export async function signAdmin(username: string) {
  return new SignJWT({ adm: username }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('8h').setAudience('admin').sign(adminKey);
}
export async function verifyAdmin(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, adminKey, { audience: 'admin' });
    return typeof payload.adm === 'string' ? payload.adm : null;
  } catch { return null; }
}

/** Short-lived signed media URLs: <audio> and <img> cannot send Authorization headers. */
export function signMedia(kind: 'a' | 'c' | 'p' | 'v', key: string, ttlSec = 6 * 3600, roundSec = 600) {
  // round expiry so URLs stay identical (and cacheable) for a while: 10 min by default
  const exp = Math.ceil((Date.now() / 1000 + ttlSec) / roundSec) * roundSec;
  const sig = crypto.createHmac('sha256', config.MEDIA_SECRET).update(`${kind}:${key}:${exp}`).digest('base64url').slice(0, 32);
  return { exp, sig };
}
export function verifyMedia(kind: string, key: string, exp: number, sig: string) {
  if (!exp || exp < Date.now() / 1000) return false;
  const calc = crypto.createHmac('sha256', config.MEDIA_SECRET).update(`${kind}:${key}:${exp}`).digest('base64url').slice(0, 32);
  return calc.length === sig.length && crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(sig));
}

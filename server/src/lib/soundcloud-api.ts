/**
 * Official SoundCloud public API (https://developers.soundcloud.com/docs/api), used for search.
 * Needs app credentials from an Artist Pro account: SOUNDCLOUD_CLIENT_ID + SOUNDCLOUD_CLIENT_SECRET
 * (kept only in the server environment). Without them search is simply switched off.
 * Playback still goes through the official embedded widget — audio is never downloaded.
 */
import { config } from '../config.js';
import { widgetUrl } from './soundcloud.js';

export const soundCloudSearchEnabled = () => !!(config.SOUNDCLOUD_CLIENT_ID && config.SOUNDCLOUD_CLIENT_SECRET);

let token: { access: string; refresh?: string; exp: number } | null = null;
let pending: Promise<string> | null = null;

async function requestToken(body: Record<string, string>, fetchImpl: typeof fetch) {
  const basic = Buffer.from(`${config.SOUNDCLOUD_CLIENT_ID}:${config.SOUNDCLOUD_CLIENT_SECRET}`).toString('base64');
  const r = await fetchImpl('https://secure.soundcloud.com/oauth/token', {
    method: 'POST',
    headers: { accept: 'application/json; charset=utf-8', 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${basic}` },
    body: new URLSearchParams(body), signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`SoundCloud auth ${r.status}`);
  const j: any = await r.json();
  token = { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 120) * 1000 };
  return token.access;
}

/** Access token, cached (SoundCloud limits new tokens to 50 per 12h per app). Renewed with the refresh token. */
export async function accessToken(fetchImpl: typeof fetch = fetch): Promise<string> {
  if (token && token.exp > Date.now()) return token.access;
  if (pending) return pending;
  pending = (async () => {
    try {
      if (token?.refresh) {
        try { return await requestToken({ grant_type: 'refresh_token', refresh_token: token.refresh, client_id: config.SOUNDCLOUD_CLIENT_ID!, client_secret: config.SOUNDCLOUD_CLIENT_SECRET! }, fetchImpl); }
        catch { /* refresh tokens are single-use; fall back to a new exchange */ }
      }
      return await requestToken({ grant_type: 'client_credentials' }, fetchImpl);
    } finally { pending = null; }
  })();
  return pending;
}

export interface ScApiTrack {
  id: number; title: string; duration: number; permalink_url: string; artwork_url: string | null; access?: 'playable' | 'preview' | 'blocked';
  streamable?: boolean; embeddable_by?: string; genre?: string | null; playback_count?: number | null; metadata_artist?: string | null;
  user?: { username: string; avatar_url?: string | null; permalink_url?: string };
}

export interface ScResult { sc_id: string; title: string; artist: string; duration_ms: number; artwork: string | null; permalink_url: string; widget_url: string; preview_only: boolean; plays: number | null }

export const bigArtwork = (u: string | null | undefined) => (u ? u.replace(/-(large|t\d+x\d+)\./, '-t500x500.') : null);

export function toResult(t: ScApiTrack): ScResult {
  return {
    sc_id: String(t.id), title: t.title, artist: t.metadata_artist || t.user?.username || 'SoundCloud', duration_ms: t.duration,
    artwork: bigArtwork(t.artwork_url || t.user?.avatar_url), permalink_url: t.permalink_url,
    widget_url: widgetUrl(`https://api.soundcloud.com/tracks/${t.id}`), preview_only: t.access === 'preview', plays: t.playback_count ?? null,
  };
}

async function get(path: string, params: Record<string, string>, fetchImpl: typeof fetch) {
  const call = async () => fetchImpl(`https://api.soundcloud.com${path}?${new URLSearchParams(params)}`, {
    headers: { accept: 'application/json; charset=utf-8', authorization: `OAuth ${await accessToken(fetchImpl)}` }, signal: AbortSignal.timeout(10000),
  });
  let r = await call();
  if (r.status === 401) { token = null; r = await call(); }
  if (r.status === 429) throw new Error('SoundCloud: слишком много запросов, попробуйте через минуту');
  if (!r.ok) throw new Error(`SoundCloud ответил ${r.status}`);
  return r.json();
}

export async function searchSoundCloudRaw(q: string, limit = 20, fetchImpl: typeof fetch = fetch, offset = 0): Promise<ScApiTrack[]> {
  const j: any = await get('/tracks', { q, limit: String(limit), offset: String(offset), linked_partitioning: 'true' }, fetchImpl);
  const list: ScApiTrack[] = Array.isArray(j) ? j : j.collection ?? [];
  return list.filter((t) => t.access !== 'blocked' && t.embeddable_by !== 'none' && t.streamable !== false);
}

export async function searchSoundCloud(q: string, limit = 20, offset = 0, fetchImpl: typeof fetch = fetch): Promise<ScResult[]> {
  return (await searchSoundCloudRaw(q, limit, fetchImpl, offset)).map(toResult);
}

export async function getSoundCloudTrack(id: string, fetchImpl: typeof fetch = fetch): Promise<ScApiTrack> {
  return get(`/tracks/${encodeURIComponent(id)}`, {}, fetchImpl);
}

/** Tracks SoundCloud considers similar (official /tracks/{id}/related). */
export async function relatedSoundCloud(id: string, limit = 20, fetchImpl: typeof fetch = fetch): Promise<ScApiTrack[]> {
  const j: any = await get(`/tracks/${encodeURIComponent(id)}/related`, { limit: String(limit), linked_partitioning: 'true' }, fetchImpl);
  const list: ScApiTrack[] = Array.isArray(j) ? j : j.collection ?? [];
  return list.filter((t) => t.access === 'playable' && t.embeddable_by !== 'none' && t.streamable !== false && t.duration > 60_000);
}

/** SoundCloud track id from a stored widget URL (…url=https://api.soundcloud.com/tracks/123…). */
export const scIdFromWidget = (w?: string | null) => w?.match(/tracks(?:%2F|\/)(\d+)/)?.[1] ?? null;

export const _resetTokenForTests = () => { token = null; pending = null; };

/**
 * «Импорт из Spotify». Spotify's Web API (client credentials) is used ONLY to read names: track titles,
 * artists, durations, playlist/album title and cover. No audio is taken from Spotify — every track is then
 * looked up on SoundCloud (official API) and the matching SoundCloud track is added, like a TikTok sound.
 */
import { config } from '../config.js';

export type SpotifyKind = 'track' | 'album' | 'playlist';
export interface SpItem { title: string; artists: string[]; duration_ms: number; album?: string | null; spotify_id?: string | null }
export interface SpList { kind: SpotifyKind; id: string; name: string; owner: string | null; image: string | null; items: SpItem[]; total: number }

const URL_RE = /https?:\/\/(?:open|play)\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?(track|album|playlist)\/([A-Za-z0-9]{10,32})/i;
const URI_RE = /spotify:(track|album|playlist):([A-Za-z0-9]{10,32})/i;
const SHORT_RE = /https?:\/\/spotify\.link\/[A-Za-z0-9]+/i;

export const spotifyEnabled = () => !!(config.SPOTIFY_CLIENT_ID && config.SPOTIFY_CLIENT_SECRET);
export const MAX_IMPORT = 300;

export function parseSpotify(text: string): { kind: SpotifyKind; id: string } | null {
  const m = text.match(URL_RE) ?? text.match(URI_RE);
  return m ? { kind: m[1].toLowerCase() as SpotifyKind, id: m[2] } : null;
}
export const hasSpotifyLink = (text: string) => !!(parseSpotify(text) || SHORT_RE.test(text));

/** spotify.link/… short links (from the mobile app's "Share") → the real open.spotify.com address. */
export async function resolveSpotify(text: string, fetchImpl: typeof fetch = fetch) {
  const direct = parseSpotify(text);
  if (direct) return direct;
  const short = text.match(SHORT_RE)?.[0];
  if (!short) return null;
  let url = short;
  for (let i = 0; i < 4; i++) {
    const r = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
    const loc = r.headers.get('location');
    const hit = parseSpotify(loc ?? '') ?? parseSpotify(r.status === 200 ? (await r.text()).slice(0, 200_000) : '');
    if (hit) return hit;
    if (!loc) break;
    url = new URL(loc, url).toString();
  }
  return null;
}

let tok: { value: string; exp: number } | null = null;
async function token(fetchImpl: typeof fetch) {
  if (tok && tok.exp > Date.now() + 60_000) return tok.value;
  const r = await fetchImpl('https://accounts.spotify.com/api/token', {
    method: 'POST', signal: AbortSignal.timeout(10_000),
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${config.SPOTIFY_CLIENT_ID}:${config.SPOTIFY_CLIENT_SECRET}`).toString('base64')}` },
    body: 'grant_type=client_credentials',
  });
  if (!r.ok) throw new Error(`Spotify не принял ключи (${r.status})`);
  const j: any = await r.json();
  tok = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return tok.value;
}

async function api(path: string, fetchImpl: typeof fetch): Promise<any> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetchImpl(`https://api.spotify.com/v1${path}`, { headers: { authorization: `Bearer ${await token(fetchImpl)}` }, signal: AbortSignal.timeout(12_000) });
    if (r.status === 429) { await new Promise((res) => setTimeout(res, Math.min(8, Number(r.headers.get('retry-after') ?? 2)) * 1000)); continue; }
    if (r.status === 401) { if (/user authentication/i.test(await r.clone().text().catch(() => ''))) throw new Error('user_auth'); tok = null; continue; }
    if (r.status === 403 && /premium/i.test(await r.clone().text().catch(() => ''))) throw new Error('premium');
    if (r.status === 404 || r.status === 403) throw Object.assign(new Error('not_found'), { status: r.status });
    if (!r.ok) throw new Error(`Spotify ответил ${r.status}`);
    return r.json();
  }
  throw new Error('Spotify сейчас перегружен — попробуйте через минуту');
}

const item = (t: any, album?: string | null): SpItem | null => (t && t.name && !t.is_local && t.type !== 'episode'
  ? { title: String(t.name), artists: (t.artists ?? []).map((a: any) => String(a.name)).filter(Boolean), duration_ms: Number(t.duration_ms) || 0, album: t.album?.name ?? album ?? null, spotify_id: t.id ?? null } : null);
const bestImage = (imgs: any[] | undefined) => (imgs?.length ? [...imgs].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0].url as string : null);

/** Spotify's public oEmbed (no keys): the title of a single track and its cover. */
export async function oembedTrack(id: string, fetchImpl: typeof fetch = fetch) {
  const r = await fetchImpl(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/track/${id}`)}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('Трек не найден в Spotify');
  const j: any = await r.json();
  return { title: String(j.title ?? '').trim(), image: (j.thumbnail_url as string) ?? null };
}

export const NEED_PREMIUM = 'Spotify сейчас не отдаёт содержимое плейлистов и альбомов сторонним приложениям (официальный API закрыт для этого приложения). Перенесите список треков: скопируйте их из Spotify на компьютере (Ctrl+A → Ctrl+C) или загрузите файл — CSV из Exportify или данные аккаунта Spotify.';
export class SpotifyLocked extends Error { code = 'spotify_locked'; meta?: { name: string; owner: string | null; image: string | null; total: number }; }
const PLAYLIST_LOCKED = (name: string) => `Spotify показывает треки плейлиста${name ? ` «${name}»` : ''} только его владельцу — сторонним приложениям список закрыт (правило Spotify с 2026 года). Перенесите его списком: откройте плейлист в Spotify на компьютере, Ctrl+A → Ctrl+C и вставьте во вкладку «Список». Или загрузите CSV из Exportify. Альбомы и отдельные треки переносятся по ссылке.`;

/** Reads a track / album / playlist (names only). */
export async function readSpotify(kind: SpotifyKind, id: string, fetchImpl: typeof fetch = fetch): Promise<SpList> {
  const single = async (): Promise<SpList> => { const o = await oembedTrack(id, fetchImpl); return { kind, id, name: o.title, owner: null, image: o.image, items: [{ title: o.title, artists: [], duration_ms: 0, spotify_id: id }], total: 1 }; };
  if (!spotifyEnabled()) {
    if (kind === 'track') return single();
    throw new SpotifyLocked(NEED_PREMIUM);
  }
  try {
    if (kind === 'track') {
      const t = await api(`/tracks/${id}`, fetchImpl);
      return { kind, id, name: t.name, owner: t.artists?.[0]?.name ?? null, image: bestImage(t.album?.images), items: [item(t)!], total: 1 };
    }
    if (kind === 'album') {
      const a = await api(`/albums/${id}`, fetchImpl);
      const items: SpItem[] = (a.tracks?.items ?? []).map((t: any) => item(t, a.name)).filter(Boolean);
      let next = a.tracks?.next as string | null;
      while (next && items.length < MAX_IMPORT) { const p = await api(next.replace('https://api.spotify.com/v1', ''), fetchImpl); items.push(...p.items.map((t: any) => item(t, a.name)).filter(Boolean)); next = p.next; }
      return { kind, id, name: a.name, owner: (a.artists ?? []).map((x: any) => x.name).join(', ') || null, image: bestImage(a.images), items: items.slice(0, MAX_IMPORT), total: a.tracks?.total ?? items.length };
    }
    const p = await api(`/playlists/${id}`, fetchImpl);
    const meta = { name: String(p.name ?? ''), owner: p.owner?.display_name ?? null, image: bestImage(p.images), total: p.items?.total ?? p.tracks?.total ?? 0 };
    const items: SpItem[] = [];
    let off = 0;
    try {
      while (items.length < MAX_IMPORT) {
        // new endpoint (Feb 2026: /items with `item`), the old one as a fallback
        const page = await api(`/playlists/${id}/items?limit=50&offset=${off}`, fetchImpl).catch(async (e) => { if (e.message === 'not_found' || e.status) return api(`/playlists/${id}/tracks?limit=50&offset=${off}`, fetchImpl); throw e; });
        items.push(...(page.items ?? []).map((x: any) => item(x.item ?? x.track)).filter(Boolean));
        if (!page.next) break;
        off += 50;
      }
    } catch (e: any) {
      if (e.message === 'not_found' || e.message === 'premium' || e.message === 'user_auth') throw Object.assign(new SpotifyLocked(PLAYLIST_LOCKED(meta.name)), { meta });
      throw e;
    }
    return { kind, id, name: meta.name, owner: meta.owner, image: meta.image, items: items.slice(0, MAX_IMPORT), total: meta.total || items.length };
  } catch (e: any) {
    if (e instanceof SpotifyLocked) throw e;
    if (e.message === 'premium') { if (kind === 'track') return single(); throw new SpotifyLocked(NEED_PREMIUM); }
    if (e.message === 'not_found') {
      throw new Error(kind === 'playlist'
        ? 'Плейлист не открылся: он приватный или это официальная подборка Spotify (их Spotify не отдаёт сторонним приложениям). Перенесите его списком или файлом.'
        : 'Не нашёл это в Spotify — проверьте ссылку');
    }
    throw e;
  }
}

// title-only metadata for track links in a pasted list
export async function titlesFor(ids: string[], fetchImpl: typeof fetch = fetch) {
  const out = new Map<string, string>(); let i = 0;
  const work = async () => { while (i < ids.length) { const id = ids[i++]; try { out.set(id, (await oembedTrack(id, fetchImpl)).title); } catch { /* skip */ } } };
  await Promise.all([work(), work(), work(), work()]);
  return out;
}

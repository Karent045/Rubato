/**
 * «Импорт из Spotify». Spotify's Web API (client credentials) is used ONLY to read names: track titles,
 * artists, durations, playlist/album title and cover. No audio is taken from Spotify — every track is then
 * looked up on SoundCloud (official API) and the matching SoundCloud track is added, like a TikTok sound.
 */
import { config } from '../config.js';
import { q, one } from '../db/index.js';
import { newId } from './ids.js';
import { saveImage } from './images.js';
import { searchSoundCloudRaw, soundCloudSearchEnabled, type ScApiTrack } from './soundcloud-api.js';
import { saveSoundCloudFromApi } from '../routes/upload.js';
import { scheduleCollage } from '../jobs/collage.js';

export type SpotifyKind = 'track' | 'album' | 'playlist';
export interface SpItem { title: string; artists: string[]; duration_ms: number }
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
    if (r.status === 401) { tok = null; continue; }
    if (r.status === 403 && /premium/i.test(await r.clone().text().catch(() => ''))) throw new Error('premium');
    if (r.status === 404 || r.status === 403) throw Object.assign(new Error('not_found'), { status: r.status });
    if (!r.ok) throw new Error(`Spotify ответил ${r.status}`);
    return r.json();
  }
  throw new Error('Spotify сейчас перегружен — попробуйте через минуту');
}

const item = (t: any): SpItem | null => (t && t.name && !t.is_local && t.type !== 'episode'
  ? { title: String(t.name), artists: (t.artists ?? []).map((a: any) => String(a.name)).filter(Boolean), duration_ms: Number(t.duration_ms) || 0 } : null);
const bestImage = (imgs: any[] | undefined) => (imgs?.length ? [...imgs].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0].url as string : null);

/** Spotify's public oEmbed (no keys): the title of a single track and its cover. */
export async function oembedTrack(id: string, fetchImpl: typeof fetch = fetch) {
  const r = await fetchImpl(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/track/${id}`)}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('Трек не найден в Spotify');
  const j: any = await r.json();
  return { title: String(j.title ?? '').trim(), image: (j.thumbnail_url as string) ?? null };
}

export const NEED_PREMIUM = 'Spotify открывает плейлисты и альбомы сторонним приложениям только если у владельца приложения есть Premium. Пока можно перенести плейлист списком: в Spotify на компьютере откройте плейлист, выделите все треки (Ctrl+A), скопируйте (Ctrl+C) и вставьте сюда — это ссылки на треки.';

/** Reads a track / album / playlist (names only). */
export async function readSpotify(kind: SpotifyKind, id: string, fetchImpl: typeof fetch = fetch): Promise<SpList> {
  const single = async (): Promise<SpList> => { const o = await oembedTrack(id, fetchImpl); return { kind, id, name: o.title, owner: null, image: o.image, items: [{ title: o.title, artists: [], duration_ms: 0 }], total: 1 }; };
  if (!spotifyEnabled()) {
    if (kind === 'track') return single();
    throw new Error(NEED_PREMIUM);
  }
  try {
    if (kind === 'track') {
      const t = await api(`/tracks/${id}`, fetchImpl);
      return { kind, id, name: t.name, owner: t.artists?.[0]?.name ?? null, image: bestImage(t.album?.images), items: [item(t)!], total: 1 };
    }
    if (kind === 'album') {
      const a = await api(`/albums/${id}`, fetchImpl);
      const items: SpItem[] = (a.tracks?.items ?? []).map(item).filter(Boolean);
      let next = a.tracks?.next as string | null;
      while (next && items.length < MAX_IMPORT) { const p = await api(next.replace('https://api.spotify.com/v1', ''), fetchImpl); items.push(...p.items.map(item).filter(Boolean)); next = p.next; }
      return { kind, id, name: a.name, owner: (a.artists ?? []).map((x: any) => x.name).join(', ') || null, image: bestImage(a.images), items: items.slice(0, MAX_IMPORT), total: a.tracks?.total ?? items.length };
    }
    const p = await api(`/playlists/${id}?fields=name,images,owner(display_name),tracks(total)`, fetchImpl);
    const items: SpItem[] = [];
    let off = 0;
    while (items.length < MAX_IMPORT) {
      const page = await api(`/playlists/${id}/tracks?limit=100&offset=${off}&fields=items(track(name,type,is_local,duration_ms,artists(name))),next`, fetchImpl);
      items.push(...(page.items ?? []).map((x: any) => item(x.track)).filter(Boolean));
      if (!page.next) break;
      off += 100;
    }
    return { kind, id, name: p.name, owner: p.owner?.display_name ?? null, image: bestImage(p.images), items: items.slice(0, MAX_IMPORT), total: p.tracks?.total ?? items.length };
  } catch (e: any) {
    if (e.message === 'premium') { if (kind === 'track') return single(); throw new Error(NEED_PREMIUM); }
    if (e.message === 'not_found') {
      throw new Error(kind === 'playlist'
        ? 'Плейлист не открылся: он приватный или это официальная подборка Spotify (их Spotify не отдаёт сторонним приложениям). Сделайте плейлист публичным или скопируйте треки в свой.'
        : 'Не нашёл это в Spotify — проверьте ссылку');
    }
    throw e;
  }
}

/**
 * A pasted list: Spotify track links (what Ctrl+C on selected tracks in Spotify gives) and/or lines «Исполнитель — Название».
 */
export async function readList(text: string, fetchImpl: typeof fetch = fetch): Promise<SpList> {
  const lines = text.split(/\r?\n|(?=https?:\/\/open\.spotify\.com)/).map((l) => l.trim()).filter(Boolean).slice(0, MAX_IMPORT);
  const items: SpItem[] = [];
  const seen = new Set<string>();
  let i = 0;
  const work = async () => {
    while (i < lines.length) {
      const k = i++; const l = lines[k];
      const link = parseSpotify(l);
      if (link?.kind === 'track') {
        if (seen.has(link.id)) continue; seen.add(link.id);
        try { const o = await oembedTrack(link.id, fetchImpl); if (o.title) items[k] = { title: o.title, artists: [], duration_ms: 0 }; } catch { /* skip */ }
      } else if (!link) {
        const m = l.replace(/^\d+[.)]\s*/, '').match(/^(.+?)\s+[-–—]\s+(.+)$/);
        items[k] = m ? { title: m[2].trim(), artists: m[1].split(/\s*(?:,|&| feat\.? | ft\.? | x )\s*/i).filter(Boolean), duration_ms: 0 } : { title: l, artists: [], duration_ms: 0 };
      }
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  const list = items.filter(Boolean);
  if (!list.length) throw new Error('Не нашёл в тексте ни одного трека');
  return { kind: 'playlist', id: 'list', name: 'Из Spotify', owner: null, image: null, items: list, total: list.length };
}

// ---------- matching on SoundCloud ----------
const TR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
export const norm = (s: string) => s.toLowerCase().replace(/[а-яё]/g, (c) => TR[c] ?? c).replace(/\$/g, 's')
  .replace(/[^a-z0-9]+/g, ' ').replace(/\b(the|feat|ft|prod|official|audio|video|lyrics?|music)\b/g, ' ').replace(/\s+/g, ' ').trim();
/** "Song - Remastered 2011", "Song (feat. X)" → "Song" */
export const cleanTitle = (s: string) => s.replace(/\s*[([].*?(feat|ft\.|with |prod|remaster|version|edit|live|mono|stereo).*?[)\]]/gi, '').replace(/\s+-\s+.*(remaster|version|edit|live|mix).*$/i, '').trim();
const VARIANTS = /\b(mix|slowed|sped ?up|speed ?up|nightcore|reverb|8d|remix|cover|karaoke|instrumental|minus|минус|bass ?boost|phonk remix|mashup|tiktok)\b/i;

function tokens(s: string) { return new Set(norm(s).split(' ').filter((w) => w.length > 1 || /\d/.test(w))); }
function overlap(a: Set<string>, b: Set<string>) { if (!a.size) return 0; let n = 0; for (const w of a) if (b.has(w)) n++; return n / a.size; }

/** 0…1: how sure we are that this SoundCloud track is the Spotify one. */
export function matchScore(sp: SpItem, sc: Pick<ScApiTrack, 'title' | 'duration' | 'access'> & { user?: { username?: string } | null; metadata_artist?: string | null }) {
  const title = cleanTitle(sp.title);
  const scText = `${sc.title} ${sc.metadata_artist ?? ''} ${sc.user?.username ?? ''}`;
  const tWords = tokens(title); const scWords = tokens(scText);
  const titleSim = overlap(tWords, scWords);
  const artistHit = sp.artists.length === 0 ? 0.5 : Math.max(0, ...sp.artists.map((a) => overlap(tokens(a), scWords)));
  let s = titleSim * 0.6 + Math.min(1, artistHit) * 0.4;
  if (VARIANTS.test(sc.title) && !VARIANTS.test(sp.title)) s -= 0.25;       // a slowed/remix/cover version, not the original
  if (sp.duration_ms && sc.duration) {
    const d = Math.abs(sp.duration_ms - sc.duration);
    s += d < 4000 ? 0.12 : d < 15000 ? 0.04 : d > 60000 ? -0.2 : -0.05;
  }
  if (sc.access === 'preview') s -= 0.15;
  return s;
}

export async function findOnSoundCloud(sp: SpItem, fetchImpl: typeof fetch = fetch): Promise<ScApiTrack | null> {
  const title = cleanTitle(sp.title);
  const queries = [`${sp.artists[0] ?? ''} ${title}`.trim(), title].filter((v, i, a) => v && a.indexOf(v) === i);
  let best: { t: ScApiTrack; s: number } | null = null;
  for (const qy of queries) {
    const list = await searchSoundCloudRaw(qy, 12, fetchImpl).catch(() => [] as ScApiTrack[]);
    for (const t of list) { const s = matchScore(sp, t as any); if (!best || s > best.s) best = { t, s }; }
    if (best && best.s >= 0.85) break;
  }
  return best && best.s >= 0.62 ? best.t : null;
}

// ---------- import jobs (in memory: they live for minutes, progress is polled) ----------
export interface ImportJob {
  id: string; user_id: number; status: 'reading' | 'matching' | 'done' | 'error'; kind: SpotifyKind; name: string; image: string | null;
  total: number; done: number; found: number; missing: { title: string; artist: string }[]; playlist_id: string | null; track_ids: string[]; error: string | null; started: number;
}
const jobs = new Map<string, ImportJob>();
export const getImport = (id: string) => jobs.get(id);
const prune = () => { const now = Date.now(); for (const [k, j] of jobs) if (now - j.started > 2 * 3600_000) jobs.delete(k); };

export async function startImport(userId: number, link: { kind: SpotifyKind; id: string } | { text: string }, opts: { onProgress?: (j: ImportJob) => void; fetchImpl?: typeof fetch } = {}) {
  if (!soundCloudSearchEnabled()) throw new Error('Поиск треков сейчас недоступен');
  const running = [...jobs.values()].find((j) => j.user_id === userId && (j.status === 'reading' || j.status === 'matching'));
  if (running) return running;
  prune();
  const job: ImportJob = { id: newId(), user_id: userId, status: 'reading', kind: 'text' in link ? 'playlist' : link.kind, name: '', image: null, total: 0, done: 0, found: 0, missing: [], playlist_id: null, track_ids: [], error: null, started: Date.now() };
  jobs.set(job.id, job);
  run(job, link, opts).catch((e) => { job.status = 'error'; job.error = e?.message ?? 'Ошибка импорта'; opts.onProgress?.(job); });
  return job;
}

async function run(job: ImportJob, link: { kind: SpotifyKind; id: string } | { text: string }, opts: { onProgress?: (j: ImportJob) => void; fetchImpl?: typeof fetch }) {
  const f = opts.fetchImpl ?? fetch;
  const list = 'text' in link ? await readList(link.text, f) : await readSpotify(link.kind, link.id, f);
  Object.assign(job, { name: list.name, image: list.image, total: list.items.length, status: 'matching' });
  opts.onProgress?.(job);
  const results: (string | null)[] = new Array(list.items.length).fill(null);
  let next = 0; let lastPing = 0;
  const worker = async () => {
    while (next < list.items.length) {
      const i = next++; const sp = list.items[i];
      try {
        const sc = await findOnSoundCloud(sp, f);
        if (sc) { const t = await saveSoundCloudFromApi(job.user_id, String(sc.id), list.kind === 'track', f, sc); results[i] = t.id; job.found++; }
        else job.missing.push({ title: sp.title, artist: sp.artists.join(', ') });
      } catch { job.missing.push({ title: sp.title, artist: sp.artists.join(', ') }); }
      job.done++;
      if (Date.now() - lastPing > 2500) { lastPing = Date.now(); opts.onProgress?.(job); }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  job.track_ids = [...new Set(results.filter(Boolean) as string[])];
  if (list.kind !== 'track' && job.track_ids.length) job.playlist_id = await makePlaylist(job, list, f);
  job.status = 'done';
  opts.onProgress?.(job);
}

async function makePlaylist(job: ImportJob, list: SpList, f: typeof fetch) {
  const id = newId();
  const desc = `Перенесено из Spotify${list.owner ? ` · ${list.owner}` : ''} · нашлось ${job.found} из ${list.total}`;
  await q(`INSERT INTO playlists(id, owner_id, title, description, visibility, kind) VALUES ($1,$2,$3,$4,'private','playlist')`, [id, job.user_id, (list.name || 'Из Spotify').slice(0, 100), desc.slice(0, 500)]);
  let pos = 0;
  for (const tid of job.track_ids) await q('INSERT INTO playlist_tracks(playlist_id, track_id, position) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, tid, ++pos]);
  let cover = false;
  if (list.image && /^https:\/\/([a-z0-9-]+\.)*(scdn\.co|spotifycdn\.com)\//.test(list.image)) {
    try {
      const r = await f(list.image, { signal: AbortSignal.timeout(8000) });
      if (r.ok) { const key = `playlists/${id}-sp.webp`; await saveImage(key, Buffer.from(await r.arrayBuffer())); await q('UPDATE playlists SET cover_key=$2 WHERE id=$1', [id, key]); cover = true; }
    } catch { /* the collage will do */ }
  }
  if (!cover) await scheduleCollage(id).catch(() => {});
  return id;
}

export async function importView(job: ImportJob) {
  const pl = job.playlist_id ? await one<{ title: string }>('SELECT title FROM playlists WHERE id=$1', [job.playlist_id]) : null;
  return { id: job.id, status: job.status, kind: job.kind, name: job.name, image: job.image, total: job.total, done: job.done, found: job.found,
    missing: job.missing.slice(0, 100), playlist_id: job.playlist_id, playlist_title: pl?.title ?? null, track_ids: job.track_ids.slice(0, 1), error: job.error };
}

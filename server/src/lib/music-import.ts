/**
 * Music import engine: a list of songs (from a Spotify link, a pasted list or an exported file) → the same songs found
 * in Rubato's own legal sources, in the original order, saved to the user's library and a playlist.
 *
 * Sources, in order: Rubato's catalogue (tracks already here) → SoundCloud (official API) → Jamendo (licensed).
 * Nothing is downloaded from Spotify. Spotify only gives names (and only through its official API / oEmbed).
 * State lives in `music_imports`, so progress and results survive restarts; a repeated import of the same source
 * updates the same playlist instead of creating duplicates.
 */
import crypto from 'node:crypto';
import { config } from '../config.js';
import { q, one } from '../db/index.js';
import { newId } from './ids.js';
import { saveImage } from './images.js';
import { logError } from './log.js';
import { searchSoundCloudRaw, soundCloudSearchEnabled, type ScApiTrack } from './soundcloud-api.js';
import { saveSoundCloudFromApi } from '../routes/upload.js';
import { scheduleCollage } from '../jobs/collage.js';
import { jamendoSearch, importJamendoTrack, type JamendoTrack } from './catalog.js';
import { readSpotify, titlesFor, MAX_IMPORT, type SpotifyKind } from './spotify.js';
import type { ListItem, ParsedList } from './import-formats.js';
import { TRACK_COLS, TRACK_FROM } from './track-query.js';
import { serializeTrack } from './serialize.js';

export type Via = 'rubato' | 'soundcloud' | 'jamendo' | 'manual';
export type MatchKind = 'original' | 'reupload' | 'version';
export interface ImportItem extends ListItem { state: 'pending' | 'found' | 'missing'; track_id?: string | null; via?: Via; match?: MatchKind; score?: number; relaxed?: boolean }
export interface ImportRow {
  id: string; user_id: number; source: string; kind: string; name: string; owner: string | null; image: string | null; status: 'reading' | 'matching' | 'done' | 'error';
  error: string | null; error_code: string | null; to_library: boolean; items: ImportItem[]; playlist_id: string | null; created_at: string; updated_at: string;
}

// ---------- text normalisation & scoring ----------
const TR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
export const translit = (s: string) => s.toLowerCase().replace(/[а-яё]/g, (c) => TR[c] ?? c);
export const norm = (s: string) => translit(s).replace(/\$/g, 's').replace(/[^a-z0-9]+/g, ' ')
  .replace(/\b(the|feat|ft|prod|official|audio|video|lyrics?|music|hd|hq|clip|klip)\b/g, ' ').replace(/\s+/g, ' ').trim();
/** "Song - Remastered 2011", "Song (feat. X)" → "Song" */
export const cleanTitle = (s: string) => s.replace(/\s*[([][^)\]]*(feat|ft\.|with |prod|remaster|version|edit|live|mono|stereo|bonus|explicit|from )[^)\]]*[)\]]/gi, '')
  .replace(/\s+-\s+.*(remaster|version|edit|live|mono|stereo|bonus).*$/i, '').trim();
const VARIANTS = /\b(remake|rework|tribute|parody|пародия|кавер|ремикс|chopped|screwed|type beat|slowed|sped ?up|speed ?up|nightcore|reverb|8d|remix|rmx|cover|karaoke|instrumental|minus|минус|bass ?boost|mashup|tiktok|edit|bootleg|flip|mix|live|acoustic|акустика|концерт)\b/i;
const tokens = (s: string) => new Set(norm(s).split(' ').filter((w) => w.length > 1 || /\d/.test(w)));
const overlap = (a: Set<string>, b: Set<string>) => { if (!a.size) return 0; let n = 0; for (const w of a) if (b.has(w)) n++; return n / a.size; };

export interface Candidate { title: string; uploader?: string | null; artist?: string | null; duration_ms?: number; preview?: boolean }
/** How sure we are that a candidate is this song (0…1), and what it is: the original, a re-upload, or another version. */
const FILLER = new Set(['full', 'version', 'original', 'single', 'new', 'premiere', 'exclusive', 'free', 'download', 'dl', 'explicit', 'clean', 'radio', 'track', 'song', 'by', 'x', 'и', 'and', 'with', 'out', 'now', 'release', 'album', 'ep', 'lp', 'oficial', 'official', 'audio', 'remastered', 'remaster']);
/** How sure we are that a candidate is this song (0…1), and what it is: the original, a re-upload, or another version. */
export function scoreCandidate(sp: Pick<ListItem, 'title' | 'artists' | 'duration_ms' | 'album'>, c: Candidate): { score: number; match: MatchKind } {
  const title = cleanTitle(sp.title) || sp.title;
  const songTok = tokens(title);
  const candTitleTok = tokens(cleanTitle(c.title) || c.title);
  const text = tokens(`${c.title} ${c.artist ?? ''} ${c.uploader ?? ''}`);
  const titleSim = overlap(songTok, candTitleTok);                  // the song's name must be in the candidate's title itself
  const artistTok = new Set([...sp.artists.flatMap((a) => [...tokens(a)]), ...tokens(c.uploader ?? ''), ...tokens(c.artist ?? '')]);
  // words in the candidate's title that are neither the song nor an artist: another song, a mashup, a DJ's name…
  const extra = [...candTitleTok].filter((w) => !songTok.has(w) && !artistTok.has(w) && !FILLER.has(w) && !/^(19|20)\d\d$/.test(w) && !VARIANTS.test(w));
  const artistAny = sp.artists.length ? Math.max(0, ...sp.artists.map((a) => overlap(tokens(a), text))) : 0.5;
  const byUploader = sp.artists.length ? Math.max(0, ...sp.artists.map((a) => overlap(tokens(a), tokens(c.uploader ?? '')))) : 0;
  const metaSame = sp.artists.length > 0 && !!c.artist && norm(c.artist) === norm(sp.artists.join(' '));
  const official = byUploader >= 0.75 || (metaSame && !extra.length);
  const mashup = extra.length > 0 && /\s(\/|x|×|vs\.?|&)\s|\+/i.test(cleanTitle(c.title));
  const variant = (VARIANTS.test(c.title) && !VARIANTS.test(sp.title)) || mashup;
  let s = titleSim * 0.55 + Math.min(1, artistAny) * 0.3 + (official ? 0.08 : 0) - Math.min(0.35, extra.length * 0.09);
  if (titleSim < 0.6) s -= 0.3;                                  // the song's name has to be there
  if (sp.duration_ms && c.duration_ms && !variant) {          // slowed/sped-up versions change length — don't judge them by it
    const d = Math.abs(sp.duration_ms - c.duration_ms);
    s += d < 4000 ? 0.12 : d < 15000 ? 0.04 : d > 60000 ? -0.2 : -0.06;
  } else if (!sp.duration_ms && c.duration_ms && (c.duration_ms > 8 * 60_000 || c.duration_ms < 60_000)) s -= 0.2;   // a whole mix / a snippet
  if (c.preview) s -= 0.2;
  if (variant) s -= 0.3;
  return { score: Math.round(s * 1000) / 1000, match: variant ? 'version' : official ? 'original' : 'reupload' };
}
/** Back-compat helper (SoundCloud API object). */
export function matchScore(sp: Pick<ListItem, 'title' | 'artists' | 'duration_ms'>, sc: any) {
  return scoreCandidate(sp, { title: sc.title, uploader: sc.user?.username, artist: sc.metadata_artist, duration_ms: sc.duration, preview: sc.access === 'preview' }).score;
}

const ACCEPT = 0.62, ACCEPT_RELAXED = 0.5, VERSION_OK = 0.45;   // a version is taken only when no original/re-upload exists

type Found = { via: Via; score: number; match: MatchKind; sc?: ScApiTrack; trackId?: string; jam?: JamendoTrack; label: string };

async function fromCatalog(sp: ListItem, me: number): Promise<Found[]> {
  const t = cleanTitle(sp.title); if (t.length < 2) return [];
  const rows = await q<{ id: string; title: string; artist: string; duration_ms: number | null; preview: boolean }>(`SELECT t.id, t.title, t.artist, t.duration_ms,
      coalesce((t.embed->>'preview_only')::boolean, false) preview FROM tracks t JOIN users u ON u.id=t.owner_id
    WHERE t.status IN ('ready','processing') AND NOT u.is_banned AND (t.visibility='public' OR t.owner_id=$1)
      AND (t.kind='audio' OR (t.source='soundcloud_embed' AND t.embed->>'widget_url' IS NOT NULL))
      AND (t.title ILIKE '%' || $2 || '%') LIMIT 25`, [me, t.replace(/[%_]/g, '')]);
  return rows.map((r) => ({ via: 'rubato' as Via, trackId: r.id, label: `${r.artist} — ${r.title}`, ...scoreCandidate(sp, { title: r.title, artist: r.artist, duration_ms: r.duration_ms ?? 0, preview: r.preview }) }));
}

async function fromSoundCloud(sp: ListItem, relaxed: boolean, f: typeof fetch): Promise<Found[]> {
  if (!soundCloudSearchEnabled()) return [];
  const t = cleanTitle(sp.title) || sp.title; const a = sp.artists[0] ?? '';
  const qs = [`${a} ${t}`.trim()];
  if (/[а-яё]/i.test(a)) qs.push(`${translit(a)} ${t}`);            // Скриптонит → skriptonit
  if (relaxed || !a) qs.push(t);
  if (relaxed && sp.album && sp.album !== sp.title) qs.push(`${a} ${t} ${sp.album}`);
  const out = new Map<number, Found>();
  for (const query of [...new Set(qs)]) {
    const list = await searchSoundCloudRaw(query, 15, f).catch(() => [] as ScApiTrack[]);
    for (const s of list) {
      if (out.has(s.id)) continue;
      const r = scoreCandidate(sp, { title: s.title, uploader: s.user?.username, artist: s.metadata_artist, duration_ms: s.duration, preview: s.access === 'preview' });
      out.set(s.id, { via: 'soundcloud', sc: s, label: `${s.user?.username ?? ''} — ${s.title}`, ...r });
    }
    if ([...out.values()].some((x) => x.score >= 0.9 && x.match === 'original')) break;
  }
  return [...out.values()];
}

async function fromJamendo(sp: ListItem, f: typeof fetch): Promise<Found[]> {
  if (!config.JAMENDO_CLIENT_ID) return [];
  const list = await jamendoSearch({ search: `${sp.artists[0] ?? ''} ${cleanTitle(sp.title)}`.trim(), limit: 10, groupByArtist: false }, f).catch(() => [] as JamendoTrack[]);
  return list.map((j) => ({ via: 'jamendo' as Via, jam: j, label: `${j.artist_name} — ${j.name}`, ...scoreCandidate(sp, { title: j.name, artist: j.artist_name, uploader: j.artist_name, duration_ms: j.duration * 1000 }) }));
}

const rank = (x: Found) => x.score + (x.match === 'original' ? 0.05 : 0) + (x.via === 'rubato' ? 0.03 : 0);
/** Best legal source for one song, or null. Versions (slowed, remix…) only when nothing else is there. */
export async function findSong(sp: ListItem, me: number, relaxed = false, f: typeof fetch = fetch): Promise<Found | null> {
  const accept = relaxed ? ACCEPT_RELAXED : ACCEPT;
  const pick = (all: Found[]) => {
    const good = all.filter((x) => x.match !== 'version' && x.score >= accept).sort((a, b) => rank(b) - rank(a));
    return good[0] ?? null;
  };
  const cat = await fromCatalog(sp, me).catch(() => []);
  const c = pick(cat); if (c && c.score >= 0.85 && c.match === 'original') return c;   // already in Rubato and it's the real thing
  const sc = await fromSoundCloud(sp, relaxed, f);
  const all = [...cat, ...sc];
  let best = pick(all);
  if (!best || best.score < 0.75) { const jm = await fromJamendo(sp, f); all.push(...jm); best = pick(all); }
  if (best) return best;
  // nothing but other versions — take the closest one, clearly labelled
  const ver = all.filter((x) => x.match === 'version' && x.score + 0.3 >= 0.8 && x.score >= VERSION_OK - 0.3).sort((a, b) => b.score - a.score)[0];
  return ver ?? null;
}

/** Candidates for the "pick it yourself" sheet. */
export async function candidatesFor(sp: ListItem, me: number, f: typeof fetch = fetch) {
  const all = [...await fromCatalog(sp, me).catch(() => []), ...await fromSoundCloud(sp, true, f)];
  return all.filter((x) => x.score > 0.1).sort((a, b) => rank(b) - rank(a)).slice(0, 10).map((x) => ({
    via: x.via, score: x.score, match: x.match, track_id: x.trackId ?? null, sc_id: x.sc ? String(x.sc.id) : null,
    title: x.sc?.title ?? x.label.split(' — ').slice(1).join(' — '), artist: x.sc ? (x.sc.metadata_artist || x.sc.user?.username || '') : x.label.split(' — ')[0],
    duration_ms: x.sc?.duration ?? null, cover: x.sc?.artwork_url ?? null, preview: x.sc?.access === 'preview',
  }));
}

/** Stores the chosen source as a Rubato track (SoundCloud → embed row; Jamendo → licensed upload) and returns its id. */
async function materialise(found: Found, sp: ListItem, me: number, f: typeof fetch) {
  if (found.trackId) return found.trackId;
  if (found.sc) {
    // proper names from the list for a new row (only when it's the song itself, not a slowed/remix version)
    const names = sp.artists.length && found.match !== 'version' ? { title: cleanTitle(sp.title) || sp.title, artist: sp.artists.join(', ') } : undefined;
    return (await saveSoundCloudFromApi(me, String(found.sc.id), false, f, found.sc, names)).id;
  }
  if (found.jam) return (await importJamendoTrack(found.jam, f)).id;
  throw new Error('no source');
}

// ---------- persistence ----------
const listeners = new Map<string, (r: ImportRow) => void>();
const running = new Set<string>();
export const onImportProgress = (id: string, fn: (r: ImportRow) => void) => { listeners.set(id, fn); };
export const getImportRow = (id: string) => one<ImportRow>('SELECT * FROM music_imports WHERE id=$1', [id]);
async function save(r: ImportRow, fields: (keyof ImportRow)[]) {
  const sets = fields.map((f, i) => `${f}=$${i + 2}`).join(', ');
  await q(`UPDATE music_imports SET ${sets}, updated_at=now() WHERE id=$1`, [r.id, ...fields.map((f) => (f === 'items' ? JSON.stringify(r.items) : (r as any)[f]))]);
  listeners.get(r.id)?.(r);
  if (r.status === 'done' || r.status === 'error') listeners.delete(r.id);
}

// titles only (in order): stays the same however the artists column was split
const sourceKey = (items: ListItem[]) => 'list:' + crypto.createHash('sha1').update(items.map((i) => i.spotify_id || norm(i.title)).join('\n')).digest('hex').slice(0, 20);

export type ImportInput = { link: { kind: SpotifyKind; id: string } } | { list: ParsedList };
/** Starts (or re-runs) an import. The same source again → the same import & playlist, only missing songs are searched again. */
export async function startImport(userId: number, input: ImportInput, o: { toLibrary?: boolean; fetchImpl?: typeof fetch } = {}): Promise<ImportRow> {
  const source = 'link' in input ? `spotify:${input.link.kind}:${input.link.id}` : sourceKey(input.list.items);
  const prev = await one<ImportRow>('SELECT * FROM music_imports WHERE user_id=$1 AND source=$2 ORDER BY created_at DESC LIMIT 1', [userId, source]);
  if (prev && running.has(prev.id)) return prev;
  const busy = await one<{ id: string }>(`SELECT id FROM music_imports WHERE user_id=$1 AND status IN ('reading','matching') AND updated_at > now() - interval '3 minutes'`, [userId]);
  if (busy && running.has(busy.id)) throw Object.assign(new Error('Уже идёт другой импорт — дождитесь окончания'), { code: 'import_busy' });
  let row: ImportRow;
  if (prev) {
    prev.items = prev.items.map((i) => (i.state === 'found' ? i : { ...i, state: 'pending' as const }));
    if ('list' in input) mergeItems(prev, input.list.items);
    prev.status = 'link' in input ? 'reading' : 'matching'; prev.error = null; prev.error_code = null;
    if (o.toLibrary !== undefined) prev.to_library = o.toLibrary;
    await save(prev, ['items', 'status', 'error', 'error_code', 'to_library']);
    row = prev;
  } else {
    const id = newId();
    const items: ImportItem[] = 'list' in input ? input.list.items.slice(0, MAX_IMPORT).map((i) => ({ ...i, state: 'pending' })) : [];
    await q(`INSERT INTO music_imports(id, user_id, source, kind, name, status, to_library, items) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, userId, source, 'link' in input ? input.link.kind : 'list', 'list' in input ? input.list.name.slice(0, 120) : '', 'link' in input ? 'reading' : 'matching', o.toLibrary !== false, JSON.stringify(items)]);
    row = (await getImportRow(id))!;
  }
  runImport(row.id, { fetchImpl: o.fetchImpl }).catch((e) => logError('import', e));
  return row;
}

/** Keeps already found songs (by Spotify id or name) when the source list is read again. */
function mergeItems(r: ImportRow, fresh: ListItem[]) {
  const key = (i: ListItem) => i.spotify_id || `${norm(i.artists.join(' '))}|${norm(i.title)}`;
  const old = new Map(r.items.map((i) => [key(i), i]));
  r.items = fresh.slice(0, MAX_IMPORT).map((i) => { const o = old.get(key(i)); return o && o.state === 'found' ? { ...i, ...o, title: i.title || o.title } : { ...i, state: 'pending' as const }; });
}

export async function runImport(id: string, o: { fetchImpl?: typeof fetch; relaxed?: boolean } = {}) {
  if (running.has(id)) return;
  running.add(id);
  const f = o.fetchImpl ?? fetch;
  const r = (await getImportRow(id))!;
  try {
    if (r.status === 'reading') {
      const [, kind, sid] = r.source.split(':');
      const list = await readSpotify(kind as SpotifyKind, sid, f);
      Object.assign(r, { name: list.name.slice(0, 120), owner: list.owner, image: list.image });
      mergeItems(r, list.items);
      r.status = 'matching';
      await save(r, ['name', 'owner', 'image', 'items', 'status']);
    }
    // links from a pasted list: fill in titles (Spotify oEmbed gives the name of a single track)
    const noTitle = r.items.filter((i) => !i.title && i.spotify_id).map((i) => i.spotify_id!);
    if (noTitle.length) {
      const names = await titlesFor([...new Set(noTitle)], f);
      for (const i of r.items) if (!i.title && i.spotify_id) { i.title = names.get(i.spotify_id) ?? ''; if (!i.title) i.state = 'missing'; }
      await save(r, ['items']);
    }
    let next = 0; let lastSave = Date.now();
    const pending = r.items.map((_, k) => k).filter((k) => r.items[k].state === 'pending');
    const work = async () => {
      while (next < pending.length) {
        const k = pending[next++]; const it = r.items[k];
        try {
          const found = await findSong(it, r.user_id, o.relaxed || it.relaxed, f);
          if (found) Object.assign(it, { state: 'found', track_id: await materialise(found, it, r.user_id, f), via: found.via, match: found.match, score: found.score });
          else it.state = 'missing';
        } catch (e) { logError('import_item', e, { title: it.title }); it.state = 'missing'; }
        if (Date.now() - lastSave > 2000) { lastSave = Date.now(); await save(r, ['items']); }
      }
    };
    await Promise.all([work(), work(), work()]);
    await finish(r);
    r.status = 'done';
    await save(r, ['items', 'status', 'playlist_id']);
  } catch (e: any) {
    r.status = 'error'; r.error = e?.message ?? 'Ошибка импорта'; r.error_code = e?.code ?? 'import_failed';
    if (e?.meta) Object.assign(r, { name: String(e.meta.name ?? '').slice(0, 120), owner: e.meta.owner ?? null, image: e.meta.image ?? null });   // show which playlist it was
    await save(r, ['status', 'error', 'error_code', 'items', 'name', 'owner', 'image']).catch(() => {});
  } finally { running.delete(id); }
}

/** Library + playlist in the original order. Re-import: the same playlist is rebuilt, songs the user added stay after. */
async function finish(r: ImportRow) {
  const ids = [...new Set(r.items.filter((i) => i.state === 'found' && i.track_id).map((i) => i.track_id!))];
  if (r.to_library && ids.length) await q(`INSERT INTO library_items(user_id, track_id) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`, [r.user_id, ids]);
  if (r.kind === 'track' || !ids.length) return;
  let pid = r.playlist_id && (await one<{ id: string }>('SELECT id FROM playlists WHERE id=$1 AND owner_id=$2', [r.playlist_id, r.user_id]))?.id;
  const found = r.items.filter((i) => i.state === 'found').length;
  const desc = `Перенесено из ${r.source.startsWith('spotify') ? 'Spotify' : 'списка'}${r.owner ? ` · ${r.owner}` : ''} · нашлось ${found} из ${r.items.length}`;
  if (!pid) {
    pid = newId();
    await q(`INSERT INTO playlists(id, owner_id, title, description, visibility, kind) VALUES ($1,$2,$3,$4,'private','playlist')`, [pid, r.user_id, (r.name || 'Из Spotify').slice(0, 100), desc.slice(0, 500)]);
    let cover = false;
    if (r.image && /^https:\/\/([a-z0-9-]+\.)*(scdn\.co|spotifycdn\.com)\//.test(r.image)) {
      try { const res = await fetch(r.image, { signal: AbortSignal.timeout(8000) }); if (res.ok) { const key = `playlists/${pid}-sp.webp`; await saveImage(key, Buffer.from(await res.arrayBuffer())); await q('UPDATE playlists SET cover_key=$2 WHERE id=$1', [pid, key]); cover = true; } } catch { /* collage */ }
    }
    if (!cover) await scheduleCollage(pid).catch(() => {});
  } else await q('UPDATE playlists SET description=$2, updated_at=now() WHERE id=$1', [pid, desc.slice(0, 500)]);
  const current = (await q<{ track_id: string }>('SELECT track_id FROM playlist_tracks WHERE playlist_id=$1 ORDER BY position', [pid])).map((x) => x.track_id);
  const extra = current.filter((t) => !ids.includes(t));
  const order = [...ids, ...extra];
  await q('DELETE FROM playlist_tracks WHERE playlist_id=$1', [pid]);
  await q(`INSERT INTO playlist_tracks(playlist_id, track_id, position) SELECT $1, t, n FROM unnest($2::text[]) WITH ORDINALITY AS x(t, n)`, [pid, order]);
  if (current.join() !== order.join()) await scheduleCollage(pid).catch(() => {});
  r.playlist_id = pid;
}

/** Search again for the songs that weren't found — wider queries, a slightly lower bar. */
export async function retryMissing(r: ImportRow) {
  if (running.has(r.id)) return r;
  r.items = r.items.map((i) => (i.state === 'missing' && i.title ? { ...i, state: 'pending' as const, relaxed: true } : i));
  r.status = 'matching'; r.error = null;
  await save(r, ['items', 'status', 'error']);
  runImport(r.id).catch(() => {});
  return r;
}

/** The user picked a source for one song by hand. */
export async function pickFor(r: ImportRow, idx: number, choice: { sc_id?: string; track_id?: string }, f: typeof fetch = fetch) {
  const it = r.items[idx]; if (!it) throw new Error('Нет такого трека');
  let tid: string;
  if (choice.track_id) {
    const t = await one<{ id: string }>(`SELECT id FROM tracks WHERE id=$1 AND status IN ('ready','processing') AND (visibility='public' OR owner_id=$2)`, [choice.track_id, r.user_id]);
    if (!t) throw new Error('Трек недоступен');
    tid = t.id;
  } else if (choice.sc_id) tid = (await saveSoundCloudFromApi(r.user_id, choice.sc_id, false, f)).id;
  else throw new Error('Ничего не выбрано');
  Object.assign(it, { state: 'found', track_id: tid, via: 'manual', match: 'original', score: 1 });
  await finish(r);
  await save(r, ['items', 'playlist_id']);
  return r;
}

export async function addAllToLibrary(r: ImportRow) {
  const ids = [...new Set(r.items.filter((i) => i.state === 'found' && i.track_id).map((i) => i.track_id!))];
  if (ids.length) await q(`INSERT INTO library_items(user_id, track_id) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`, [r.user_id, ids]);
  r.to_library = true; await save(r, ['to_library']);
  return ids.length;
}

/** After a restart: carry on with imports that were in progress. */
export async function resumeImports() {
  const rows = await q<{ id: string }>(`SELECT id FROM music_imports WHERE status IN ('reading','matching') AND updated_at > now() - interval '2 days'`);
  for (const r of rows) runImport(r.id).catch(() => {});
  return rows.length;
}

export async function importView(r: ImportRow, me: number, full = true) {
  const ids = [...new Set(r.items.map((i) => i.track_id).filter(Boolean) as string[])];
  const tracks = full && ids.length ? new Map((await q(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.id = ANY($2::text[])`, [me, ids])).map((t: any) => [t.id, serializeTrack(t, me)])) : new Map();
  const found = r.items.filter((i) => i.state === 'found').length;
  const missing = r.items.filter((i) => i.state === 'missing').length;
  const inLib = ids.length ? (await one<{ n: number }>('SELECT count(*)::int n FROM library_items WHERE user_id=$1 AND track_id = ANY($2::text[])', [me, ids]))?.n ?? 0 : 0;
  return {
    id: r.id, status: r.status, kind: r.kind, source: r.source, name: r.name, owner: r.owner, image: r.image, error: r.error, error_code: r.error_code,
    total: r.items.length, done: found + missing, found, missing, in_library: inLib, to_library: r.to_library, playlist_id: r.playlist_id,
    running: running.has(r.id), created_at: r.created_at,
    items: full ? r.items.map((i, k) => ({ idx: k, title: i.title, artists: i.artists, album: i.album ?? null, state: i.state, via: i.via ?? null, match: i.match ?? null, track: i.track_id ? tracks.get(i.track_id) ?? null : null })) : undefined,
  };
}

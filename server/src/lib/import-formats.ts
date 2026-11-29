/**
 * Track lists from files and pasted text — the way to bring a whole playlist over when Spotify's API won't hand it out:
 *  • Exportify CSV (exportify.net — exports your own playlists through your Spotify account),
 *  • Spotify's own account data export (Settings → Privacy → «Download your data»): Playlist*.json, YourLibrary.json,
 *  • any CSV with title/artist columns (TuneMyMusic, Soundiiz, spreadsheets),
 *  • plain text: «Artist — Title» per line, or Spotify track links (what Ctrl+C on selected tracks gives).
 */
export interface ListItem { title: string; artists: string[]; album?: string | null; duration_ms?: number; spotify_id?: string | null }
export interface ParsedList { name: string; items: ListItem[]; total: number }

const splitArtists = (s: string) => s.split(/\s*(?:,|;|&| feat\.? | ft\.? | x )\s*/i).map((a) => a.trim()).filter(Boolean);
const trackIdFromUri = (u?: string | null) => u?.match(/(?:spotify:track:|open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/)([A-Za-z0-9]{10,32})/)?.[1] ?? null;

/** RFC 4180-ish CSV (quotes, escaped quotes, newlines inside quotes); auto-detects , ; or tab. */
export function parseCsv(text: string): string[][] {
  const head = text.slice(0, 2000);
  const delim = [',', ';', '\t'].map((d) => [d, head.split('\n')[0].split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = []; let row: string[] = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
    if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cur += c;
  }
  row.push(cur); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

function fromCsv(text: string, name: string): ParsedList[] {
  const rows = parseCsv(text.replace(/^﻿/, ''));
  if (rows.length < 2) return [];
  const h = rows[0].map((x) => x.trim().toLowerCase());
  const col = (...names: RegExp[]) => { for (const n of names) { const i = h.findIndex((x) => n.test(x)); if (i >= 0) return i; } return -1; };   // patterns in priority order
  const ti = col(/^track name$/, /^track$/, /^title$/, /^song$/, /^name$/, /название|трек|песня/, /track.?name|song.?name|title/);
  const ai = col(/^artist name\(s\)$/, /^artist$/, /^artists$/, /исполнитель|артист/, /^(?!.*uri).*artist/);
  if (ti < 0) return [];
  const al = col(/^album name$/, /^album$/, /альбом/, /^(?!.*(uri|artist|image|date)).*album/);
  const du = col(/duration \(ms\)/, /^duration_ms$/, /^duration$/, /длительность/);
  const uri = col(/^track uri$/, /^uri$/, /spotify.?uri|track.?url|^url$/);
  const pl = col(/^playlist name$/, /^playlist$/, /плейлист/);
  const groups = new Map<string, ListItem[]>();
  for (const r of rows.slice(1)) {
    const title = (r[ti] ?? '').trim(); if (!title) continue;
    let dur = du >= 0 ? Number(String(r[du]).replace(/[^\d:.]/g, '')) : 0;
    if (du >= 0 && /:/.test(r[du] ?? '')) { const [m, s] = String(r[du]).split(':').map(Number); dur = (m * 60 + s) * 1000; }
    else if (dur && dur < 10_000) dur *= 1000;          // seconds → ms
    const item: ListItem = { title, artists: ai >= 0 ? splitArtists(r[ai] ?? '') : [], album: al >= 0 ? (r[al] || null) : null, duration_ms: dur || 0, spotify_id: uri >= 0 ? trackIdFromUri(r[uri]) : null };
    const g = pl >= 0 && r[pl]?.trim() ? r[pl].trim() : name;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(item);
  }
  return [...groups].map(([n, items]) => ({ name: n, items, total: items.length }));
}

function fromJson(text: string, name: string): ParsedList[] {
  let j: any; try { j = JSON.parse(text.replace(/^﻿/, '')); } catch { return []; }
  const out: ParsedList[] = [];
  // Spotify account data: Playlist1.json
  for (const p of Array.isArray(j?.playlists) ? j.playlists : []) {
    const items: ListItem[] = (p.items ?? []).map((x: any) => x?.track).filter((t: any) => t?.trackName)
      .map((t: any) => ({ title: String(t.trackName), artists: splitArtists(String(t.artistName ?? '')), album: t.albumName ?? null, duration_ms: 0, spotify_id: trackIdFromUri(t.trackUri) }));
    if (items.length) out.push({ name: String(p.name ?? 'Плейлист'), items, total: items.length });
  }
  // Spotify account data: YourLibrary.json (liked songs)
  if (Array.isArray(j?.tracks)) {
    const items: ListItem[] = j.tracks.filter((t: any) => t?.track).map((t: any) => ({ title: String(t.track), artists: splitArtists(String(t.artist ?? '')), album: t.album ?? null, duration_ms: 0, spotify_id: trackIdFromUri(t.uri) }));
    if (items.length) out.push({ name: 'Любимые треки Spotify', items, total: items.length });
  }
  // a plain array of {title|name|track, artist|artists}
  if (Array.isArray(j)) {
    const items: ListItem[] = j.map((t: any) => ({ title: String(t.title ?? t.name ?? t.track ?? t.trackName ?? ''), artists: Array.isArray(t.artists) ? t.artists.map((a: any) => String(a.name ?? a)) : splitArtists(String(t.artist ?? t.artistName ?? '')), album: t.album ?? null, duration_ms: Number(t.duration_ms) || 0 }))
      .filter((t: ListItem) => t.title);
    if (items.length) out.push({ name, items, total: items.length });
  }
  return out;
}

/** «Artist — Title», «1. Artist - Title», «Title» (and lines with Spotify track links: titles are filled in later). */
export function fromText(text: string, name = 'Из Spotify'): ParsedList[] {
  const lines = text.split(/\r?\n|\s+(?=https?:\/\/open\.spotify\.com)/).map((l) => l.trim()).filter(Boolean);
  const items: ListItem[] = [];
  for (const l of lines) {
    const id = trackIdFromUri(l);
    if (id) { items.push({ title: '', artists: [], spotify_id: id }); continue; }
    if (/^https?:\/\//.test(l)) continue;
    const s = l.replace(/^\d+[.)]\s*/, '').replace(/\s+\(?\d{1,2}:\d{2}\)?$/, '').trim();
    const m = s.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    items.push(m ? { title: m[2].trim(), artists: splitArtists(m[1]) } : { title: s, artists: [] });
  }
  return items.length ? [{ name, items, total: items.length }] : [];
}

/** Detects the format by name/content. Several playlists → the caller lets the user pick. */
export function parseListFile(text: string, filename = ''): ParsedList[] {
  const base = filename.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim() || 'Из Spotify';
  const t = text.trimStart();
  if (/\.json$/i.test(filename) || t.startsWith('{') || t.startsWith('[')) { const r = fromJson(text, base); if (r.length) return r; }
  if (/\.(csv|tsv)$/i.test(filename) || /^﻿?"?(track uri|track name|title|artist|название|spotify)/i.test(t)) { const r = fromCsv(text, base); if (r.length) return r; }
  return fromText(text, /\.txt$/i.test(filename) ? base : 'Из Spotify');
}

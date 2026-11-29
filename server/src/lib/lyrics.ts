/**
 * Lyrics for any track from LRCLIB (https://lrclib.net) — an open, community-maintained lyrics database with
 * time-synced (LRC) texts. Owner-added lyrics always win. Results are cached per track (also "not found", re-checked
 * after a week). The admin can switch the source off globally (setting `lyrics_external`) or hide a single text.
 */
import { q, one } from '../db/index.js';
import { parseLrc, lrcToPlain, type LyricLine } from './lrc.js';
import { getSettings } from './settings.js';
import { config } from '../config.js';
import { cleanTitle, norm } from './music-import.js';

const UA = 'Rubato music bot (https://t.me/RubatoSy_bot)';
const RECHECK_DAYS = 7;
const VARIANT = /\b(slowed|sped ?up|speed ?up|nightcore|reverb|8d|daycore)\b/i;
const JUNK = /\s*[([][^)\]]*(official|video|audio|lyric|клип|премьера|prod|slowed|sped|speed|reverb|nightcore|remix|8d|free|download|hq|hd|bass)[^)\]]*[)\]]/gi;

interface LrcHit { id: number; trackName: string; artistName: string; duration: number; instrumental: boolean; plainLyrics: string | null; syncedLyrics: string | null }
export interface FoundLyrics { status: 'found' | 'none' | 'instrumental'; plain: string | null; synced: LyricLine[] | null; source_id: number | null }

/** Possible (artist, title) pairs: "Artist - Title" uploads are split, junk like (prod. …), [Official Video] removed. */
export function nameGuesses(title: string, artist: string) {
  const stripped = title.replace(JUNK, '')
    .replace(/\b(tik ?tok|slowed|sped ?up|speed ?up|nightcore|reverb|remix|version|edit|bass ?boosted|8d|lyrics?|текст|клип|official|video|audio)\b(\s+(version|edit|remix))?\s*$/gi, '')
    .replace(/\s+/g, ' ').replace(/[\s\-–—|]+$/, '').trim();
  const t = cleanTitle(stripped) || stripped;
  const out: { artist: string; title: string }[] = [];
  const m = t.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) out.push({ artist: m[1].trim(), title: m[2].trim() });
  out.push({ artist: artist.trim(), title: t });
  if (m) out.push({ artist: m[2].trim(), title: m[1].trim() });            // "Title - Artist"
  return out.filter((g) => g.title.length > 0);
}

const tok = (s: string) => new Set(norm(s).split(' ').filter((w) => w.length > 1 || /\d/.test(w)));
const ov = (a: Set<string>, b: Set<string>) => { if (!a.size) return 0; let n = 0; for (const w of a) if (b.has(w)) n++; return n / a.size; };

export function pickHit(hits: LrcHit[], g: { artist: string; title: string }, durSec: number | null): LrcHit | null {
  let best: { h: LrcHit; s: number } | null = null;
  for (const h of hits) {
    if (!h.plainLyrics && !h.syncedLyrics && !h.instrumental) continue;
    const ts = Math.min(ov(tok(g.title), tok(h.trackName)), ov(tok(h.trackName), tok(g.title)) + 0.2);
    // artists one by one: "MiyaGi & Эндшпиль" ↔ "Miyagi & Endspiel", "A x B" ↔ "A, B"
    const parts = (x: string) => x.split(/\s*(?:,|&|\/| x | feat\.? | ft\.? | и | and )\s*/i).filter(Boolean);
    const hArt = tok(h.artistName);
    const as = Math.max(ov(hArt, tok(`${g.artist} ${g.title}`)), ov(tok(g.artist), hArt), ...parts(g.artist).map((p) => ov(tok(p), hArt)), ...parts(h.artistName).map((p) => ov(tok(p), tok(g.artist))));
    if (ts < 0.75) continue;
    let s = ts * 0.6 + as * 0.4;
    if (durSec && h.duration) { const d = Math.abs(durSec - h.duration); s += d <= 3 ? 0.15 : d <= 10 ? 0.05 : d > 40 ? -0.2 : 0; }
    if (h.syncedLyrics) s += 0.03;
    if (as < 0.5 && !(durSec && Math.abs(durSec - h.duration) <= 3)) continue;   // the right song, not a namesake
    if (!best || s > best.s) best = { h, s };
  }
  return best && best.s >= 0.7 ? best.h : null;
}

async function lrclib(path: string, f: typeof fetch): Promise<any> {
  const r = await f(`https://lrclib.net/api/${path}`, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(7000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`LRCLIB ${r.status}`);
  return r.json();
}

/** Looks a track up in LRCLIB. Slowed / sped-up versions get their timings stretched to the track's length. */
export async function fetchLyrics(t: { title: string; artist: string; duration_ms: number | null; preview?: boolean }, f: typeof fetch = fetch): Promise<FoundLyrics> {
  const durSec = t.duration_ms && !t.preview ? Math.round(t.duration_ms / 1000) : null;
  const variant = VARIANT.test(t.title);
  for (const g of nameGuesses(t.title, t.artist)) {
    let hit: LrcHit | null = null;
    if (durSec && !variant) {
      const qs = new URLSearchParams({ artist_name: g.artist, track_name: g.title, duration: String(durSec) });
      const h = await lrclib(`get?${qs}`, f).catch(() => null);
      if (h && pickHit([h], g, durSec)) hit = h;
    }
    if (!hit) {
      const list = await lrclib(`search?${new URLSearchParams({ track_name: g.title, artist_name: g.artist })}`, f).catch(() => null);
      hit = pickHit(Array.isArray(list) ? list : [], g, variant ? null : durSec);
    }
    if (!hit) {
      const list = await lrclib(`search?${new URLSearchParams({ q: `${g.artist} ${g.title}` })}`, f).catch(() => null);
      hit = pickHit(Array.isArray(list) ? list : [], g, variant ? null : durSec);
    }
    if (!hit) {
      // by the title alone — accepted only with a matching artist part or the exact length
      const list = await lrclib(`search?${new URLSearchParams({ track_name: g.title })}`, f).catch(() => null);
      hit = pickHit(Array.isArray(list) ? list.slice(0, 20) : [], g, variant ? null : durSec);
    }
    if (!hit) continue;
    if (hit.instrumental && !hit.plainLyrics) return { status: 'instrumental', plain: null, synced: null, source_id: hit.id };
    let synced = hit.syncedLyrics ? parseLrc(hit.syncedLyrics) : null;
    if (synced && variant && t.duration_ms && hit.duration) {
      const k = t.duration_ms / (hit.duration * 1000);
      synced = k > 0.6 && k < 1.6 ? synced.map((l) => ({ ...l, t: Math.round(l.t * k) })) : null;
    } else if (synced && durSec && hit.duration && Math.abs(durSec - hit.duration) > 4) synced = null;   // another cut of the song: the text fits, the timings don't
    const plain = hit.plainLyrics?.trim() || (synced ? lrcToPlain(synced) : null);
    return { status: 'found', plain, synced, source_id: hit.id };
  }
  return { status: 'none', plain: null, synced: null, source_id: null };
}

export const externalLyricsEnabled = async () => config.NODE_ENV !== 'test' && (await getSettings()).lyrics_external !== false;   // tests never call the network

/** Cached lookup for a stored track (null = switched off / hidden). */
export async function lyricsFor(t: { id: string; title: string; artist: string; duration_ms: number | null; embed?: any }, f: typeof fetch = fetch) {
  if (!(await externalLyricsEnabled())) return null;
  const c = await one<{ status: string; plain: string | null; synced: LyricLine[] | null; hidden: boolean; fresh: boolean }>(
    `SELECT status, plain, synced, hidden, fetched_at > now() - interval '${RECHECK_DAYS} days' fresh FROM lyrics_cache WHERE track_id=$1`, [t.id]);
  if (c?.hidden) return null;
  if (c && (c.status !== 'none' || c.fresh)) return c.status === 'found' ? { plain: c.plain, synced: c.synced } : null;
  let r: FoundLyrics;
  try { r = await fetchLyrics({ title: t.title, artist: t.artist, duration_ms: t.duration_ms, preview: !!t.embed?.preview_only }, f); }
  catch { return null; }                                                   // network trouble: try again next time
  await q(`INSERT INTO lyrics_cache(track_id, status, plain, synced, source_id) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (track_id) DO UPDATE SET status=EXCLUDED.status, plain=EXCLUDED.plain, synced=EXCLUDED.synced, source_id=EXCLUDED.source_id, fetched_at=now()`,
    [t.id, r.status, r.plain, r.synced ? JSON.stringify(r.synced) : null, r.source_id]);
  return r.status === 'found' ? { plain: r.plain, synced: r.synced } : null;
}

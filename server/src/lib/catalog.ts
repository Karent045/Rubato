/**
 * Ready-made catalog of LICENSED music.
 * Source 1: Jamendo (https://www.jamendo.com) — independent artists publishing under Creative Commons.
 *   We only import tracks whose `audiodownload_allowed` is true, and we keep the license + attribution
 *   on every track (shown in the UI). Note: many CC licenses are NonCommercial (BY-NC*) — fine for a free
 *   service; for a paid/ad-supported service filter them out with JAMENDO_COMMERCIAL_ONLY or buy Jamendo Licensing.
 * Source 2: a local folder of files you have rights to (scripts/import-folder.ts).
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import { one } from '../db/index.js';
import { createUploadedTrack } from '../routes/upload.js';
import { badRequest } from './errors.js';

export async function catalogOwnerId(): Promise<number> {
  const u = await one<{ id: number }>('SELECT id FROM users WHERE tg_id = 0');
  if (!u) throw new Error('catalog owner missing (migration 002 not applied)');
  return u.id;
}

export interface JamendoTrack {
  id: string; name: string; duration: number; artist_name: string; album_name?: string; image?: string; album_image?: string;
  audio: string; audiodownload: string; audiodownload_allowed: boolean; license_ccurl?: string; shareurl?: string;
  musicinfo?: { vocalinstrumental?: string; speed?: string; tags?: { genres?: string[]; instruments?: string[]; vartags?: string[] } };
}

export const JAMENDO_GENRES = [
  { tag: 'pop', title: 'Поп' }, { tag: 'rock', title: 'Рок' }, { tag: 'electronic', title: 'Электроника' }, { tag: 'hiphop', title: 'Хип-хоп' },
  { tag: 'lounge', title: 'Лаунж' }, { tag: 'ambient', title: 'Эмбиент' }, { tag: 'jazz', title: 'Джаз' }, { tag: 'classical', title: 'Классика' },
  { tag: 'indie', title: 'Инди' }, { tag: 'soundtrack', title: 'Саундтреки' }, { tag: 'rnb', title: 'R&B' }, { tag: 'chillout', title: 'Чилаут' },
  { tag: 'house', title: 'Хаус' }, { tag: 'metal', title: 'Метал' }, { tag: 'folk', title: 'Фолк' }, { tag: 'reggae', title: 'Регги' },
];

/** Maps Jamendo genre / mood tags to our mood ids. */
export function moodFromTags(tags: string[], speed?: string): string | null {
  const t = new Set(tags.map((x) => x.toLowerCase()));
  const has = (...xs: string[]) => xs.some((x) => t.has(x));
  if (has('party', 'dance', 'house', 'disco', 'edm')) return 'party';
  if (has('workout', 'sport', 'motivational', 'powerful', 'metal', 'drumnbass')) return 'gym';
  if (has('romantic', 'love', 'sensual')) return 'love';
  if (has('sad', 'melancholic', 'melancholy', 'emotional', 'dark')) return 'depression';
  if (has('night', 'nocturnal', 'synthwave', 'darkwave', 'trip hop', 'triphop')) return 'drift';
  if (has('focus', 'study', 'concentration', 'minimal', 'piano', 'classical', 'lofi', 'lo-fi')) return 'study';
  if (has('calm', 'relaxing', 'peaceful', 'ambient', 'chillout', 'lounge', 'meditation', 'soft')) return 'sleep';
  if (has('energetic', 'happy', 'upbeat', 'rock', 'punk', 'uplifting') || speed === 'high' || speed === 'veryhigh') return 'party';
  return null;
}

export function licenseName(url?: string) {
  const m = url?.match(/licenses\/([a-z-]+)\/([\d.]+)/i);
  return m ? `CC ${m[1].toUpperCase()} ${m[2]}` : 'Creative Commons';
}

export async function jamendoSearch(p: { search?: string; tags?: string; lang?: string; order?: string; limit?: number; offset?: number; groupByArtist?: boolean }, fetchImpl: typeof fetch = fetch) {
  if (!config.JAMENDO_CLIENT_ID) throw badRequest('Не задан JAMENDO_CLIENT_ID. Получите бесплатный ключ на devportal.jamendo.com и добавьте в .env');
  const qs = new URLSearchParams({
    client_id: config.JAMENDO_CLIENT_ID, format: 'json', limit: String(Math.min(200, p.limit ?? 30)), offset: String(p.offset ?? 0),
    include: 'musicinfo licenses', audioformat: 'mp32', audiodlformat: 'mp32', imagesize: '600',
    order: p.order ?? 'popularity_total',
  });
  if (p.groupByArtist !== false) qs.set('groupby', 'artist_id');
  if (p.lang) qs.set('lang', p.lang); // language of the lyrics (ru, en, fr…)
  if (p.search) qs.set('search', p.search);
  if (p.tags) qs.set('fuzzytags', p.tags);
  const r = await fetchImpl(`https://api.jamendo.com/v3.0/tracks/?${qs}`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw badRequest(`Jamendo ответил ${r.status}`);
  const j: any = await r.json();
  if (j.headers?.status !== 'success') throw badRequest(`Jamendo: ${j.headers?.error_message || 'ошибка запроса'}`);
  return (j.results as JamendoTrack[]).filter((t) => t.audiodownload_allowed && t.audiodownload);
}

/** Downloads one Jamendo track and hands it to the normal processing pipeline (validation, FFmpeg, waveform). */
export async function importJamendoTrack(t: JamendoTrack, fetchImpl: typeof fetch = fetch) {
  const exists = await one(`SELECT id FROM tracks WHERE external_provider='jamendo' AND external_id=$1 AND status <> 'removed'`, [String(t.id)]);
  if (exists) return { skipped: true as const, id: exists.id as string };
  if (!t.audiodownload_allowed || !t.audiodownload) throw new Error('download not allowed by the artist');
  const tmp = path.join(config.TMP_DIR, `jam-${t.id}-${Date.now()}.mp3`);
  await fsp.mkdir(config.TMP_DIR, { recursive: true });
  try {
    const r = await fetchImpl(t.audiodownload, { signal: AbortSignal.timeout(120_000) });
    if (!r.ok || !r.body) throw new Error(`download failed: ${r.status}`);
    await pipeline(Readable.fromWeb(r.body as any), fs.createWriteStream(tmp));
    let cover: Buffer | null = null;
    const img = t.album_image || t.image;
    if (img && /^https:\/\/([a-z0-9-]+\.)*jamendo\.com\//.test(img)) {
      try { const ir = await fetchImpl(img, { signal: AbortSignal.timeout(15000) }); if (ir.ok) cover = Buffer.from(await ir.arrayBuffer()); } catch { /* optional */ }
    }
    const tags = [...(t.musicinfo?.tags?.genres ?? []), ...(t.musicinfo?.tags?.vartags ?? [])];
    const genre = t.musicinfo?.tags?.genres?.[0] ?? null;
    const lic = t.license_ccurl || '';
    const id = await createUploadedTrack({
      ownerId: await catalogOwnerId(), filePath: tmp, originalName: `${t.artist_name} - ${t.name}.mp3`, source: 'catalog',
      title: t.name, artist: t.artist_name, album: t.album_name || undefined, mood: moodFromTags(tags, t.musicinfo?.speed),
      visibility: 'public', allowSave: true, rightsConfirmed: true, coverBuf: cover, genre,
      license: { name: licenseName(lic), url: lic || null, attribution: `«${t.name}» — ${t.artist_name}, Jamendo`, provider: 'jamendo', externalId: String(t.id), sourceUrl: t.shareurl ?? `https://www.jamendo.com/track/${t.id}` },
    });
    return { skipped: false as const, id };
  } finally {
    await fsp.rm(tmp, { force: true }).catch(() => {});
  }
}

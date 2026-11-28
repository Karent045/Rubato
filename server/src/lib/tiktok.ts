/**
 * TikTok integration using ONLY officially published endpoints.
 * - Metadata: public oEmbed API (https://developers.tiktok.com/doc/embed-videos/)
 * - Playback: official embed player (https://www.tiktok.com/player/v1/{id})
 * We deliberately do NOT download or extract audio from TikTok: content there is protected by
 * TikTok's terms and the rights holders. Users can upload their OWN video file instead.
 */
const TIKTOK_RE = /^https?:\/\/(?:www\.|m\.|vm\.|vt\.)?tiktok\.com\/[^\s]+$/i;

export function isTikTokUrl(s: string) { return TIKTOK_RE.test(s.trim()); }
export function extractTikTokUrl(text: string) {
  const m = text.match(/https?:\/\/(?:www\.|m\.|vm\.|vt\.)?tiktok\.com\/[^\s]+/i);
  return m?.[0];
}
export function videoIdFromUrl(url: string) { return url.match(/\/video\/(\d{8,})/)?.[1]; }

export interface TikTokMeta {
  url: string; title: string; author: string; authorUrl?: string; thumbnail?: string;
  videoId?: string; embedUrl?: string; musicTitle?: string;
}

export async function fetchTikTokMeta(url: string, fetchImpl: typeof fetch = fetch): Promise<TikTokMeta> {
  const res = await fetchImpl(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`, {
    headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`TikTok oEmbed ответил ${res.status}`);
  const j: any = await res.json();
  const videoId = j.embed_product_id || videoIdFromUrl(url) || String(j.html ?? '').match(/data-video-id="(\d+)"/)?.[1];
  const title = String(j.title ?? '').trim();
  const musicTitle = title.match(/♬\s*(.+)$/)?.[1]?.trim();
  return {
    url, title: title || 'Видео TikTok', author: String(j.author_name ?? 'TikTok'), authorUrl: j.author_url,
    thumbnail: j.thumbnail_url, videoId, embedUrl: videoId ? `https://www.tiktok.com/player/v1/${videoId}?music_info=1&description=1` : undefined,
    musicTitle,
  };
}

export const TIKTOK_EXPLANATION =
  'Аудио из TikTok по ссылке извлечь нельзя: музыка в TikTok защищена правами авторов и условиями платформы. ' +
  'Я сохранил ссылку — её можно слушать через официальный встроенный плеер TikTok. ' +
  'Если у вас есть права на звук (например, это ваше видео), отправьте сам видеофайл или аудио — я извлеку дорожку и добавлю в библиотеку.';

/**
 * What to look for on SoundCloud for a TikTok video: the sound name TikTok shows (after ♬),
 * without "original sound" noise; otherwise the caption without hashtags/mentions.
 */
export function tiktokSoundQuery(m: TikTokMeta): string | null {
  let q = (m.musicTitle ?? '').replace(/\b(original sound|оригинальный звук|son original|sonido original)\b\s*[-–—]?\s*/gi, '').trim();
  if (!q || q.length < 3) q = m.title.replace(/♬.*$/, '');
  q = q.replace(/[#@][\p{L}\p{N}_.]+/gu, ' ').replace(/\p{Extended_Pictographic}/gu, ' ').replace(/\s+/g, ' ').trim();
  if (q.length < 3) return null;
  return q.slice(0, 80);
}

/**
 * SoundCloud integration through OFFICIAL public mechanisms only:
 *  - metadata: oEmbed (https://soundcloud.com/oembed), no API key needed;
 *  - playback: the official embedded SoundCloud widget, controlled from our player via the Widget API.
 * Audio is streamed by SoundCloud itself — we never download or store it.
 */
const SC_RE = /https?:\/\/(?:(?:www\.|m\.)?soundcloud\.com|on\.soundcloud\.com|snd\.sc)\/[^\s<>"]+/i;

export const isSoundCloudUrl = (s: string) => SC_RE.test(s.trim()) && extractSoundCloudUrl(s) === s.trim().replace(/[).,!?]+$/, '');
export function extractSoundCloudUrl(text: string) { return text.match(SC_RE)?.[0]?.replace(/[).,!?]+$/, ''); }

export interface SoundCloudMeta { url: string; title: string; artist: string; thumbnail?: string; widgetUrl: string; isPlaylist: boolean }

export function widgetUrl(trackUrl: string) {
  const p = new URLSearchParams({ url: trackUrl, auto_play: 'false', show_artwork: 'true', visual: 'false', hide_related: 'true', show_comments: 'false', show_user: 'true', show_reposts: 'false', show_teaser: 'false', color: '#ff4d6d' });
  return `https://w.soundcloud.com/player/?${p}`;
}

export async function fetchSoundCloudMeta(url: string, fetchImpl: typeof fetch = fetch): Promise<SoundCloudMeta> {
  const res = await fetchImpl(`https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (res.status === 404) throw new Error('трек не найден, приватный или автор запретил встраивание');
  if (!res.ok) throw new Error(`SoundCloud ответил ${res.status}`);
  const j: any = await res.json();
  const html = String(j.html ?? '');
  // the iframe src points to the canonical track/playlist (also resolves on.soundcloud.com short links)
  const src = html.match(/src="([^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
  const canonical = src ? new URL(src).searchParams.get('url') ?? url : url;
  const isPlaylist = /\/(playlists|sets)\//.test(canonical) || /\/sets\//.test(url);
  let title = String(j.title ?? '').trim();
  const artist = String(j.author_name ?? 'SoundCloud').trim();
  // oEmbed titles look like "Track by Artist"
  if (title.endsWith(` by ${artist}`)) title = title.slice(0, -(` by ${artist}`).length);
  return { url, title: title || 'Трек SoundCloud', artist, thumbnail: j.thumbnail_url ?? undefined, widgetUrl: widgetUrl(canonical), isPlaylist };
}

import { config, shareLinks } from '../config.js';
import { signMedia } from './tokens.js';
import type { PlaylistRow, TrackRow, UserRow } from './access.js';

const base = () => config.PUBLIC_API_URL || '';

export function mediaUrl(kind: 'a' | 'c', key: string, stable = false) {
  // stable: the same URL for a whole day (2–3 days validity). Used for background videos, so the
  // <video> isn't reloaded from scratch every time the list is fetched again.
  const { exp, sig } = stable ? signMedia(kind, key, 2 * 86400, 86400) : signMedia(kind, key);
  return `${base()}/api/media/${kind}/${encodeURIComponent(key)}?exp=${exp}&sig=${sig}`;
}
export const coverUrl = (key: string | null | undefined) => (key ? mediaUrl('c', key) : null);

export function displayName(u: Pick<UserRow, 'first_name' | 'last_name' | 'username'>) {
  return [u.first_name, u.last_name].filter(Boolean).join(' ') || (u.username ? `@${u.username}` : 'Слушатель');
}

export function avatarUrl(u: Pick<UserRow, 'avatar_key' | 'photo_url'>) {
  return u.avatar_key ? coverUrl(u.avatar_key) : u.photo_url || null;
}

type Extra = { is_favorite?: boolean; in_library?: boolean; owner_name?: string; owner_username?: string | null; position?: number; pt_id?: number; added_at?: string };

export function serializeTrack(t: TrackRow & Extra, viewerId: number | null) {
  const isOwner = viewerId === t.owner_id;
  return {
    id: t.id, title: t.title, artist: t.artist, album: t.album, genre: t.genre, mood: t.mood,
    duration_ms: t.duration_ms, format: t.format, size_bytes: Number(t.size_bytes), bitrate: t.bitrate,
    kind: t.kind, source: t.source, source_url: t.source_url, embed: t.embed,
    visibility: t.visibility, allow_save: t.allow_save, status: t.status, error: isOwner ? t.error : null,
    rights_confirmed: t.rights_confirmed,
    is_catalog: t.source === 'catalog',
    license: t.license_name ? { name: t.license_name, url: t.license_url ?? null, attribution: t.attribution ?? null, provider: t.external_provider ?? null } : null,
    peaks: t.peaks, play_count: t.play_count, created_at: t.created_at,
    cover_url: coverUrl(t.cover_key),
    stream_url: t.kind === 'audio' && t.status === 'ready' && t.audio_key ? mediaUrl('a', t.id) : null,
    has_lyrics: !!(t.lyrics || t.lyrics_synced), has_synced_lyrics: !!t.lyrics_synced,
    owner: { id: t.owner_id, name: t.owner_name ?? null, username: t.owner_username ?? null },
    is_owner: isOwner, is_favorite: !!t.is_favorite, in_library: !!t.in_library,
    can_save: isOwner || (t.allow_save && t.visibility !== 'private'),
    position: t.position, entry_id: t.pt_id, added_at: t.added_at,
    share: t.visibility === 'private' && !isOwner ? null : shareLinks('track', t.id),
  };
}

export function serializePlaylist(p: PlaylistRow & { track_count?: number; duration_ms?: number; owner_name?: string; covers?: string[] }, viewerId: number | null) {
  return {
    id: p.id, title: p.title, description: p.description, visibility: p.visibility, kind: p.kind, mood: p.mood,
    cover_url: coverUrl(p.cover_key) || coverUrl(p.collage_key),
    has_custom_cover: !!p.cover_key,
    mini_covers: (p.covers ?? []).slice(0, 4).map((k) => coverUrl(k)),
    track_count: Number(p.track_count ?? 0), duration_ms: Number(p.duration_ms ?? 0), play_count: p.play_count,
    owner: { id: p.owner_id, name: p.owner_name ?? null }, is_owner: viewerId === p.owner_id,
    created_at: p.created_at, updated_at: p.updated_at, share: shareLinks('playlist', p.id),
  };
}

export function serializeUserPublic(u: UserRow) {
  return { id: u.id, name: displayName(u), username: u.username, avatar_url: avatarUrl(u), bio: u.bio, created_at: u.created_at };
}

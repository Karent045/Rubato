import { one } from '../db/index.js';
import { forbidden, notFound } from './errors.js';

export interface UserRow {
  id: number; tg_id: number; username: string | null; first_name: string; last_name: string | null;
  photo_url: string | null; avatar_key: string | null; bio: string | null; is_banned: boolean; ban_reason: string | null;
  privacy: { profile_public: boolean; show_activity: boolean; show_history: boolean; show_favorites: boolean; links_public?: boolean };
  prefs: Record<string, any>; now_playing_track_id: string | null; now_playing_at: string | null;
  storage_bytes: number; created_at: string; language_code: string | null;
}

export interface TrackRow {
  id: string; owner_id: number; title: string; artist: string; album: string | null; genre: string | null; mood: string | null;
  cover_key: string | null; audio_key: string | null; duration_ms: number; format: string | null; mime: string | null;
  size_bytes: number; bitrate: number | null; peaks: number[] | null; kind: 'audio' | 'embed'; source: string;
  source_url: string | null; embed: any; visibility: 'private' | 'unlisted' | 'public'; allow_save: boolean;
  rights_confirmed: boolean; rights_note: string | null; lyrics: string | null; lyrics_synced: any; status: string;
  error: string | null; play_count: number; created_at: string; updated_at: string; source_format: string | null;
  original_name: string | null; tg_file_id: string | null;
  license_name?: string | null; license_url?: string | null; attribution?: string | null; external_provider?: string | null; external_id?: string | null;
}

/** Tracks visible to `viewerId`: owner sees everything except removed; others see public/unlisted ready tracks of non-banned owners. */
export const VISIBLE_SQL = (alias = 't', viewerParam = '$1') => `(
  ${alias}.status <> 'removed' AND (
    ${alias}.owner_id = ${viewerParam}
    OR (${alias}.visibility IN ('public','unlisted') AND ${alias}.status = 'ready'
        AND NOT EXISTS (SELECT 1 FROM users bu WHERE bu.id = ${alias}.owner_id AND bu.is_banned))
  ))`;

export function canView(t: TrackRow, viewerId: number | null) {
  if (t.status === 'removed') return false;
  if (viewerId === t.owner_id) return true;
  return t.visibility !== 'private' && t.status === 'ready';
}
export function canSave(t: TrackRow, viewerId: number) {
  return canView(t, viewerId) && (t.owner_id === viewerId || t.allow_save);
}

export async function getTrackFor(id: string, viewerId: number | null): Promise<TrackRow> {
  const t = await one<TrackRow>(
    `SELECT t.* FROM tracks t JOIN users u ON u.id = t.owner_id WHERE t.id = $1 AND (NOT u.is_banned OR t.owner_id = $2)`,
    [id, viewerId ?? -1]);
  if (!t || t.status === 'removed') throw notFound('Композиция не найдена или удалена');
  if (!canView(t, viewerId)) throw forbidden('Это приватная композиция. Доступ есть только у владельца.');
  return t;
}
export async function getOwnTrack(id: string, userId: number): Promise<TrackRow> {
  const t = await one<TrackRow>('SELECT * FROM tracks WHERE id = $1 AND status <> $2', [id, 'removed']);
  if (!t) throw notFound('Композиция не найдена');
  if (t.owner_id !== userId) throw forbidden('Изменять композицию может только владелец');
  return t;
}

export interface PlaylistRow {
  id: string; owner_id: number; title: string; description: string | null; cover_key: string | null;
  collage_key: string | null; collage_sig: string | null; visibility: 'private' | 'unlisted' | 'public';
  kind: 'playlist' | 'collection'; mood: string | null; play_count: number; created_at: string; updated_at: string;
}
export async function getPlaylistFor(id: string, viewerId: number | null): Promise<PlaylistRow> {
  const p = await one<PlaylistRow>('SELECT p.* FROM playlists p JOIN users u ON u.id = p.owner_id WHERE p.id = $1 AND (NOT u.is_banned OR p.owner_id = $2)', [id, viewerId ?? -1]);
  if (!p) throw notFound('Плей-лист не найден');
  if (p.owner_id !== viewerId && p.visibility === 'private') throw forbidden('Это приватный плей-лист');
  return p;
}
export async function getOwnPlaylist(id: string, userId: number) {
  const p = await one<PlaylistRow>('SELECT * FROM playlists WHERE id = $1', [id]);
  if (!p) throw notFound('Плей-лист не найден');
  if (p.owner_id !== userId) throw forbidden('Изменять плей-лист может только владелец');
  return p;
}

/** Visibility for a link someone shares (SoundCloud/TikTok): public unless the owner opted out in settings. */
export async function linkVisibility(ownerId: number): Promise<'public' | 'private'> {
  const u = await one<{ privacy: UserRow['privacy'] }>('SELECT privacy FROM users WHERE id=$1', [ownerId]);
  return u?.privacy?.links_public === false ? 'private' : 'public';
}

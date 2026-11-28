'use client';
import { api, invalidate } from './api';
import { usePlayer } from '@/store/player';
import { toast, toastError } from '@/store/ui';
import { haptic } from './telegram';
import type { Track } from './types';

/** Shared track actions used by menus, rows and the player. Each updates server + local state. */
export async function toggleFavorite(t: Track, onChange?: (fav: boolean) => void) {
  const next = !t.is_favorite;
  haptic(next ? 'success' : 'light');
  usePlayer.getState().patchTrack(t.id, { is_favorite: next });
  onChange?.(next);
  try {
    await api(`/api/tracks/${t.id}/favorite`, { method: next ? 'POST' : 'DELETE' });
    invalidate('/api/favorites'); invalidate('/api/home');
    toast(next ? 'Добавлено в любимые' : 'Удалено из любимых');
  } catch (e) {
    usePlayer.getState().patchTrack(t.id, { is_favorite: !next }); onChange?.(!next); toastError(e);
  }
}

export async function saveToLibrary(t: Track, onChange?: (v: boolean) => void) {
  try {
    await api(`/api/tracks/${t.id}/library`, { method: 'POST' });
    usePlayer.getState().patchTrack(t.id, { in_library: true }); onChange?.(true);
    invalidate('/api/library'); toast('Добавлено в вашу библиотеку'); haptic('success');
  } catch (e) { toastError(e); }
}
export async function removeFromLibrary(t: Track, onChange?: (v: boolean) => void) {
  try {
    await api(`/api/tracks/${t.id}/library`, { method: 'DELETE' });
    usePlayer.getState().patchTrack(t.id, { in_library: false }); onChange?.(false);
    invalidate('/api/library'); toast('Удалено из библиотеки');
  } catch (e) { toastError(e); }
}

export async function deleteTrack(t: Track) {
  await api(`/api/tracks/${t.id}`, { method: 'DELETE' });
  usePlayer.getState().removeTrackEverywhere(t.id);
  invalidate('/api/'); toast('Композиция удалена');
}

/**
 * "+ в плей-лист" from anywhere (search, home, lists). One playlist → added right away;
 * several → compact picker; none → create one with this track. Never starts playback.
 * The server ignores duplicates and says so.
 */
export async function addToPlaylistQuick(tracks: Track[]) {
  const { useUI } = await import('@/store/ui');
  try {
    const r = await api<{ items: import('./types').Playlist[] }>('/api/playlists');
    const mine = r.items.filter((p) => p.is_owner);
    if (!mine.length) { useUI.getState().open({ type: 'playlist-form', addTracks: tracks.map((t) => t.id) }); return; }
    if (mine.length > 1) { useUI.getState().open({ type: 'add-to-playlist', tracks }); return; }
    const p = mine[0];
    const res = await api<{ added: number }>(`/api/playlists/${p.id}/tracks`, { body: { track_ids: tracks.map((t) => t.id) } });
    invalidate('/api/playlists'); invalidate('/api/home'); haptic(res.added ? 'success' : 'light');
    toast(res.added ? `Добавлено в «${p.title}»` : `Уже есть в «${p.title}»`, res.added ? 'ok' : 'info');
  } catch (e) { toastError(e); }
}

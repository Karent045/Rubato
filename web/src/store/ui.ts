'use client';
import { create } from 'zustand';
import type { Track, Playlist } from '@/lib/types';

export interface Toast { id: number; text: string; kind: 'ok' | 'error' | 'info'; action?: { label: string; onClick: () => void } }
type Sheet =
  | { type: 'track-menu'; track: Track; playlistId?: string; entryId?: number; onRemoved?: () => void }
  | { type: 'add-to-playlist'; tracks: Track[] }
  | { type: 'share'; kind: 'track' | 'playlist' | 'profile' | 'room'; title: string; links: { telegram: string; web: string }; subtitle?: string; cover?: string | null }
  | { type: 'edit-track'; track: Track }
  | { type: 'playlist-form'; playlist?: Playlist; kind?: 'playlist' | 'collection'; onSaved?: (p: Playlist) => void; addTracks?: string[] }
  | { type: 'sleep' }
  | { type: 'report'; track: Track }
  | { type: 'lyrics-edit'; track: Track; initial: string; onSaved?: () => void };

interface UI {
  toasts: Toast[]; sheet: Sheet | null;
  toast: (text: string, kind?: Toast['kind'], action?: Toast['action']) => void; dismiss: (id: number) => void;
  open: (s: Sheet) => void; close: () => void;
}
let n = 0;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
export const useUI = create<UI>((set, get) => ({
  toasts: [], sheet: null,
  toast: (text, kind = 'ok', action) => {
    const ms = action ? 12000 : kind === 'error' ? 5000 : 3000;
    // the same message already on screen: don't stack a copy, just keep the existing one a bit longer
    const same = get().toasts.find((t) => t.text === text && t.kind === kind);
    if (same) { clearTimeout(timers.get(same.id)); timers.set(same.id, setTimeout(() => get().dismiss(same.id), ms)); return; }
    const id = ++n;
    set({ toasts: [...get().toasts.slice(-2), { id, text, kind, action }] });
    timers.set(id, setTimeout(() => get().dismiss(id), ms));
  },
  dismiss: (id) => { clearTimeout(timers.get(id)); timers.delete(id); set({ toasts: get().toasts.filter((t) => t.id !== id) }); },
  open: (sheet) => set({ sheet }), close: () => set({ sheet: null }),
}));
export const toast = (t: string, k?: Toast['kind'], a?: Toast['action']) => useUI.getState().toast(t, k, a);
export const toastError = (e: any) => toast(e?.message ?? 'Что-то пошло не так', 'error');

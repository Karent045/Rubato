'use client';
import { create } from 'zustand';
import type { Track } from '@/lib/types';
import { api } from '@/lib/api';

export type Repeat = 'off' | 'all' | 'one';
export interface PlayContext { type: 'playlist' | 'library' | 'favorites' | 'history' | 'search' | 'mood' | 'artist' | 'radio' | 'track' | 'home' | 'profile' | 'room' | 'wave' | 'game'; id?: string; title?: string }

interface PlayerState {
  queue: Track[]; index: number; original: Track[] | null;
  playing: boolean; position: number; duration: number; buffering: boolean; loadNonce: number; startAt: number;
  volume: number; muted: boolean; shuffle: boolean; repeat: Repeat; crossfade: number; radio: boolean;
  context: PlayContext | null; full: boolean; panel: 'queue' | 'lyrics' | null; lyricsFull: boolean;
  sleepAt: number | null; sleepEndOfTrack: boolean; embed: Track | null; radioLoading: boolean; error: string | null;
  current: () => Track | null;
  playTracks: (tracks: Track[], start?: number, ctx?: PlayContext | null, startAtMs?: number) => void;
  toggle: () => void; setPlaying: (p: boolean) => void;
  next: (auto?: boolean) => void; prev: () => void; jumpTo: (i: number) => void; peekNext: () => Track | null;
  seek: (ms: number) => void; setVolume: (v: number) => void; toggleMute: () => void;
  toggleShuffle: () => void; cycleRepeat: () => void; setCrossfade: (s: number) => void; setRadio: (r: boolean) => void;
  playNext: (t: Track) => void; addToQueue: (t: Track[]) => void; removeAt: (i: number) => void; move: (from: number, to: number) => void; clearUpcoming: () => void;
  setFull: (f: boolean) => void; setPanel: (p: 'queue' | 'lyrics' | null) => void; setLyricsFull: (f: boolean) => void;
  setSleep: (min: number | 'track' | null) => void; patchTrack: (id: string, patch: Partial<Track>) => void; removeTrackEverywhere: (id: string) => void;
  extendWithRadio: () => Promise<boolean>; closeEmbed: () => void; seekHandler: ((ms: number) => void) | null;
}

export const isPlayable = (t: Track) => t.status === 'ready' && ((t.kind === 'audio' && !!t.stream_url) || (t.kind === 'embed' && t.embed?.provider === 'soundcloud' && !!t.embed.widget_url));

/** Smart shuffle: random order, avoids the same artist twice in a row where possible, keeps current track first. */
export function smartShuffle(list: Track[], keepFirst?: Track): Track[] {
  const rest = list.filter((t) => t !== keepFirst);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  for (let i = 1; i < rest.length; i++) {
    if (rest[i].artist === rest[i - 1].artist) {
      const k = rest.findIndex((t, idx) => idx > i && t.artist !== rest[i - 1].artist);
      if (k > 0) [rest[i], rest[k]] = [rest[k], rest[i]];
    }
  }
  return keepFirst ? [keepFirst, ...rest] : rest;
}

const savedPrefs = (() => { try { return JSON.parse(localStorage.getItem('rb_player') || '{}'); } catch { return {}; } })();
const persist = (s: Partial<PlayerState>) => { try { localStorage.setItem('rb_player', JSON.stringify({ volume: s.volume, shuffle: s.shuffle, repeat: s.repeat, crossfade: s.crossfade, radio: s.radio })); } catch { /* */ } };

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [], index: -1, original: null, playing: false, position: 0, duration: 0, buffering: false, loadNonce: 0, startAt: 0,
  volume: savedPrefs.volume ?? 0.9, muted: false, shuffle: !!savedPrefs.shuffle, repeat: savedPrefs.repeat ?? 'off',
  crossfade: savedPrefs.crossfade ?? 0, radio: savedPrefs.radio ?? true,
  context: null, full: false, panel: null, lyricsFull: false, sleepAt: null, sleepEndOfTrack: false, embed: null, radioLoading: false, error: null,
  seekHandler: null,

  current: () => { const s = get(); return s.queue[s.index] ?? null; },

  playTracks: (tracks, start = 0, ctx = null, startAtMs = 0) => {
    const picked = tracks[start];
    if (picked && picked.kind === 'embed' && picked.embed?.provider !== 'soundcloud') { set({ embed: picked }); return; }
    const list = tracks.filter(isPlayable);
    if (!list.length) return;
    let first = picked && isPlayable(picked) ? picked : list[0];
    let queue = list; let original: Track[] | null = null;
    if (get().shuffle) { original = list; queue = smartShuffle(list, first); }
    const index = queue.indexOf(first);
    set((s) => ({ queue, original, index, context: ctx, playing: true, position: startAtMs, startAt: startAtMs, loadNonce: s.loadNonce + 1, error: null }));
  },
  toggle: () => { const s = get(); if (s.index < 0) return; set({ playing: !s.playing, error: null }); },
  setPlaying: (p) => set({ playing: p }),

  peekNext: () => {
    const s = get();
    if (s.repeat === 'one') return s.queue[s.index] ?? null;
    if (s.index + 1 < s.queue.length) return s.queue[s.index + 1];
    if (s.repeat === 'all' && s.queue.length) return s.queue[0];
    return null;
  },
  next: (auto = false) => {
    const s = get();
    if (!s.queue.length) return;
    // «Моя волна»: skipping a track in the first 30 s is a (weak) signal
    if (!auto && s.context?.type === 'wave' && s.position < 30000 && s.queue[s.index]) api('/api/wave/feedback', { body: { track_id: s.queue[s.index].id, value: 'skip' } }).catch(() => {});
    if (auto && s.repeat === 'one') { set((x) => ({ position: 0, startAt: 0, loadNonce: x.loadNonce + 1, playing: true })); return; }
    if (auto && s.sleepEndOfTrack) { set({ playing: false, sleepEndOfTrack: false }); return; }
    if (s.index + 1 < s.queue.length) { set((x) => ({ index: x.index + 1, position: 0, startAt: 0, loadNonce: x.loadNonce + 1, playing: true })); return; }
    if (s.repeat === 'all') { set((x) => ({ index: 0, position: 0, startAt: 0, loadNonce: x.loadNonce + 1, playing: true })); return; }
    if (s.radio || s.context?.type === 'wave') {
      get().extendWithRadio().then((ok) => {
        if (ok) set((x) => ({ index: x.index + 1, position: 0, startAt: 0, loadNonce: x.loadNonce + 1, playing: true }));
        else set({ playing: false });
      });
      return;
    }
    set({ playing: false, position: 0 });
    get().seekHandler?.(0);
  },
  prev: () => {
    const s = get();
    if (s.position > 3000 || s.index <= 0) { get().seek(0); return; }
    set((x) => ({ index: x.index - 1, position: 0, startAt: 0, loadNonce: x.loadNonce + 1, playing: true }));
  },
  jumpTo: (i) => set((x) => ({ index: i, position: 0, startAt: 0, loadNonce: x.loadNonce + 1, playing: true })),

  seek: (ms) => { set({ position: ms }); get().seekHandler?.(ms); },
  setVolume: (v) => { set({ volume: v, muted: false }); persist(get()); },
  toggleMute: () => set((s) => ({ muted: !s.muted })),
  toggleShuffle: () => {
    const s = get(); const cur = s.queue[s.index];
    if (!s.shuffle) {
      const upcoming = smartShuffle(s.queue.slice(s.index + 1));
      set({ shuffle: true, original: s.queue, queue: [...s.queue.slice(0, s.index + 1), ...upcoming] });
    } else {
      const orig = s.original ?? s.queue;
      set({ shuffle: false, original: null, queue: orig, index: Math.max(0, orig.indexOf(cur)) });
    }
    persist(get());
  },
  cycleRepeat: () => { set((s) => ({ repeat: s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off' })); persist(get()); },
  setCrossfade: (c) => { set({ crossfade: c }); persist(get()); api('/api/me', { method: 'PATCH', body: { prefs: { crossfade_sec: c } } }).catch(() => {}); },
  setRadio: (r) => { set({ radio: r }); persist(get()); api('/api/me', { method: 'PATCH', body: { prefs: { radio: r } } }).catch(() => {}); },

  playNext: (t) => {
    if (!isPlayable(t)) return;
    const s = get();
    if (s.index < 0) { get().playTracks([t], 0, { type: 'track' }); return; }
    const q = s.queue.filter((x, i) => i <= s.index || x.id !== t.id);
    q.splice(s.index + 1, 0, t);
    set({ queue: q, original: s.original ? [...s.original, t] : null });
  },
  addToQueue: (ts) => {
    const add = ts.filter(isPlayable);
    if (!add.length) return;
    const s = get();
    if (s.index < 0) { get().playTracks(add, 0, { type: 'track' }); return; }
    set({ queue: [...s.queue, ...add], original: s.original ? [...s.original, ...add] : null });
  },
  removeAt: (i) => {
    const s = get();
    if (i === s.index) return;
    const q = s.queue.filter((_, k) => k !== i);
    set({ queue: q, index: i < s.index ? s.index - 1 : s.index });
  },
  move: (from, to) => {
    const s = get();
    const q = [...s.queue]; const [t] = q.splice(from, 1); q.splice(to, 0, t);
    const cur = s.queue[s.index];
    set({ queue: q, index: q.indexOf(cur) });
  },
  clearUpcoming: () => set((s) => ({ queue: s.queue.slice(0, s.index + 1) })),

  setFull: (f) => set({ full: f, ...(f ? {} : { lyricsFull: false }) }),
  setPanel: (p) => set({ panel: p }),
  setLyricsFull: (f) => set({ lyricsFull: f }),
  setSleep: (m) => set(m === null ? { sleepAt: null, sleepEndOfTrack: false } : m === 'track' ? { sleepEndOfTrack: true, sleepAt: null } : { sleepAt: Date.now() + m * 60_000, sleepEndOfTrack: false }),
  patchTrack: (id, patch) => set((s) => ({ queue: s.queue.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
  removeTrackEverywhere: (id) => {
    const s = get(); const cur = s.queue[s.index];
    if (cur?.id === id) { set({ playing: false }); }
    const q = s.queue.filter((t) => t.id !== id || t === cur);
    set({ queue: q, index: q.indexOf(cur) });
  },

  // Radio Mode: continue with similar tracks from the accessible library
  extendWithRadio: async () => {
    const s = get(); const cur = s.queue[s.index];
    if (!cur || s.radioLoading) return false;
    set({ radioLoading: true });
    try {
      const exclude = s.queue.slice(-150).map((t) => t.id).join(',');
      const more = s.context?.type === 'wave'
        ? (await api<{ items: Track[] }>(`/api/wave?limit=10&exclude=${exclude}${s.context.id ? `&mood=${s.context.id}` : ''}`)).items
        : await api<Track[]>(`/api/radio?seed=${cur.id}&exclude=${exclude}&limit=15`);
      const add = more.filter(isPlayable);
      if (!add.length) return false;
      set((x) => ({ queue: [...x.queue, ...add], original: x.original ? [...x.original, ...add] : null, context: x.context ?? { type: 'radio', title: 'Радио' } }));
      return true;
    } catch { return false; } finally { set({ radioLoading: false }); }
  },
  closeEmbed: () => set({ embed: null }),
}));

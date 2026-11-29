'use client';
/** «Моя волна»: start the personal stream, keep it endless, and send 👍/👎. */
import { api } from './api';
import { usePlayer } from '@/store/player';
import { toast, toastError } from '@/store/ui';
import { haptic } from './telegram';
import { toggleFavorite } from './actions';
import type { Track } from './types';

export const isWave = (mood?: string | null) => { const c = usePlayer.getState().context; return c?.type === 'wave' && (mood === undefined || (c.id ?? null) === (mood ?? null)); };

export async function startWave(mood?: string | null, title?: string) {
  try {
    haptic('medium');
    const r = await api<{ items: Track[] }>(`/api/wave?limit=10${mood ? `&mood=${mood}` : ''}`);
    if (!r.items.length) { toast('Пока не из чего собрать волну — послушайте пару треков или откройте каталог', 'info'); return; }
    usePlayer.getState().playTracks(r.items, 0, { type: 'wave', id: mood ?? undefined, title: title ? `Вайб: ${title}` : 'Моя волна' });
  } catch (e) { toastError(e); }
}

export async function waveDislike(t: Track) {
  haptic('medium');
  api('/api/wave/feedback', { body: { track_id: t.id, value: 'dislike' } }).catch(() => {});
  toast('Больше не поставим такое', 'info');
  const s = usePlayer.getState();
  if (s.queue[s.index]?.id === t.id) s.next(true);
}

export async function waveLike(t: Track) {
  if (!t.is_favorite) await toggleFavorite(t);
  api('/api/wave/feedback', { body: { track_id: t.id, value: 'like' } }).catch(() => {});
}

/** Keeps a few tracks queued ahead while the wave plays (prefetch, so the next track starts instantly). */
let started = false;
export function initWave() {
  if (started) return; started = true;
  usePlayer.subscribe((s, p) => {
    if (s.context?.type !== 'wave' || s.index === p.index) return;
    if (s.index >= s.queue.length - 3 && !s.radioLoading) s.extendWithRadio();
  });
}

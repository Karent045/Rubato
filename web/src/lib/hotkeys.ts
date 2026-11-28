'use client';
/**
 * Keyboard shortcuts on computers (never while typing in a field):
 * Space play/pause · ←/→ seek 5 s · Shift+←/→ previous/next · ↑/↓ volume · M mute · L like · F full player · / search · ? help
 */
import { usePlayer } from '@/store/player';
import { toggleFavorite } from './actions';
import { toast } from '@/store/ui';

let on = false;
export function initHotkeys(navigate: (path: string) => void) {
  if (on || typeof window === 'undefined') return; on = true;
  window.addEventListener('keydown', (e) => {
    const el = e.target as HTMLElement | null;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.getAttribute('role') === 'slider')) return;
    const s = usePlayer.getState(); const t = s.queue[s.index];
    const k = e.key;
    if (k === '/') { e.preventDefault(); navigate('/search'); return; }
    if (k === '?') { toast('Пробел — пауза · ←/→ — перемотка · Shift+←/→ — трек · ↑/↓ — громкость · M — звук · L — лайк · F — плеер · / — поиск', 'info'); return; }
    if (!t) return;
    if (k === ' ' || k === 'k') { if (el?.tagName === 'BUTTON' && k === ' ') return; e.preventDefault(); s.toggle(); }
    else if (k === 'ArrowRight' && e.shiftKey) { e.preventDefault(); s.next(); }
    else if (k === 'ArrowLeft' && e.shiftKey) { e.preventDefault(); s.prev(); }
    else if (k === 'ArrowRight') { e.preventDefault(); s.seek(Math.min(s.duration || Infinity, s.position + 5000)); }
    else if (k === 'ArrowLeft') { e.preventDefault(); s.seek(Math.max(0, s.position - 5000)); }
    else if (k === 'ArrowUp') { e.preventDefault(); s.setVolume(Math.min(1, Math.round(((s.muted ? 0 : s.volume) + 0.05) * 100) / 100)); }
    else if (k === 'ArrowDown') { e.preventDefault(); s.setVolume(Math.max(0, Math.round(((s.muted ? 0 : s.volume) - 0.05) * 100) / 100)); }
    else if (k === 'm' || k === 'M' || k === 'ь' || k === 'Ь') s.toggleMute();
    else if (k === 'l' || k === 'L' || k === 'д' || k === 'Д') toggleFavorite(t);
    else if (k === 'f' || k === 'F' || k === 'а' || k === 'А') s.setFull(!s.full);
    else if (k === 'Escape' && s.full) s.setFull(false);
  });
}

'use client';
import { create } from 'zustand';
import { api } from '@/lib/api';

/** Background choice is saved locally (instant on next launch) and in the profile (same look on every device). */
interface Theme { background: string; dim: number; motion: boolean; set: (p: Partial<Pick<Theme, 'background' | 'dim' | 'motion'>>, sync?: boolean) => void; hydrate: (prefs: Record<string, any>) => void }
let syncTimer: ReturnType<typeof setTimeout> | null = null;

export const useTheme = create<Theme>((set, get) => ({
  background: 'ember', dim: 0.25, motion: true,
  set: (p, sync = true) => {
    set(p);
    const { background, dim, motion } = get();
    try { localStorage.setItem('rb_theme', JSON.stringify({ background, dim, motion })); } catch { /* */ }
    if (sync) {
      // background / animation switches are saved immediately; the dim slider is debounced
      const send = () => api('/api/me', { method: 'PATCH', body: { prefs: { background, bg_dim: dim, bg_motion: motion } } }).catch(() => {});
      if (syncTimer) clearTimeout(syncTimer);
      if ('dim' in p && Object.keys(p).length === 1) syncTimer = setTimeout(send, 400); else send();
    }
  },
  hydrate: (prefs) => {
    const p: any = {};
    if (typeof prefs.background === 'string') p.background = prefs.background;
    if (typeof prefs.bg_dim === 'number') p.dim = prefs.bg_dim;
    if (typeof prefs.bg_motion === 'boolean') p.motion = prefs.bg_motion;
    if (Object.keys(p).length) get().set(p, false);
  },
}));

/** Apply the locally saved choice after mount (reading localStorage during render would break SSR hydration). */
export function loadLocalTheme() {
  try {
    const saved = JSON.parse(localStorage.getItem('rb_theme') || '{}');
    useTheme.setState({ background: saved.background ?? 'ember', dim: saved.dim ?? 0.25, motion: saved.motion ?? true });
  } catch { /* storage unavailable */ }
}

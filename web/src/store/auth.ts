'use client';
import { create } from 'zustand';
import { api, loadToken, setToken, onAuthError, onSubscribeRequired } from '@/lib/api';
import { tg, startParam } from '@/lib/telegram';
import type { Me } from '@/lib/types';
import { usePlayer } from './player';
import { useTheme } from './theme';

interface AuthState {
  status: 'loading' | 'authed' | 'guest' | 'error';
  me: Me | null; error: string | null; startPath: string | null;
  boot: () => Promise<void>; refreshMe: () => Promise<void>; setMe: (m: Me) => void; logout: () => void; loginWith: (path: string, body: unknown) => Promise<void>;
}

function routeFromStartParam(p: string | null): string | null {
  if (!p) return null;
  const page: Record<string, string> = { game: '/game', vibe: '/search', wave: '/?wave=1', wrapped: '/wrapped', achievements: '/achievements', search: '/search' };
  if (page[p]) return page[p];
  const m = /^(track|playlist|profile|room|upload|sc|game|vibe)_?([A-Za-z0-9-]*)$/.exec(p);
  if (!m) return null;
  if (m[1] === 'vibe') return m[2] ? `/mood/${m[2]}?play=1` : '/search';
  return m[1] === 'game' ? `/game?challenge=${m[2]}` : m[1] === 'profile' ? `/u/${m[2]}` : m[1] === 'upload' ? '/upload' : m[1] === 'sc' ? `/play/sc/${m[2]}` : `/${m[1]}/${m[2]}`;
}

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading', me: null, error: null, startPath: null,
  boot: async () => {
    onSubscribeRequired(() => { const me = get().me; if (me?.subscription) set({ me: { ...me, subscription: { ...me.subscription, subscribed: false } } }); else get().refreshMe().catch(() => {}); });
    onAuthError(() => { if (get().status === 'authed' && !tg()) { setToken(null); set({ status: 'guest', me: null }); } });
    const w = tg();
    try {
      if (w?.initData) {
        // Inside Telegram: always re-verify initData on the server (same account on every device)
        const r = await api<{ token: string; start_param: string | null }>('/api/auth/telegram', { body: { initData: w.initData } });
        setToken(r.token);
        set({ startPath: routeFromStartParam(r.start_param ?? startParam()) });
      } else if (!loadToken()) { set({ status: 'guest' }); return; }
      await get().refreshMe();
    } catch (e: any) {
      if (e?.status === 401 && !w) { setToken(null); set({ status: 'guest' }); return; }
      set({ status: 'error', error: e?.message ?? 'Ошибка входа' });
    }
  },
  refreshMe: async () => {
    const me = await api<Me>('/api/me');
    set({ me, status: 'authed' });
    if (me.prefs) useTheme.getState().hydrate(me.prefs);
    if (me.prefs) usePlayer.setState((s) => ({ crossfade: me.prefs.crossfade_sec ?? s.crossfade, radio: me.prefs.radio ?? s.radio }));
  },
  setMe: (me) => set({ me }),
  logout: () => { setToken(null); usePlayer.setState({ playing: false, queue: [], index: -1 }); set({ status: 'guest', me: null }); },
  loginWith: async (path, body) => {
    const r = await api<{ token: string }>(path, { body });
    setToken(r.token);
    await get().refreshMe();
  },
}));

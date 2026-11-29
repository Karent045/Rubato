'use client';
import { useEffect } from 'react';
import Link from '@/components/VLink';
import { AnimatePresence, motion } from 'framer-motion';
import { create } from 'zustand';
import { api } from '@/lib/api';
import { haptic } from '@/lib/telegram';

export interface Achievement { code: string; emoji: string; title: string; desc: string; tier: 1 | 2 | 3; goal: number; cur: number; unlocked: boolean; unlocked_at: string | null; new?: boolean }
export interface AchievementsRes { streak: { current: number; best: number; today: boolean; week: boolean[] }; items: Achievement[]; unlocked: number; total: number }

const useQueue = create<{ q: Achievement[]; push: (a: Achievement[]) => void; shift: () => void }>((set) => ({
  q: [], push: (a) => set((s) => ({ q: [...s.q, ...a.filter((x) => !s.q.some((y) => y.code === x.code))] })), shift: () => set((s) => ({ q: s.q.slice(1) })),
}));

let checking = false;
/** Asks the server what's newly unlocked and celebrates it (each badge once). */
export async function checkAchievements() {
  if (checking) return; checking = true;
  try {
    const r = await api<AchievementsRes>('/api/me/achievements');
    const fresh = r.items.filter((i) => i.new);
    if (fresh.length) { useQueue.getState().push(fresh.slice(0, 4)); api('/api/me/achievements/seen', { method: 'POST' }).catch(() => {}); }
    return r;
  } catch { return null; } finally { checking = false; }
}

export function AchievementToasts() {
  const cur = useQueue((s) => s.q[0]);
  useEffect(() => { const t = setTimeout(() => checkAchievements(), 5000); const iv = setInterval(() => checkAchievements(), 10 * 60_000); return () => { clearTimeout(t); clearInterval(iv); }; }, []);
  useEffect(() => { if (!cur) return; haptic('success'); const t = setTimeout(() => useQueue.getState().shift(), 4200); return () => clearTimeout(t); }, [cur]);
  return (
    <div className="pointer-events-none fixed inset-x-0 z-[70] flex justify-center px-3" style={{ top: 'calc(var(--tg-content-safe-area-inset-top, 0px) + var(--tg-safe-area-inset-top, 0px) + 12px)' }}>
      <AnimatePresence mode="wait">
        {cur && (
          <motion.div key={cur.code} initial={{ y: -80, opacity: 0, scale: 0.9 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: -60, opacity: 0, scale: 0.95 }} transition={{ type: 'spring', stiffness: 300, damping: 24 }}
            className="pointer-events-auto w-full max-w-sm">
            <Link href="/achievements" onClick={() => useQueue.getState().shift()} className="relative flex items-center gap-3 overflow-hidden rounded-[22px] bg-[linear-gradient(120deg,#5a0f24,#2a0711)] p-3 pr-4 shadow-[0_20px_60px_rgba(0,0,0,.5)] ring-1 ring-ember/40">
              <motion.span initial={{ x: '-120%' }} animate={{ x: '220%' }} transition={{ duration: 1.2, delay: 0.3 }} className="absolute inset-y-0 w-1/3 -skew-x-12 bg-white/10" />
              <motion.span initial={{ scale: 0, rotate: -40 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', delay: 0.1 }} className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/10 text-3xl">{cur.emoji}</motion.span>
              <span className="min-w-0"><span className="block text-[11px] font-bold uppercase tracking-wider text-ember-200">Достижение открыто</span>
                <span className="block truncate font-display font-bold">{cur.title}</span><span className="block truncate text-xs text-fog-300">{cur.desc}</span></span>
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

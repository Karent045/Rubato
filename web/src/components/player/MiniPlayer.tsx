'use client';
import { AnimatePresence, motion } from 'framer-motion';
import { clsx } from 'clsx';
import { Heart, ListMusic, Maximize2, Pause, Play, SkipForward } from 'lucide-react';
import Link from '@/components/VLink';
import { usePlayer } from '@/store/player';
import { Cover } from '../ui';
import { ThinProgress, SeekSlider } from './Waveform';
import { TransportControls, VolumeControl } from './Controls';
import { LikeButton, DislikeButton } from '../LikeButton';
import { toggleFavorite } from '@/lib/actions';
import { haptic } from '@/lib/telegram';
import { useUI } from '@/store/ui';

/** Phone: floating mini player above the bottom nav. Desktop: full-width player bar. Tap opens the full player. */
export function MiniPlayer() {
  const t0 = usePlayer((s) => s.queue[s.index]);
  const inGame = usePlayer((s) => s.context?.type === 'game');
  const t = inGame ? undefined : t0;        // «Угадай мелодию»: the player stays hidden — no spoilers
  const playing = usePlayer((s) => s.playing);
  const { toggle, next, setFull, setPanel } = usePlayer.getState();
  const open = useUI((s) => s.open);
  return (
    <AnimatePresence>
      {t && (
        <>
          {/* phone */}
          <motion.div key="mini" initial={{ y: 90, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 90, opacity: 0 }}
            className="vt-mini fixed inset-x-2 z-40 lg:hidden" style={{ bottom: 'calc(var(--nav-h) + var(--safe-bottom) + 6px)' }}>
            <div className="overflow-hidden rounded-[22px] glass-strong shadow-card">
              {/* swipe ← next, → previous, ↑ open the full player */}
              <motion.div drag dragConstraints={{ left: 0, right: 0, top: 0, bottom: 0 }} dragElastic={{ left: 0.3, right: 0.3, top: 0.25, bottom: 0.05 }} dragSnapToOrigin
                onDragEnd={(_, i) => {
                  const { x, y } = i.offset;
                  if (y < -45 && Math.abs(y) > Math.abs(x)) { setFull(true); haptic('light'); }
                  else if (x < -70) { next(); haptic(); }
                  else if (x > 70) { usePlayer.getState().prev(); haptic(); }
                }}
                className="flex h-[var(--mini-h)] touch-none items-center gap-3 px-2.5" onClick={() => setFull(true)}>
                <span data-beat className="block transition-transform duration-75"><Cover src={t.cover_url} seed={t.id} className={clsx('h-11 w-11 transition', playing && 'shadow-glow')} rounded="rounded-xl" /></span>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div key={t.id} initial={{ opacity: 0, x: 14 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -14 }} transition={{ duration: 0.2 }} className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{t.title}</div>
                    <div className="truncate text-xs text-fog">{t.artist}</div>
                  </motion.div>
                </AnimatePresence>
                <span onClick={(e) => e.stopPropagation()}><LikeButton track={t} size="sm" /></span>
                <button onClick={(e) => { e.stopPropagation(); haptic('medium'); toggle(); }} className="btn-icon h-10 w-10 text-snow" aria-label={playing ? 'Пауза' : 'Играть'}>
                  {playing ? <Pause className="h-6 w-6 fill-current" /> : <Play className="h-6 w-6 fill-current" />}
                </button>
                <button onClick={(e) => { e.stopPropagation(); next(); }} className="btn-icon h-10 w-10 text-snow max-[360px]:hidden" aria-label="Следующий"><SkipForward className="h-5 w-5 fill-current" /></button>
              </motion.div>
              <ThinProgress />
            </div>
          </motion.div>

          {/* desktop */}
          <motion.div key="bar" initial={{ y: 100 }} animate={{ y: 0 }} exit={{ y: 100 }}
            className="vt-bar fixed inset-x-0 bottom-0 z-40 hidden h-[var(--player-h)] border-t border-white/[0.06] bg-ink-800/85 backdrop-blur-2xl lg:block">
            <div className="grid h-full grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] items-center gap-6 px-5">
              <div className="flex min-w-0 items-center gap-3">
                <button onClick={() => setFull(true)} className="group relative" aria-label="Развернуть плеер">
                  <span data-beat className="block transition-transform duration-75"><Cover src={t.cover_url} seed={t.id} className={clsx('h-14 w-14 transition', playing && 'shadow-glow')} rounded="rounded-xl" /></span>
                  <span className="absolute inset-0 hidden place-items-center rounded-xl bg-black/50 group-hover:grid"><Maximize2 className="h-5 w-5" /></span>
                </button>
                <div className="min-w-0">
                  <Link href={`/track/${t.id}`} className="block truncate font-semibold hover:underline">{t.title}</Link>
                  <Link href={`/artist/${encodeURIComponent(t.artist)}`} className="block truncate text-sm text-fog hover:text-snow">{t.artist}</Link>
                </div>
                <DislikeButton track={t} size="sm" />
                <LikeButton track={t} size="sm" />
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <TransportControls compact />
                <SeekSlider />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button onClick={() => { setPanel('lyrics'); setFull(true); }} className="btn-icon h-10 w-10" aria-label="Текст">
                  <span className="font-display text-sm font-bold">Aa</span>
                </button>
                <button onClick={() => { setPanel('queue'); setFull(true); }} className="btn-icon h-10 w-10" aria-label="Очередь"><ListMusic className="h-5 w-5" /></button>
                <button onClick={() => open({ type: 'sleep' })} className="btn-icon h-10 w-10 text-xs font-bold" aria-label="Таймер сна">Zz</button>
                <VolumeControl compact className="w-52" />
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

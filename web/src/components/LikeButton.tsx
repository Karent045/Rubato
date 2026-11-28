'use client';
import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { clsx } from 'clsx';
import { Heart, ThumbsDown } from 'lucide-react';
import { toggleFavorite } from '@/lib/actions';
import { usePlayer } from '@/store/player';
import { waveDislike } from '@/lib/wave';
import { api } from '@/lib/api';
import type { Track } from '@/lib/types';

/** Heart with a little burst when liked. In «Моя волна» a like also steers the stream. */
export function LikeButton({ track, size = 'md', className }: { track: Track; size?: 'sm' | 'md'; className?: string }) {
  const [burst, setBurst] = useState(0);
  const fav = track.is_favorite;
  const click = () => {
    if (!fav) { setBurst((b) => b + 1); if (usePlayer.getState().context?.type === 'wave') api('/api/wave/feedback', { body: { track_id: track.id, value: 'like' } }).catch(() => {}); }
    toggleFavorite(track);
  };
  const s = size === 'sm' ? 'h-10 w-10' : 'h-12 w-12';
  const i = size === 'sm' ? 'h-5 w-5' : 'h-6 w-6';
  return (
    <button onClick={click} className={clsx('btn-icon relative', s, fav && 'text-ember', className)} aria-label={fav ? 'Убрать из любимых' : 'В любимые'} aria-pressed={fav}>
      <motion.span key={`h${burst}`} initial={burst ? { scale: 0.6 } : false} animate={{ scale: [0.6, 1.35, 1] }} transition={{ duration: 0.45, ease: 'easeOut' }} className="grid place-items-center">
        <Heart className={clsx(i, fav && 'fill-ember')} />
      </motion.span>
      <AnimatePresence>
        {burst > 0 && fav && [0, 1, 2, 3, 4, 5, 6, 7].map((k) => {
          const a = (k / 8) * Math.PI * 2;
          return (
            <motion.span key={`${burst}-${k}`} className="pointer-events-none absolute left-1/2 top-1/2 h-1.5 w-1.5 rounded-full bg-ember"
              initial={{ x: 0, y: 0, opacity: 1, scale: 1 }} animate={{ x: Math.cos(a) * 22, y: Math.sin(a) * 22, opacity: 0, scale: 0.4 }}
              exit={{ opacity: 0 }} transition={{ duration: 0.55, ease: 'easeOut' }} />
          );
        })}
      </AnimatePresence>
    </button>
  );
}

/** 👎 in «Моя волна»: never play this again, push the artist down, skip now. */
export function DislikeButton({ track, size = 'md' }: { track: Track; size?: 'sm' | 'md' }) {
  const isWave = usePlayer((s) => s.context?.type === 'wave');
  if (!isWave) return null;
  return (
    <motion.button whileTap={{ scale: 0.85, rotate: -12 }} onClick={() => waveDislike(track)} className={clsx('btn-icon text-fog', size === 'sm' ? 'h-10 w-10' : 'h-12 w-12')} aria-label="Не нравится — больше не ставить">
      <ThumbsDown className={size === 'sm' ? 'h-5 w-5' : 'h-6 w-6'} />
    </motion.button>
  );
}

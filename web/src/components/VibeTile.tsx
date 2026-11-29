'use client';
import Link from '@/components/VLink';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { Pause, Play } from 'lucide-react';
import { haptic } from '@/lib/telegram';
import { isWave, startWave } from '@/lib/wave';
import { usePlayer } from '@/store/player';
import type { Mood } from '@/lib/types';

/** A vibe card: its colour, a big emoji, a fan of covers from inside, and a play button that starts it instantly. */
export function VibeTile({ m, i = 0, wide }: { m: Mood; i?: number; wide?: boolean }) {
  const live = usePlayer((s) => s.playing && s.context?.type === 'wave' && s.context?.id === m.id);
  const [a, b] = m.colors;
  const covers = (m.covers ?? []).filter(Boolean).slice(0, 3) as string[];
  const play = (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation(); haptic('medium');
    if (live) usePlayer.getState().setPlaying(false);
    else if (isWave(m.id)) usePlayer.getState().setPlaying(true);
    else startWave(m.id, `${m.emoji ?? ''} ${m.title}`.trim());
  };
  return (
    <motion.div className={clsx('shrink-0 snap-start', wide && 'w-full')} initial={{ opacity: 0, y: 14, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: Math.min(i, 10) * 0.035, type: 'spring', stiffness: 260, damping: 22 }}>
      <Link href={`/mood/${m.id}`} data-cover="" className={clsx('vibe-tile group relative block overflow-hidden rounded-[26px] p-4 ring-1 ring-white/10 transition-transform duration-300 hover:-translate-y-1 active:scale-[.97]', wide ? 'h-[176px] w-full' : 'h-[212px] w-[164px] sm:w-[190px]')}
        style={{ background: `radial-gradient(120% 90% at 0% 0%, ${a} 0%, ${a}00 55%), radial-gradient(120% 120% at 100% 100%, ${a}aa 0%, ${b} 60%), ${b}` }}>
        {/* drifting light */}
        <div className="vibe-blob pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full blur-2xl" style={{ background: `${a}88`, animationDelay: `${-i * 1.3}s` }} />
        {/* fan of covers */}
        {covers.length > 0 && (
          <div className="pointer-events-none absolute right-2 top-3 h-[92px] w-[110px]">
            {covers.map((c, k) => (
              <img key={k} src={c} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} className="absolute top-0 h-[70px] w-[70px] rounded-[14px] object-cover shadow-[0_10px_24px_rgba(0,0,0,.45)] ring-1 ring-white/15 transition-transform duration-500 group-hover:-translate-y-1"
                style={{ right: k * 18, transform: `rotate(${(k - 1) * 11}deg) translateY(${k === 1 ? -4 : 6}px)`, zIndex: 3 - k, opacity: 1 - k * 0.12 }} />
            ))}
          </div>
        )}
        <div className={clsx('relative leading-none drop-shadow-[0_6px_18px_rgba(0,0,0,.35)] transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-6', covers.length ? 'text-[38px]' : 'text-[54px]')}>{m.emoji ?? '🎧'}</div>
        <div className="absolute inset-x-4 bottom-4">
          <div className="pr-12 font-display text-[19px] font-bold leading-[1.05] tracking-tight [text-wrap:balance]">{m.title}</div>
          <div className="mt-1 line-clamp-2 pr-12 text-[11.5px] leading-snug text-white/75">{m.subtitle}</div>
        </div>
        <button onClick={play} aria-label={live ? `Пауза: ${m.title}` : `Включить вайб ${m.title}`}
          className="absolute bottom-3.5 right-3.5 grid h-11 w-11 place-items-center rounded-full bg-white text-ink shadow-[0_8px_24px_rgba(0,0,0,.35)] transition-transform active:scale-90 group-hover:scale-105">
          {live ? <Pause className="h-5 w-5 fill-current" /> : <Play className="ml-0.5 h-5 w-5 fill-current" />}
          {live && <span className="absolute inset-0 animate-ping rounded-full bg-white/40" />}
        </button>
      </Link>
    </motion.div>
  );
}

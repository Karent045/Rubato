'use client';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { Pause, Play, Sparkles } from 'lucide-react';
import { usePlayer } from '@/store/player';
import { startWave } from '@/lib/wave';
import type { Mood } from '@/lib/types';

/**
 * «Моя волна» on the home screen: one tap → an endless stream tuned to you.
 * The rings are pure CSS (compositor-only), they speed up and glow while the wave plays.
 */
export function WaveCard({ moods }: { moods: Mood[] }) {
  const ctx = usePlayer((s) => s.context);
  const playing = usePlayer((s) => s.playing);
  const current = usePlayer((s) => s.queue[s.index]);
  const toggle = usePlayer((s) => s.toggle);
  const waveOn = ctx?.type === 'wave';
  const activeMood = waveOn ? ctx?.id ?? null : undefined;
  const live = waveOn && playing;
  const press = (mood?: string | null) => { if (waveOn && (activeMood ?? null) === (mood ?? null)) toggle(); else { const m = moods.find((x) => x.id === mood); startWave(mood, m ? `${m.emoji ?? ''} ${m.title}`.trim() : undefined); } };

  return (
    <section>
      <div className="relative overflow-hidden rounded-[32px] bg-[radial-gradient(120%_120%_at_0%_0%,#5a0f24_0%,#2a0711_45%,#12060a_100%)] p-6 ring-1 ring-white/[0.06] sm:p-9">
        {/* living rings */}
        <div aria-hidden className="pointer-events-none absolute -right-40 -top-36 h-[380px] w-[380px] sm:-right-10 sm:top-1/2 sm:h-[520px] sm:w-[520px] sm:-translate-y-1/2">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={clsx('absolute inset-0 rounded-full border border-ember/40', live ? 'wave-ring-fast' : 'wave-ring')}
              style={{ animationDelay: `${i * (live ? 0.55 : 1.1)}s` }} />
          ))}
          <span className={clsx('absolute left-1/2 top-1/2 h-44 w-44 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl transition-all duration-700 sm:h-64 sm:w-64', live ? 'bg-ember/50 scale-110' : 'bg-ember/25')} />
          <span className="wave-blob absolute left-1/2 top-1/2 h-28 w-28 -translate-x-1/2 sm:h-44 sm:w-44 -translate-y-1/2 bg-gradient-to-br from-ember-200 via-ember to-wine-500 opacity-90 shadow-[0_0_80px_rgba(255,77,109,.6)]" />
        </div>

        <div className="relative max-w-[520px]">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/[0.07] px-3 py-1 text-xs font-bold uppercase tracking-wider text-ember-200"><Sparkles className="h-3.5 w-3.5" />Персонально для вас</div>
          <h2 className="mt-4 font-display text-4xl font-bold leading-none tracking-tight sm:text-6xl">Моя волна</h2>
          <p className="mt-3 max-w-sm text-fog-300">Бесконечный поток музыки под ваш вкус. Лайки и пропуски делают его точнее.</p>
          <div className="mt-6 flex items-center gap-4">
            <motion.button whileTap={{ scale: 0.92 }} whileHover={{ scale: 1.04 }} onClick={() => press(activeMood ?? null)}
              className="grid h-16 w-16 shrink-0 place-items-center rounded-full bg-white text-ink shadow-[0_10px_40px_rgba(255,77,109,.45)]" aria-label={live ? 'Пауза' : 'Включить мою волну'}>
              {live ? <Pause className="h-7 w-7 fill-current" /> : <Play className="ml-1 h-7 w-7 fill-current" />}
            </motion.button>
            <div className="min-w-0">
              {waveOn && current ? (
                <><div className="text-xs font-semibold uppercase tracking-wider text-fog">{live ? 'Сейчас в волне' : 'На паузе'}</div>
                  <div className="truncate font-semibold">{current.title}</div><div className="truncate text-sm text-fog">{current.artist}</div></>
              ) : <div className="text-sm text-fog">Нажмите — и музыка не закончится</div>}
            </div>
          </div>
        </div>

        <div className="relative mt-7 flex gap-2 overflow-x-auto no-scrollbar">
          <button onClick={() => press(null)} className={clsx('chip shrink-0', activeMood === null && 'chip-active')}>Любое настроение</button>
          {moods.map((m) => <button key={m.id} onClick={() => press(m.id)} className={clsx('chip shrink-0', activeMood === m.id && 'chip-active')}>{m.emoji ? `${m.emoji} ` : ''}{m.title}</button>)}
        </div>
      </div>
    </section>
  );
}

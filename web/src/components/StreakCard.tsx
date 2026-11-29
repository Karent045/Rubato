'use client';
import Link from '@/components/VLink';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { useApi } from '@/lib/api';

type Streak = { current: number; best: number; today: boolean; week: boolean[] };
const DAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const plural = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'день' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'дня' : 'дней');

/** 🔥 days in a row + the last 7 days. */
export function StreakStrip({ streak, compact }: { streak: Streak; compact?: boolean }) {
  const labels = Array.from({ length: 7 }, (_, i) => DAYS[(new Date().getDay() - 6 + i + 14) % 7]);
  const hot = streak.current > 0;
  return (
    <div className={clsx('flex items-center gap-4 rounded-[24px] ring-1', compact ? 'bg-white/[0.04] p-3.5 ring-white/[0.06]' : 'bg-gradient-to-r from-orange-500/20 via-ember/15 to-transparent p-5 ring-orange-400/20')}>
      <div className="relative grid h-14 w-14 shrink-0 place-items-center">
        {hot && <span className="streak-glow absolute inset-0 rounded-full bg-orange-500/40 blur-xl" />}
        <span className={clsx('relative text-4xl', hot ? 'streak-flame' : 'grayscale opacity-50')}>🔥</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-display text-xl font-bold leading-tight">{streak.current} {plural(streak.current)} подряд</div>
        <div className="text-xs text-fog">{streak.today ? 'Сегодня уже засчитано ✓' : streak.current ? 'Включите трек сегодня, чтобы не потерять серию' : 'Слушайте каждый день — начните серию'} · рекорд {streak.best}</div>
        <div className="mt-2 flex gap-1.5">
          {streak.week.map((on, i) => (
            <div key={i} className="flex flex-col items-center gap-0.5">
              <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: i * 0.04 }} className={clsx('h-5 w-5 rounded-full', on ? 'bg-gradient-to-br from-amber-300 to-ember shadow-[0_0_10px_rgba(255,140,60,.6)]' : i === 6 ? 'border border-dashed border-white/30' : 'bg-white/[0.08]')} />
              <span className="text-[9px] text-fog">{labels[i]}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Home screen: streak + entry to achievements and the game. */
export function HomeFunRow() {
  const { data } = useApi<Streak>('/api/me/streak');
  return (
    <section className="grid gap-3 sm:grid-cols-2">
      {data ? <Link href="/achievements" className="block transition hover:brightness-110"><StreakStrip streak={data} compact /></Link> : <div className="h-[104px] rounded-[24px] bg-white/[0.03]" />}
      <Link href="/game" className="group relative flex items-center gap-4 overflow-hidden rounded-[24px] bg-[linear-gradient(120deg,#3b0a1a,#160609)] p-3.5 ring-1 ring-white/[0.06] transition hover:ring-ember/40">
        <div className="relative h-[76px] w-[76px] shrink-0">
          <div className="game-disc absolute inset-0 rounded-full bg-[repeating-radial-gradient(circle_at_center,#1a0a0f_0_2px,#2a1118_2px_4px)] shadow-[0_0_30px_rgba(255,77,109,.35)]">
            <div className="absolute left-1/2 top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-ember-200 to-ember" />
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-bold uppercase tracking-wider text-ember-200">Новое · игра</div>
          <div className="font-display text-lg font-bold leading-tight">Угадай мелодию</div>
          <div className="truncate text-xs text-fog">10 отрывков, рейтинг недели, вызовы друзьям</div>
        </div>
        <span className="text-fog transition group-hover:translate-x-1">→</span>
      </Link>
    </section>
  );
}

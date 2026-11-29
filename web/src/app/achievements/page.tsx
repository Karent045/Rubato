'use client';
import { useEffect, useState } from 'react';
import Link from '@/components/VLink';
import { motion } from 'framer-motion';
import { clsx } from 'clsx';
import { Gamepad2, Lock } from 'lucide-react';
import { ErrorBox, PageLoader, PageTitle } from '@/components/ui';
import { checkAchievements, type AchievementsRes } from '@/components/AchievementToasts';
import { StreakStrip } from '@/components/StreakCard';

const TIER = ['', 'from-white/[0.10] to-white/[0.03]', 'from-ember/25 to-wine-500/10', 'from-amber-300/30 via-ember/20 to-wine-500/10'];

export default function AchievementsPage() {
  const [data, setData] = useState<AchievementsRes | null>(null);
  const [err, setErr] = useState<any>(null);
  const load = () => checkAchievements().then((r) => (r ? setData(r) : setErr({ message: 'Не удалось загрузить достижения' })));
  useEffect(() => { load(); }, []);
  if (err && !data) return <ErrorBox error={err} retry={load} />;
  if (!data) return <PageLoader />;
  const items = [...data.items].sort((a, b) => Number(b.unlocked) - Number(a.unlocked) || b.cur / b.goal - a.cur / a.goal);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageTitle title="Достижения" subtitle={`Открыто ${data.unlocked} из ${data.total}`} />
      <div className="h-2 overflow-hidden rounded-full bg-white/[0.08]"><motion.div initial={{ width: 0 }} animate={{ width: `${(data.unlocked / data.total) * 100}%` }} transition={{ duration: 1, ease: 'easeOut' }} className="h-full rounded-full bg-gradient-to-r from-ember to-amber-300" /></div>
      <StreakStrip streak={data.streak} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {items.map((a, k) => (
          <motion.div key={a.code} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: k * 0.025 }}
            className={clsx('relative overflow-hidden rounded-[24px] p-4 ring-1', a.unlocked ? `bg-gradient-to-br ${TIER[a.tier]} ring-white/10` : 'bg-white/[0.03] ring-white/[0.05]')}>
            {a.unlocked && a.tier === 3 && <span className="shine absolute inset-0" />}
            <div className={clsx('relative grid h-14 w-14 place-items-center rounded-2xl text-3xl', a.unlocked ? 'bg-white/10' : 'bg-white/[0.04] grayscale opacity-40')}>
              {a.emoji}{!a.unlocked && <Lock className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-ink p-1 text-fog" />}
            </div>
            <div className="relative mt-3 font-display text-sm font-bold leading-tight">{a.title}</div>
            <div className="relative mt-1 text-xs leading-snug text-fog">{a.desc}</div>
            {!a.unlocked ? (
              <div className="relative mt-3">
                <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]"><div className="h-full rounded-full bg-ember/80" style={{ width: `${Math.min(100, (a.cur / a.goal) * 100)}%` }} /></div>
                <div className="mt-1 text-[11px] tabular-nums text-fog">{fmt(a.cur)} / {fmt(a.goal)}</div>
              </div>
            ) : a.unlocked_at && <div className="relative mt-3 text-[11px] text-ember-200">✓ {new Date(a.unlocked_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}</div>}
          </motion.div>
        ))}
      </div>
      <Link href="/game" className="group flex items-center gap-4 rounded-[24px] bg-white/[0.04] p-4 ring-1 ring-white/[0.06] transition hover:ring-ember/40">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-ember/20 text-ember"><Gamepad2 className="h-6 w-6" /></span>
        <span className="flex-1"><span className="block font-display font-bold">Угадай мелодию</span><span className="block text-sm text-fog">Ещё 4 достижения ждут в игре</span></span>
        <span className="text-fog transition group-hover:translate-x-1">→</span>
      </Link>
    </div>
  );
}
const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString('ru-RU') : n.toFixed(1));

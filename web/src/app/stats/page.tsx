'use client';
import { useState } from 'react';
import Link from '@/components/VLink';
import { motion } from 'framer-motion';
import { Clock, Headphones, Music2, TrendingUp } from 'lucide-react';
import { useApi } from '@/lib/api';
import { Cover, Empty, ErrorBox, PageLoader, PageTitle, Segmented, SectionHead } from '@/components/ui';
import { PlaylistCover } from '@/components/Cards';
import { fmtHours, timeAgo } from '@/lib/format';
import { usePlayer } from '@/store/player';
import type { Track } from '@/lib/types';

interface Stats {
  days: number; totals: { plays: number; listened_ms: number; unique_tracks: number; completed: number }; all_time: { plays: number; listened_ms: number };
  top_tracks: (Track & { my_plays: number; my_ms: number })[]; top_artists: { name: string; plays: number; listened_ms: number; cover_url: string | null }[];
  daily: { day: string; listened_ms: number; plays: number }[]; hours: { hour: number; plays: number }[]; moods: { mood: string; plays: number }[];
  top_playlist: { id: string; title: string; plays: number; cover_url: string | null } | null; recent: (Track & { played_at: string })[];
}

export default function StatsPage() {
  const [days, setDays] = useState<'7' | '30' | '365'>('30');
  const { data, error, reload } = useApi<Stats>(`/api/stats?days=${days}`);
  if (error && !data) return <ErrorBox error={error} retry={reload} />;
  return (
    <div className="space-y-8">
      <PageTitle title="Статистика" subtitle="Как вы слушаете музыку" right={<Link href="/wrapped" className="btn-primary h-11">✨ Итоги</Link>} />
      <Segmented value={days} onChange={setDays} options={[{ value: '7', label: '7 дней' }, { value: '30', label: '30 дней' }, { value: '365', label: 'Год' }]} />
      {!data ? <PageLoader /> : data.all_time.plays === 0 ? <Empty icon={<Headphones className="h-7 w-7" />} title="Пока нет данных" text="Послушайте пару треков — статистика появится здесь." /> : <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi icon={<Clock />} label="Время прослушивания" value={fmtHours(data.totals.listened_ms)} sub={`всего ${fmtHours(data.all_time.listened_ms)}`} />
          <Kpi icon={<TrendingUp />} label="Прослушиваний" value={String(data.totals.plays)} sub={`${data.totals.completed} до конца`} />
          <Kpi icon={<Music2 />} label="Разных треков" value={String(data.totals.unique_tracks)} />
          <Kpi icon={<Headphones />} label="В среднем в день" value={fmtHours(data.totals.listened_ms / Math.min(Number(days), 60))} />
        </div>
        <section className="glass rounded-[28px] p-5 sm:p-6">
          <SectionHead title="Активность по дням" />
          <BarChart data={data.daily.map((d) => ({ label: d.day.slice(5).split('-').reverse().join('.'), value: d.listened_ms / 60000, tip: `${fmtHours(d.listened_ms)} · ${d.plays} прослуш.` }))} unit="мин" />
        </section>
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="glass rounded-[28px] p-5 sm:p-6">
            <SectionHead title="Самые прослушиваемые" />
            <ol className="space-y-1">
              {data.top_tracks.map((t, i) => (
                <li key={t.id}><button onClick={() => usePlayer.getState().playTracks(data.top_tracks, i, { type: 'track', title: 'Топ треков' })} className="flex w-full items-center gap-3 rounded-2xl p-2 text-left hover:bg-white/[0.05]">
                  <span className="w-6 text-center font-display font-bold text-ember">{i + 1}</span>
                  <Cover src={t.cover_url} seed={t.id} className="h-11 w-11" rounded="rounded-xl" />
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{t.title}</span><span className="block truncate text-sm text-fog">{t.artist}</span></span>
                  <span className="text-right text-sm"><b>{t.my_plays}</b><span className="block text-xs text-fog">{fmtHours(t.my_ms)}</span></span>
                </button></li>
              ))}
            </ol>
          </section>
          <section className="glass rounded-[28px] p-5 sm:p-6">
            <SectionHead title="Любимые исполнители" />
            <div className="space-y-3">
              {data.top_artists.map((a) => {
                const max = data.top_artists[0].plays;
                return (
                  <Link key={a.name} href={`/artist/${encodeURIComponent(a.name)}`} className="flex items-center gap-3">
                    <Cover src={a.cover_url} seed={a.name} className="h-11 w-11" rounded="rounded-full" />
                    <div className="min-w-0 flex-1">
                      <div className="flex justify-between text-sm"><span className="truncate font-semibold">{a.name}</span><span className="text-fog">{a.plays}</span></div>
                      <div className="mt-1.5 h-1.5 rounded-full bg-white/[0.07]"><motion.div initial={{ width: 0 }} animate={{ width: `${(a.plays / max) * 100}%` }} className="h-full rounded-full bg-gradient-to-r from-ember-600 to-ember-300" /></div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <section className="glass rounded-[28px] p-5 sm:p-6 lg:col-span-2">
            <SectionHead title="Время суток" />
            <BarChart data={Array.from({ length: 24 }, (_, h) => ({ label: String(h), value: data.hours.find((x) => x.hour === h)?.plays ?? 0, tip: `${h}:00 — ${data.hours.find((x) => x.hour === h)?.plays ?? 0} прослуш.` }))} unit="" compact />
          </section>
          <section className="glass rounded-[28px] p-5 sm:p-6">
            <SectionHead title="Популярный плей-лист" />
            {data.top_playlist ? (
              <Link href={`/playlist/${data.top_playlist.id}`} className="flex items-center gap-4">
                <PlaylistCover p={{ id: data.top_playlist.id, cover_url: data.top_playlist.cover_url, mini_covers: [] }} className="h-20 w-20" />
                <div className="min-w-0"><div className="truncate font-semibold">{data.top_playlist.title}</div><div className="text-sm text-fog">{data.top_playlist.plays} прослушиваний</div></div>
              </Link>
            ) : <p className="text-sm text-fog">Слушайте плей-листы — здесь появится самый любимый.</p>}
          </section>
        </div>
        <section className="glass rounded-[28px] p-5 sm:p-6">
          <SectionHead title="Недавняя активность" href="/history" />
          <div className="space-y-1">{data.recent.map((t, i) => (
            <div key={i} className="flex items-center gap-3 p-1.5"><Cover src={t.cover_url} seed={t.id} className="h-10 w-10" rounded="rounded-lg" />
              <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{t.title}</div><div className="truncate text-xs text-fog">{t.artist}</div></div>
              <span className="text-xs text-fog-500">{timeAgo(t.played_at)}</span></div>
          ))}</div>
        </section>
      </>}
    </div>
  );
}

function Kpi({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub?: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="glass relative overflow-hidden rounded-[24px] p-4 sm:p-5">
      <div className="absolute -right-6 -top-6 h-20 w-20 rounded-full bg-ember/15 blur-2xl" />
      <div className="text-ember [&>svg]:h-5 [&>svg]:w-5">{icon}</div>
      <div className="mt-3 font-display text-2xl font-bold sm:text-3xl">{value}</div>
      <div className="text-xs text-fog sm:text-sm">{label}</div>
      {sub && <div className="mt-1 text-xs text-fog-500">{sub}</div>}
    </motion.div>
  );
}

function BarChart({ data, compact }: { data: { label: string; value: number; tip: string }[]; unit: string; compact?: boolean }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const every = Math.ceil(data.length / (compact ? 8 : 10));
  return (
    <div>
      <div className="flex h-40 items-end gap-[3px] sm:gap-1">
        {data.map((d, i) => (
          <div key={i} className="group relative flex h-full flex-1 items-end" title={d.tip}>
            <motion.div initial={{ height: 0 }} animate={{ height: `${Math.max(d.value > 0 ? 4 : 1.5, (d.value / max) * 100)}%` }} transition={{ delay: i * 0.008 }}
              className={`w-full rounded-t-md ${d.value > 0 ? 'bg-gradient-to-t from-ember-700 to-ember-300 group-hover:to-ember-200' : 'bg-white/[0.06]'}`} />
            <span className="pointer-events-none absolute -top-8 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink-500 px-2 py-1 text-[11px] group-hover:block">{d.tip}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-[3px] text-[10px] text-fog-500 sm:gap-1">{data.map((d, i) => <span key={i} className="flex-1 text-center">{i % every === 0 ? d.label : ''}</span>)}</div>
    </div>
  );
}

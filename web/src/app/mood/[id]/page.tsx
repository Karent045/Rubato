'use client';
import { use, useEffect, useRef } from 'react';
import Link from '@/components/VLink';
import { motion } from 'framer-motion';
import { Pause, Play, Shuffle, Sparkles } from 'lucide-react';
import { useApi } from '@/lib/api';
import { haptic } from '@/lib/telegram';
import { isWave, startWave } from '@/lib/wave';
import { usePlayer } from '@/store/player';
import { Empty, ErrorBox, PageLoader } from '@/components/ui';
import { TrackPanel } from '@/components/Collection';
import type { Mood, Track } from '@/lib/types';

export default function MoodPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, reload } = useApi<{ mood: Mood; tracks: Track[] }>(`/api/moods/${id}`);
  const live = usePlayer((s) => s.playing && s.context?.type === 'wave' && s.context?.id === id);
  const auto = useRef(false);
  // t.me/…?startapp=vibe_cs2 or the bot's /vibe buttons → the vibe starts by itself
  useEffect(() => {
    if (auto.current || !data) return;
    if (new URLSearchParams(location.search).get('play') === '1') { auto.current = true; history.replaceState(null, '', location.pathname); if (!isWave(id)) startWave(id, data ? `${data.mood.emoji ?? ''} ${data.mood.title}`.trim() : undefined); }
  }, [data, id]);
  if (error && !data) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <PageLoader />;
  const m = data.mood; const [a, b] = m.colors;
  const ctx = { type: 'mood' as const, id, title: m.title };
  const covers = data.tracks.map((t) => t.cover_url).filter(Boolean).slice(0, 5) as string[];
  const toggle = () => { haptic('medium'); if (live) usePlayer.getState().setPlaying(false); else if (isWave(id)) usePlayer.getState().setPlaying(true); else startWave(id, `${m.emoji ?? ''} ${m.title}`.trim()); };
  const shuffle = () => { const list = [...data.tracks].sort(() => Math.random() - 0.5); usePlayer.getState().playTracks(list, 0, ctx); haptic('light'); };
  return (
    <div>
      <header data-vt-hero="" className="relative mb-6 overflow-hidden rounded-[34px] p-6 pb-7 ring-1 ring-white/10 sm:p-10"
        style={{ background: `radial-gradient(110% 90% at 0% 0%, ${a} 0%, ${a}00 60%), radial-gradient(120% 120% at 100% 100%, ${a}99 0%, ${b} 62%), ${b}` }}>
        <div className="vibe-blob pointer-events-none absolute -right-16 -top-20 h-72 w-72 rounded-full blur-3xl" style={{ background: `${a}77` }} />
        <div className="vibe-blob pointer-events-none absolute -bottom-24 left-10 h-60 w-60 rounded-full blur-3xl" style={{ background: `${a}44`, animationDelay: '-3s' }} />
        {/* covers stack */}
        <div className="pointer-events-none absolute right-4 top-6 hidden h-48 w-64 sm:block">
          {covers.slice(0, 4).map((c, k) => (
            <motion.img key={c + k} src={c} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} initial={{ opacity: 0, y: 20, rotate: 0 }} animate={{ opacity: 1 - k * 0.15, y: 0, rotate: (k - 1.5) * 9 }} transition={{ delay: 0.1 + k * 0.07, type: 'spring' }}
              className="absolute top-0 h-36 w-36 rounded-[22px] object-cover shadow-[0_20px_50px_rgba(0,0,0,.5)] ring-1 ring-white/15" style={{ right: k * 34, zIndex: 5 - k }} />
          ))}
        </div>
        <div className="relative">
          <div className="vibe-float inline-block text-[72px] leading-none drop-shadow-[0_10px_30px_rgba(0,0,0,.4)] sm:text-[92px]">{m.emoji ?? '🎧'}</div>
          <div className="mt-3 text-xs font-bold uppercase tracking-[0.22em] text-white/70">Вайб</div>
          <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-1 font-display text-[44px] font-bold leading-[0.95] tracking-tight sm:text-6xl">{m.title}</motion.h1>
          <p className="mt-2 max-w-md text-white/80">{m.subtitle}</p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <motion.button whileTap={{ scale: 0.95 }} onClick={toggle} className="flex h-14 items-center gap-2 rounded-full bg-white px-7 font-display text-base font-bold text-ink shadow-[0_12px_40px_rgba(0,0,0,.35)]">
              {live ? <><Pause className="h-5 w-5 fill-current" />Пауза</> : <><Play className="h-5 w-5 fill-current" />Включить вайб</>}
            </motion.button>
            {data.tracks.length > 1 && <button onClick={shuffle} className="flex h-14 items-center gap-2 rounded-full bg-black/25 px-5 font-semibold backdrop-blur hover:bg-black/35"><Shuffle className="h-5 w-5" />Перемешать</button>}
          </div>
          <p className="mt-4 text-xs text-white/60">Бесконечно: когда треки закончатся, подберём новые под этот вайб{data.tracks.length ? ` · ${data.tracks.length} треков на полке` : ''}</p>
        </div>
      </header>
      {!data.tracks.length ? (
        <Empty icon={<Sparkles className="h-7 w-7" />} title="Вайб собирается" text="Нажмите «Включить вайб» — подберём треки прямо сейчас. Свои треки можно отметить этим вайбом в меню «…» → «Редактировать»."
          action={<Link href="/library" className="btn-ghost">Моя музыка</Link>} />
      ) : <TrackPanel tracks={data.tracks} ctx={ctx} />}
    </div>
  );
}

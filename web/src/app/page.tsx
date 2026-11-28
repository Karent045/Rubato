'use client';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Play, Pause, Upload, Disc3, Radio, Sparkles } from 'lucide-react';
import { useApi } from '@/lib/api';
import { usePlayer } from '@/store/player';
import { useUI } from '@/store/ui';
import { Cover, EqBars, ErrorBox, SectionHead, Shelf, Skeleton, Empty } from '@/components/ui';
import { WaveCard } from '@/components/WaveCard';
import { HomeFunRow } from '@/components/StreakCard';
import { useEffect } from 'react';
import { startWave } from '@/lib/wave';
import { TrackCard, PlaylistCard } from '@/components/Cards';
import { TrackList } from '@/components/TrackRow';
import { greeting, fmtTime } from '@/lib/format';
import type { Mood, Playlist, Track } from '@/lib/types';

interface Home {
  user: { name: string; avatar_url: string | null };
  continue: { track: Track; position_ms: number; context: { type: any; id: string | null } } | null;
  recent: Track[]; popular: Track[]; fresh: Track[]; recently_added: Track[]; recommendations: Track[]; sc_top?: Track[]; playlists: Playlist[]; moods: Mood[]; catalog?: Track[];
}

export default function HomePage() {
  const { data, error, reload } = useApi<Home>('/api/home');
  // t.me/…?startapp=wave → straight into «Моя волна»
  useEffect(() => { if (new URLSearchParams(location.search).get('wave') === '1') { history.replaceState(null, '', '/'); startWave(null); } }, []);
  if (error && !data) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <HomeSkeleton />;
  const hero = data.continue?.track ?? data.recent[0] ?? data.recently_added[0] ?? data.popular[0];
  const empty = !data.recent.length && !data.recently_added.length && !data.popular.length && !data.catalog?.length;
  return (
    <div className="space-y-9">
      <header className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-fog">{greeting()},</p>
          <h1 className="truncate font-display text-3xl font-bold tracking-tight sm:text-4xl">{data.user.name}</h1>
        </div>
        <Link href="/profile" className="lg:hidden"><Cover src={data.user.avatar_url} seed={data.user.name} className="h-11 w-11" rounded="rounded-full" /></Link>
      </header>

      <WaveCard moods={data.moods} />

      <HomeFunRow />

      {data.recent.length >= 3 && (
        <Link href="/wrapped" className="group flex items-center gap-4 overflow-hidden rounded-[24px] bg-gradient-to-r from-wine-500/60 via-ember/30 to-transparent p-4 ring-1 ring-white/[0.06] transition hover:ring-ember/40">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/10 text-2xl transition group-hover:scale-110">✨</span>
          <span className="min-w-0 flex-1"><span className="block font-display font-bold">Ваши итоги</span><span className="block truncate text-sm text-fog-300">Минуты, любимые исполнители и ваш музыкальный характер</span></span>
          <span className="text-fog transition group-hover:translate-x-1">→</span>
        </Link>
      )}

      {hero && <Hero track={hero} resume={data.continue?.track.id === hero.id ? data.continue.position_ms : 0} label={data.continue?.track.id === hero.id ? 'Продолжить прослушивание' : data.recent[0]?.id === hero.id ? 'Недавно звучало' : 'Для вас'} list={data.continue ? [data.continue.track, ...data.recent.filter((t) => t.id !== hero.id)] : [hero, ...data.recent.filter((t) => t.id !== hero.id)]} />}

      {empty && (
        <Empty icon={<Upload className="h-7 w-7" />} title="Начните свою коллекцию" text="Загрузите аудио или видео, на которое у вас есть права, — или отправьте файл боту в Telegram."
          action={<div className="flex flex-wrap justify-center gap-3"><Link href="/upload" className="btn-primary"><Upload className="h-4 w-4" />Добавить музыку</Link><Link href="/catalog" className="btn-ghost"><Radio className="h-4 w-4" />Открыть каталог</Link></div>} />
      )}

      {data.recent.length > 0 && <section><SectionHead title="Недавно прослушанные" href="/history" />
        <Shelf>{data.recent.map((t, i) => <TrackCard key={t.id} track={t} list={data.recent} index={i} ctx={{ type: 'history', title: 'Недавно прослушанные' }} />)}</Shelf></section>}

      <section>
        <SectionHead title="Под настроение" />
        <Shelf>
          {data.moods.map((m, i) => (
            <motion.div key={m.id} className="shrink-0 snap-start" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }}>
              <Link href={`/mood/${m.id}`} className="group relative block h-[108px] w-[168px] shrink-0 snap-start overflow-hidden rounded-[22px] p-4 sm:w-[200px]" style={{ background: `linear-gradient(135deg, ${m.colors[0]}, ${m.colors[1]})` }}>
                <div className="absolute -right-6 -bottom-8 h-24 w-24 rounded-full bg-white/10 blur-xl transition group-hover:scale-125" />
                <div className="relative font-display text-lg font-bold">{m.title}</div>
                <div className="relative text-xs text-white/70">{m.subtitle}</div>
              </Link>
            </motion.div>
          ))}
        </Shelf>
      </section>

      {!!data.catalog?.length && (
        <section>
          <SectionHead title="Каталог Rubato" href="/catalog" />
          <Shelf>{data.catalog.map((t, i) => <TrackCard key={t.id} track={t} list={data.catalog!} index={i} ctx={{ type: 'home', title: 'Каталог Rubato' }} />)}</Shelf>
        </section>
      )}

      {!!data.sc_top?.length && (
        <section>
          <SectionHead title="Популярное сейчас" action={<button onClick={() => usePlayer.getState().playTracks(data.sc_top!, 0, { type: 'home', title: 'Популярное сейчас' })} className="chip"><Radio className="h-4 w-4" />Слушать</button>} />
          <Shelf>{data.sc_top.map((t, i) => <TrackCard key={t.id} track={t} list={data.sc_top!} index={i} ctx={{ type: 'home', title: 'Популярное сейчас' }} />)}</Shelf>
        </section>
      )}

      {data.playlists.length > 0 && <section><SectionHead title="Мои плей-листы" href="/playlists" /><Shelf>{data.playlists.map((p) => <PlaylistCard key={p.id} p={p} />)}</Shelf></section>}

      {data.recommendations.length > 0 && (
        <section>
          <SectionHead title="Рекомендации для вас" action={<button onClick={() => usePlayer.getState().playTracks(data.recommendations, 0, { type: 'radio', title: 'Рекомендации' })} className="chip"><Radio className="h-4 w-4" />Слушать</button>} />
          <Shelf>{data.recommendations.map((t, i) => <TrackCard key={t.id} track={t} list={data.recommendations} index={i} ctx={{ type: 'home', title: 'Рекомендации' }} />)}</Shelf>
        </section>
      )}

      <div className="grid gap-9 xl:grid-cols-2">
        {data.popular.length > 0 && <section><SectionHead title="Больше всего прослушиваний" action={<button onClick={() => usePlayer.getState().playTracks(data.popular, 0, { type: 'home', title: 'Популярное' })} className="chip"><Radio className="h-4 w-4" />Слушать</button>} /><div className="glass rounded-[28px] p-2 sm:p-3"><TrackList tracks={data.popular.slice(0, 8)} ctx={{ type: 'home', title: 'Популярное' }} showIndex /></div></section>}
        {data.recently_added.length > 0 && <section><SectionHead title="Недавно добавленные" href="/recent" /><div className="glass rounded-[28px] p-2 sm:p-3"><TrackList tracks={data.recently_added.slice(0, 6)} ctx={{ type: 'library', title: 'Недавно добавленные' }} /></div></section>}
      </div>

      {data.fresh.length > 0 && <section><SectionHead title="Новые добавления сообщества" /><Shelf>{data.fresh.map((t, i) => <TrackCard key={t.id} track={t} list={data.fresh} index={i} ctx={{ type: 'home', title: 'Новое' }} />)}</Shelf></section>}

      <div className="grid gap-3 sm:grid-cols-3">
        <QuickLink href="/upload" icon={<Upload className="h-5 w-5" />} title="Добавить музыку" text="Аудио, видео или ссылка TikTok" />
        <QuickLink href="/playlists?new=1" icon={<Disc3 className="h-5 w-5" />} title="Новый плей-лист" text="Соберите свою подборку" />
        <QuickLink href="/room/new" icon={<Sparkles className="h-5 w-5" />} title="Слушать вместе" text="Синхронно с друзьями" />
      </div>
    </div>
  );
}

function Hero({ track, resume, label, list }: { track: Track; resume: number; label: string; list: Track[] }) {
  const isCurrent = usePlayer((s) => s.queue[s.index]?.id === track.id);
  const playing = usePlayer((s) => s.playing);
  const { playTracks, toggle } = usePlayer.getState();
  const open = useUI((s) => s.open);
  const pct = track.duration_ms ? (resume / track.duration_ms) * 100 : 0;
  return (
    <motion.section initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} className="relative overflow-hidden rounded-[32px] border border-white/[0.07] shadow-card">
      {track.cover_url && <img src={track.cover_url} alt="" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-50 blur-3xl saturate-150" />}
      <div className="absolute inset-0 bg-gradient-to-br from-wine-700/80 via-ink/70 to-ink/90" />
      <div className="relative flex flex-col gap-6 p-5 sm:flex-row sm:items-center sm:p-8">
        <div className="relative mx-auto w-[62%] max-w-[260px] sm:mx-0 sm:w-[220px] lg:w-[260px]">
          <div className="absolute -inset-4 rounded-[36px] bg-ember/25 blur-2xl" />
          <Cover src={track.cover_url} seed={track.id} className="relative aspect-square w-full shadow-glow-lg" rounded="rounded-[28px]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.18em] text-ember-300">{isCurrent && <EqBars playing={playing} />}{label}</div>
          <h2 className="mt-3 line-clamp-2 font-display text-3xl font-bold leading-tight sm:text-5xl">{track.title}</h2>
          <Link href={`/artist/${encodeURIComponent(track.artist)}`} className="mt-2 inline-block text-lg text-fog-300 hover:text-snow">{track.artist}</Link>
          {resume > 0 && (
            <div className="mt-4 max-w-sm">
              <div className="h-1 rounded-full bg-white/10"><div className="h-full rounded-full bg-ember" style={{ width: `${pct}%` }} /></div>
              <div className="mt-1.5 text-xs text-fog">Остановились на {fmtTime(resume)} из {fmtTime(track.duration_ms)}</div>
            </div>
          )}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button onClick={() => (isCurrent ? toggle() : playTracks(list, 0, { type: 'home', title: label }, resume))} className="btn-primary h-12 px-7 text-base">
              {isCurrent && playing ? <><Pause className="h-5 w-5 fill-white" />Пауза</> : <><Play className="h-5 w-5 fill-white" />{resume ? 'Продолжить' : 'Слушать'}</>}
            </button>
            <button onClick={() => open({ type: 'track-menu', track })} className="btn-ghost h-12">Ещё</button>
          </div>
        </div>
      </div>
    </motion.section>
  );
}

function QuickLink({ href, icon, title, text }: { href: string; icon: React.ReactNode; title: string; text: string }) {
  return (
    <Link href={href} className="glass group flex items-center gap-4 rounded-3xl p-4 transition hover:bg-white/[0.07]">
      <span className="grid h-11 w-11 place-items-center rounded-2xl bg-ember/15 text-ember transition group-hover:shadow-glow">{icon}</span>
      <span className="min-w-0"><span className="block font-semibold">{title}</span><span className="block truncate text-xs text-fog">{text}</span></span>
    </Link>
  );
}

function HomeSkeleton() {
  return (
    <div className="space-y-8">
      <Skeleton className="h-10 w-56" />
      <Skeleton className="h-[280px] w-full rounded-[32px]" />
      <div className="flex gap-4 overflow-hidden">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-[180px] w-[150px] shrink-0 rounded-[22px]" />)}</div>
    </div>
  );
}

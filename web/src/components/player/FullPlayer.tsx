'use client';
import { AnimatePresence, motion, useDragControls } from 'framer-motion';
import { ChevronDown, Heart, ListMusic, ListPlus, MoreHorizontal, Moon, Quote, Share2, Users } from 'lucide-react';
import { clsx } from 'clsx';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usePlayer } from '@/store/player';
import { useUI } from '@/store/ui';
import { Cover } from '../ui';
import { Waveform } from './Waveform';
import { Visualizer } from './Visualizer';
import { TransportControls, VolumeControl } from './Controls';
import { Lyrics } from './Lyrics';
import { Queue, RadioBadge } from './Queue';
import { ScSlot, ScTapHint } from './SoundCloudHost';
import { isSoundCloud } from '@/lib/soundcloud';
import { toggleFavorite } from '@/lib/actions';
import { backButton, haptic } from '@/lib/telegram';
import { fmtTime } from '@/lib/format';

export function FullPlayer() {
  const full = usePlayer((s) => s.full);
  const setFull = usePlayer((s) => s.setFull);
  const t = usePlayer((s) => s.queue[s.index]);
  useEffect(() => backButton(full, () => setFull(false)), [full, setFull]);
  return <AnimatePresence>{full && t && <FullPlayerInner key="fp" />}</AnimatePresence>;
}

function FullPlayerInner() {
  const t = usePlayer((s) => s.queue[s.index])!;
  const playing = usePlayer((s) => s.playing);
  const panel = usePlayer((s) => s.panel);
  const lyricsFull = usePlayer((s) => s.lyricsFull);
  const context = usePlayer((s) => s.context);
  const sleepAt = usePlayer((s) => s.sleepAt);
  const sleepEnd = usePlayer((s) => s.sleepEndOfTrack);
  const error = usePlayer((s) => s.error);
  const { setFull, setPanel } = usePlayer.getState();
  const open = useUI((s) => s.open);
  const router = useRouter();
  const controls = useDragControls();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!sleepAt) return; const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, [sleepAt]);
  const mobilePanel = panel; // on phones the panel replaces artwork

  const share = () => t.share ? open({ type: 'share', kind: 'track', title: t.title, subtitle: t.artist, links: t.share }) : open({ type: 'edit-track', track: t });

  return (
    <motion.div className="fixed inset-0 z-[60] overflow-hidden bg-ink" initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
      transition={{ type: 'spring', damping: 32, stiffness: 300 }} drag="y" dragListener={false} dragControls={controls} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.5 }}
      onDragEnd={(_, i) => { if (i.offset.y > 140 || i.velocity.y > 700) setFull(false); }}>
      {/* ambient background from the artwork */}
      <div className="pointer-events-none absolute inset-0">
        {t.cover_url && (
          <div className="absolute left-0 top-0 h-1/4 w-1/4 origin-top-left scale-[4.6]">
            <img src={t.cover_url} alt="" className="h-full w-full object-cover opacity-45 blur-[22px] saturate-150" />
          </div>
        )}
        <div className="absolute -left-1/4 -top-1/4 hidden h-[70vh] w-[70vh] rounded-full bg-wine-500/50 blur-[120px] animate-float lg:block" />
        <div className="absolute -bottom-1/4 -right-1/4 hidden h-[60vh] w-[60vh] rounded-full bg-ember/20 blur-[140px] animate-float [animation-delay:-6s] lg:block" />
        <div className="absolute inset-0 bg-gradient-to-b from-ink/30 via-ink/60 to-ink" />
      </div>

      <div className="relative mx-auto flex h-full max-w-6xl flex-col px-5 pt-[calc(var(--content-top)+8px)] pb-[calc(var(--safe-bottom)+14px)] sm:px-8">
        {/* header */}
        <div className="flex items-center justify-between gap-3 touch-none" onPointerDown={(e) => controls.start(e)}>
          <button onClick={() => setFull(false)} className="btn-icon" aria-label="Свернуть"><ChevronDown className="h-7 w-7" /></button>
          <div className="min-w-0 text-center">
            <div className="label flex items-center justify-center gap-2">{context?.type === 'playlist' ? 'Из плей-листа' : context?.type === 'radio' ? 'Радио' : 'Сейчас играет'} <RadioBadge /></div>
            {context?.title && <div className="truncate text-sm font-semibold">{context.title}</div>}
          </div>
          <button onClick={() => open({ type: 'track-menu', track: t })} className="btn-icon" aria-label="Ещё"><MoreHorizontal className="h-6 w-6" /></button>
        </div>

        <div className="flex min-h-0 flex-1 gap-10 pt-4 lg:pt-8">
          {/* left: artwork / panel */}
          <div className={clsx('flex min-h-0 flex-1 flex-col', lyricsFull && 'lg:hidden')}>
            <div className="relative flex min-h-0 flex-1 items-center justify-center">
              <AnimatePresence mode="wait">
                {mobilePanel && !lyricsFull ? (
                  <motion.div key={panel} className="absolute inset-0 lg:hidden" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                    {panel === 'lyrics' ? <Lyrics track={t} /> : <Queue />}
                  </motion.div>
                ) : null}
              </AnimatePresence>
              <motion.div className={clsx('relative aspect-square w-full max-w-[min(78vw,46vh)] lg:max-w-[min(420px,48vh)]', mobilePanel && 'max-lg:invisible')}
                animate={{ scale: playing ? 1 : 0.9 }} transition={{ type: 'spring', stiffness: 200, damping: 20 }}>
                <div className="absolute -inset-6 rounded-[44px] bg-ember/30 blur-3xl transition-opacity duration-700" style={{ opacity: playing ? 0.9 : 0.3 }} />
                <Cover src={t.cover_url} seed={t.id} className="relative h-full w-full shadow-glow-lg" rounded="rounded-[32px]" />
              </motion.div>
            </div>

            {/* title row */}
            <div className="mt-6 flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <motion.h2 key={t.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="truncate font-display text-2xl font-bold sm:text-3xl">{t.title}</motion.h2>
                <Link href={`/artist/${encodeURIComponent(t.artist)}`} onClick={() => setFull(false)} className="truncate text-base text-fog hover:text-snow">{t.artist}</Link>
              </div>
              <button onClick={() => toggleFavorite(t)} className={clsx('btn-icon h-12 w-12', t.is_favorite && 'text-ember')} aria-label="В любимые">
                <Heart className={clsx('h-6 w-6', t.is_favorite && 'fill-ember')} />
              </button>
            </div>

            {isSoundCloud(t) ? (
              <>
                <ScSlot />
                <div className="mt-2"><Waveform peaks={null} height={36} /></div>
                <ScTapHint />
                {/* the only credit kept on purpose: SoundCloud's API terms require crediting the source with a link to the original */}
                {t.source_url && <a href={t.source_url} target="_blank" rel="noopener noreferrer" className="mt-1 block text-center text-[10px] text-fog-500/70 hover:text-fog">SoundCloud ↗</a>}
              </>
            ) : (
              <>
                <Visualizer className="pointer-events-none mt-3 h-7 w-full opacity-60" bars={64} />
                <div className="mt-1"><Waveform peaks={t.peaks} height={48} /></div>
              </>
            )}
            {error && <p className="mt-2 text-center text-sm text-ember-300">{error}</p>}

            <div className="mt-4"><TransportControls /></div>

            {/* bottom actions */}
            <div className="mt-5 flex items-center justify-between gap-1">
              <button onClick={() => setPanel(panel === 'lyrics' ? null : 'lyrics')} className={clsx('btn-icon', panel === 'lyrics' && 'text-ember bg-ember/10')} aria-label="Текст песни"><Quote className="h-5 w-5" /></button>
              <button onClick={() => open({ type: 'add-to-playlist', tracks: [t] })} className="btn-icon" aria-label="В плей-лист"><ListPlus className="h-5 w-5" /></button>
              <button onClick={() => open({ type: 'sleep' })} className={clsx('btn-icon relative', (sleepAt || sleepEnd) && 'text-ember')} aria-label="Таймер сна">
                <Moon className="h-5 w-5" />
                {sleepAt && <span className="absolute -bottom-1 text-[10px] font-bold tabular-nums">{fmtTime(Math.max(0, sleepAt - now))}</span>}
              </button>
              <button onClick={() => { setFull(false); router.push('/room/new'); }} className="btn-icon" aria-label="Слушать вместе"><Users className="h-5 w-5" /></button>
              <button onClick={share} className="btn-icon" aria-label="Поделиться"><Share2 className="h-5 w-5" /></button>
              <button onClick={() => { setPanel(panel === 'queue' ? null : 'queue'); haptic('select'); }} className={clsx('btn-icon', panel === 'queue' && 'text-ember bg-ember/10')} aria-label="Очередь"><ListMusic className="h-5 w-5" /></button>
            </div>
            <VolumeControl className="mt-3 mx-auto w-full max-w-sm" />
          </div>

          {/* right column on desktop: lyrics / queue */}
          <div className={clsx('hidden min-h-0 flex-col lg:flex', lyricsFull ? 'flex-1' : 'w-[400px] xl:w-[460px]')}>
            <div className="mb-4 flex gap-2">
              <button onClick={() => setPanel('lyrics')} className={clsx('chip', (panel ?? 'lyrics') === 'lyrics' && 'chip-active')}>Текст</button>
              <button onClick={() => setPanel('queue')} className={clsx('chip', panel === 'queue' && 'chip-active')}>Очередь</button>
            </div>
            <div className="glass min-h-0 flex-1 rounded-[28px] p-6">
              {(panel ?? 'lyrics') === 'lyrics' ? <Lyrics track={t} big={lyricsFull} /> : <Queue />}
            </div>
          </div>
        </div>
      </div>

      {/* phone: fullscreen lyrics */}
      <AnimatePresence>
        {lyricsFull && (
          <motion.div className="fixed inset-0 z-[70] bg-ink/95 backdrop-blur-xl px-6 pt-[calc(var(--content-top)+20px)] pb-[calc(var(--safe-bottom)+20px)] lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Lyrics track={t} big />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

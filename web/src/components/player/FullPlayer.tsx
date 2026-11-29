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
import { LyricWidgets, WeatherOverlay } from './LyricWidgets';
import { Queue, RadioBadge } from './Queue';
import { ScSlot, ScTapHint } from './SoundCloudHost';
import { isSoundCloud } from '@/lib/soundcloud';
import { toggleFavorite } from '@/lib/actions';
import { LikeButton, DislikeButton } from '../LikeButton';
import { backButton, haptic } from '@/lib/telegram';
import { fmtTime } from '@/lib/format';

export function FullPlayer() {
  const full = usePlayer((s) => s.full);
  const setFull = usePlayer((s) => s.setFull);
  const t = usePlayer((s) => (s.context?.type === 'game' ? undefined : s.queue[s.index]));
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
  const land = useLandscapePhone();
  const tint = useCoverTint(t?.cover_url);

  const share = () => t.share ? open({ type: 'share', kind: 'track', title: t.title, subtitle: t.artist, links: t.share, cover: t.cover_url }) : open({ type: 'edit-track', track: t });

  return (
    <motion.div className="fixed inset-0 z-[60] overflow-hidden bg-ink" initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
      transition={{ type: 'spring', damping: 32, stiffness: 300 }} drag="y" dragListener={false} dragControls={controls} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.5 }}
      onDragEnd={(_, i) => { if (i.offset.y > 140 || i.velocity.y > 700) setFull(false); }}>
      {/* ambient background from the artwork */}
      <div className="pointer-events-none absolute inset-0">
        {tint && <div className="absolute inset-0 transition-[background] duration-1000" style={{ background: `radial-gradient(110% 80% at 15% 10%, rgba(${tint},.62) 0%, rgba(${tint},0) 60%), radial-gradient(90% 70% at 90% 90%, rgba(${tint},.38) 0%, rgba(${tint},0) 65%)` }} />}
        {t.cover_url && (
          <div className="absolute left-0 top-0 h-1/4 w-1/4 origin-top-left scale-[4.6]">
            <img src={t.cover_url} alt="" className="h-full w-full object-cover opacity-45 blur-[22px] saturate-150" />
          </div>
        )}
        {(land || lyricsFull) && t.cover_url && (
          <div className="absolute left-1/2 top-1/2 -ml-[20vmax] -mt-[20vmax] h-[40vmax] w-[40vmax]">
            <img src={t.cover_url} alt="" className="lyr-ambient h-full w-full rounded-full object-cover opacity-60 blur-[14px] saturate-[1.8]" />
          </div>
        )}
        <div className="absolute -left-1/4 -top-1/4 hidden h-[70vh] w-[70vh] rounded-full bg-wine-500/50 blur-[120px] animate-float lg:block" />
        <div className="absolute -bottom-1/4 -right-1/4 hidden h-[60vh] w-[60vh] rounded-full bg-ember/20 blur-[140px] animate-float [animation-delay:-6s] lg:block" />
        <div className={clsx('absolute inset-0 bg-gradient-to-b', tint ? 'from-ink/10 via-ink/40 to-ink/85' : 'from-ink/30 via-ink/60 to-ink')} />
        <WeatherOverlay trackId={t.id} />
      </div>

      {land ? (
        <div className="relative flex h-full gap-6 pb-[calc(var(--safe-bottom)+6px)] pt-[calc(var(--content-top)+4px)]" style={{ paddingLeft: 'max(20px, env(safe-area-inset-left))', paddingRight: 'max(16px, env(safe-area-inset-right))' }}>
          <div className="flex w-[44%] min-w-0 max-w-[460px] flex-col justify-center">
            <div className="flex items-center gap-2">
              <button onClick={() => setFull(false)} className="btn-icon h-9 w-9" aria-label="Свернуть"><ChevronDown className="h-6 w-6" /></button>
              <div className="min-w-0 flex-1 truncate text-center text-xs text-fog">{context?.title ?? 'Сейчас играет'}</div>
              <button onClick={() => open({ type: 'track-menu', track: t })} className="btn-icon h-9 w-9" aria-label="Ещё"><MoreHorizontal className="h-5 w-5" /></button>
            </div>
            <div className="mt-2 flex items-center gap-4">
              <motion.div className="relative h-[30vh] w-[30vh] shrink-0" animate={{ scale: playing ? 1 : 0.92 }} transition={{ type: 'spring', stiffness: 200, damping: 20 }}>
                <div className="absolute -inset-3 rounded-[26px] bg-ember/30 blur-2xl" style={{ opacity: playing ? 0.8 : 0.3 }} />
                <Cover src={t.cover_url} seed={t.id} className="relative h-full w-full shadow-glow-lg" rounded="rounded-[20px]" />
              </motion.div>
              <div className="min-w-0 flex-1">
                <h2 className="line-clamp-2 font-display text-xl font-bold leading-tight">{t.title}</h2>
                <div className="truncate text-sm text-fog">{t.artist}</div>
                <div className="mt-2 flex items-center gap-1"><LikeButton track={t} /><DislikeButton track={t} />
                  <button onClick={() => setPanel(panel === 'queue' ? 'lyrics' : 'queue')} className={clsx('btn-icon h-9 w-9', panel === 'queue' && 'text-ember bg-ember/10')} aria-label="Очередь"><ListMusic className="h-5 w-5" /></button>
                  <button onClick={share} className="btn-icon h-9 w-9" aria-label="Поделиться"><Share2 className="h-5 w-5" /></button></div>
              </div>
            </div>
            {isSoundCloud(t) ? <><ScSlot /><div className="mt-2"><Waveform peaks={null} height={26} /></div><ScTapHint /></> : <div className="mt-2"><Waveform peaks={t.peaks} height={30} /></div>}
            {error && <p className="mt-1 text-center text-xs text-ember-300">{error}</p>}
            <div className="mt-1 origin-top scale-[.82]"><TransportControls /></div>
          </div>
          <div className="relative min-h-0 min-w-0 flex-1">{panel === 'queue' ? <Queue /> : <><Lyrics track={t} size="side" /><LyricWidgets trackId={t.id} cover={t.cover_url} compact /></>}</div>
        </div>
      ) : (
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
              <DislikeButton track={t} />
              <LikeButton track={t} />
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
          <div className={clsx('hidden min-h-0 flex-col lg:flex', lyricsFull ? 'flex-1' : (panel ?? 'lyrics') === 'lyrics' ? 'w-[46%] max-w-[760px]' : 'w-[400px] xl:w-[460px]')}>
            <div className="mb-4 flex gap-2">
              <button onClick={() => setPanel('lyrics')} className={clsx('chip', (panel ?? 'lyrics') === 'lyrics' && 'chip-active')}>Текст</button>
              <button onClick={() => setPanel('queue')} className={clsx('chip', panel === 'queue' && 'chip-active')}>Очередь</button>
            </div>
            <div className="glass relative min-h-0 flex-1 overflow-hidden rounded-[28px] p-6">
              {(panel ?? 'lyrics') === 'lyrics' ? <><Lyrics track={t} big={lyricsFull} /><LyricWidgets trackId={t.id} cover={t.cover_url} /></> : <Queue />}
            </div>
          </div>
        </div>
      </div>

      )}

      {/* phone: fullscreen lyrics */}
      <AnimatePresence>
        {lyricsFull && (
          <motion.div className="fixed inset-0 z-[70] overflow-hidden bg-ink/80 backdrop-blur-xl px-6 pt-[calc(var(--content-top)+20px)] pb-[calc(var(--safe-bottom)+20px)] lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {t.cover_url && <div className="pointer-events-none absolute left-1/2 top-1/2 -ml-[20vmax] -mt-[20vmax] h-[40vmax] w-[40vmax] opacity-70"><img src={t.cover_url} alt="" className="lyr-ambient h-full w-full rounded-full object-cover blur-[14px] saturate-[1.8]" /></div>}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-ink/40 via-ink/30 to-ink/70" />
            <div className="relative flex h-full flex-col">
              <div className="mb-3 flex items-center gap-3 pr-24"><Cover src={t.cover_url} seed={t.id} className="h-12 w-12 shrink-0" rounded="rounded-xl" /><div className="min-w-0"><div className="truncate font-bold">{t.title}</div><div className="truncate text-sm text-fog">{t.artist}</div></div></div>
              <div className="min-h-0 flex-1"><Lyrics track={t} big /></div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

/** A phone held sideways (landscape and not tall): lyrics get the right half of the screen. */
function useLandscapePhone() {
  const q = '(orientation: landscape) and (max-height: 560px)';
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q); const f = () => setOn(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return on;
}

/** The cover's main colour ("r,g,b") — the whole player is tinted with it. */
const tintCache = new Map<string, string | null>();
function useCoverTint(url?: string | null) {
  const [c, setC] = useState<string | null>(url ? tintCache.get(url) ?? null : null);
  useEffect(() => {
    if (!url) { setC(null); return; }
    if (tintCache.has(url)) { setC(tintCache.get(url)!); return; }
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const cv = document.createElement('canvas'); cv.width = cv.height = 24; const g = cv.getContext('2d')!; g.drawImage(im, 0, 0, 24, 24);
        const d = g.getImageData(0, 0, 24, 24).data; let r = 0, gg = 0, b = 0, wsum = 0;
        for (let i = 0; i < d.length; i += 4) {
          const R = d[i], G = d[i + 1], B = d[i + 2]; const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
          const sat = mx ? (mx - mn) / mx : 0; const wgt = 0.15 + sat * sat * (mx > 40 && mx < 250 ? 1 : 0.2);   // prefer vivid colours
          r += R * wgt; gg += G * wgt; b += B * wgt; wsum += wgt;
        }
        let [R, G, B] = [r / wsum, gg / wsum, b / wsum];
        const mx = Math.max(R, G, B) || 1; const k = Math.min(1.9, 200 / mx); [R, G, B] = [R * k, G * k, B * k];   // lift dark covers
        const v = `${Math.round(R)},${Math.round(G)},${Math.round(B)}`; tintCache.set(url, v); setC(v);
      } catch { tintCache.set(url, null); setC(null); }
    };
    im.onerror = () => { tintCache.set(url, null); setC(null); };
    im.src = url;
  }, [url]);
  return c;
}

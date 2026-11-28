'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { clsx } from 'clsx';
import { Play, Share2, X } from 'lucide-react';
import { useApi } from '@/lib/api';
import { usePlayer } from '@/store/player';
import { Cover, PageLoader } from '@/components/ui';
import { toast } from '@/store/ui';
import { haptic } from '@/lib/telegram';
import type { Mood, Track } from '@/lib/types';

interface Stats {
  days: number; totals: { plays: number; listened_ms: number; unique_tracks: number };
  top_tracks: (Track & { my_plays: number })[]; top_artists: { name: string; plays: number; listened_ms: number; cover_url: string | null }[];
  hours: { hour: number; plays: number }[]; moods: { mood: string; plays: number }[];
}

const PERIODS = [{ d: 7, label: 'Неделя' }, { d: 30, label: 'Месяц' }, { d: 365, label: 'Год' }];
const SLIDE_MS = 6500;
const plural = (n: number, one: string, few: string, many: string) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many; };

/** Listening personality from the hour you listen the most. */
function persona(hours: Stats['hours']) {
  if (!hours.length) return { title: 'Меломан', emoji: '🎧', text: 'Музыка с вами весь день' };
  const top = [...hours].sort((a, b) => b.plays - a.plays)[0].hour;
  if (top >= 0 && top < 5) return { title: 'Ночная сова', emoji: '🦉', text: `Больше всего слушаете в ${top}:00 — когда город спит` };
  if (top < 11) return { title: 'Ранняя пташка', emoji: '🌅', text: `Пик прослушиваний — в ${top}:00, музыка вместо будильника` };
  if (top < 17) return { title: 'Дневной вайб', emoji: '☀️', text: `Чаще всего включаете музыку в ${top}:00` };
  if (top < 22) return { title: 'Вечерний слушатель', emoji: '🌆', text: `Ваш час — ${top}:00, после дел и учёбы` };
  return { title: 'Полуночник', emoji: '🌙', text: `Пик — в ${top}:00, на грани завтра` };
}

function Counter({ to, duration = 1600 }: { to: number; duration?: number }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf = 0; const t0 = performance.now();
    const f = (now: number) => { const k = Math.min(1, (now - t0) / duration); setV(Math.round(to * (1 - Math.pow(1 - k, 3)))); if (k < 1) raf = requestAnimationFrame(f); };
    raf = requestAnimationFrame(f); return () => cancelAnimationFrame(raf);
  }, [to, duration]);
  return <>{v.toLocaleString('ru-RU')}</>;
}

export default function WrappedPage() {
  const router = useRouter();
  const [days, setDays] = useState(30);
  const { data } = useApi<Stats>(`/api/stats?days=${days}`);
  const { data: moods } = useApi<Mood[]>('/api/moods');
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const started = useRef(performance.now());
  const [progress, setProgress] = useState(0);

  const minutes = Math.round((data?.totals.listened_ms ?? 0) / 60000);
  const p = useMemo(() => persona(data?.hours ?? []), [data]);
  const topMood = moods?.find((m) => m.id === data?.moods[0]?.mood);
  const slides = data && data.totals.plays > 0 ? 5 : 1;

  useEffect(() => { setI(0); started.current = performance.now(); }, [days]);
  useEffect(() => {
    let raf = 0; let acc = 0; let last = performance.now();
    const f = (now: number) => {
      if (!paused) acc += now - last; last = now;
      const k = Math.min(1, acc / SLIDE_MS); setProgress(k);
      if (k >= 1) { if (i < slides - 1) setI(i + 1); return; }
      raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f); return () => cancelAnimationFrame(raf);
  }, [i, paused, slides]);

  if (!data) return <PageLoader />;
  const go = (d: number) => { haptic('select'); setI((x) => Math.max(0, Math.min(slides - 1, x + d))); };
  const playTop = () => { if (data.top_tracks.length) usePlayer.getState().playTracks(data.top_tracks, 0, { type: 'history', title: 'Мои итоги' }); };
  const period = PERIODS.find((x) => x.d === days)!.label.toLowerCase();

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/90 backdrop-blur-xl">
      <div className="relative h-full w-full max-w-[460px] overflow-hidden bg-[#0a0507] sm:h-[min(860px,94vh)] sm:rounded-[32px] sm:ring-1 sm:ring-white/10"
        onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)}>
        {/* animated backdrop */}
        <div aria-hidden className="absolute inset-0">
          <div className="wave-blob absolute left-[30%] top-[20%] h-[420px] w-[420px] bg-gradient-to-br from-ember via-wine-500 to-transparent opacity-40 blur-3xl" />
          <div className="wave-blob absolute left-[70%] top-[75%] h-[360px] w-[360px] bg-gradient-to-br from-ember-200 to-wine-500 opacity-25 blur-3xl" style={{ animationDelay: '-4s' }} />
        </div>
        {/* progress bars */}
        <div className="absolute inset-x-3 top-[calc(var(--content-top)+10px)] z-20 flex gap-1.5">
          {Array.from({ length: slides }).map((_, k) => (
            <div key={k} className="h-1 flex-1 overflow-hidden rounded-full bg-white/20"><div className="h-full bg-white" style={{ width: `${k < i ? 100 : k === i ? progress * 100 : 0}%` }} /></div>
          ))}
        </div>
        <div className="absolute inset-x-3 top-[calc(var(--content-top)+22px)] z-20 flex items-center justify-between">
          <div className="flex gap-1.5">{PERIODS.map((x) => <button key={x.d} onClick={(e) => { e.stopPropagation(); setDays(x.d); }} className={clsx('rounded-full px-3 py-1 text-xs font-bold', days === x.d ? 'bg-white text-ink' : 'bg-white/10 text-white')}>{x.label}</button>)}</div>
          <button onClick={() => router.back()} className="grid h-9 w-9 place-items-center rounded-full bg-white/10" aria-label="Закрыть"><X className="h-5 w-5" /></button>
        </div>
        {/* tap zones */}
        <button aria-label="Назад" className="absolute inset-y-0 left-0 z-10 w-1/3" onClick={() => go(-1)} />
        <button aria-label="Дальше" className="absolute inset-y-0 right-0 z-10 w-2/3" onClick={() => go(1)} />

        <AnimatePresence mode="wait">
          <motion.div key={`${days}-${i}`} initial={{ opacity: 0, y: 30, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -20 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-none absolute inset-0 flex flex-col justify-center px-8 pt-24 pb-16">
            {slides === 1 ? (
              <div className="text-center"><div className="text-6xl">🎧</div><h1 className="mt-5 font-display text-3xl font-bold">Пока тихо</h1><p className="mt-3 text-fog">За {period} нет прослушиваний. Включите «Мою волну» — и итоги появятся.</p></div>
            ) : i === 0 ? (
              <div>
                <p className="text-sm font-bold uppercase tracking-[0.25em] text-ember-200">Rubato · итоги</p>
                <h1 className="mt-4 font-display text-5xl font-bold leading-[0.95]">Ваш {period}<br /><span className="bg-gradient-to-r from-ember-200 to-ember bg-clip-text text-transparent">в музыке</span></h1>
                <p className="mt-6 text-lg text-fog-300">{data.totals.plays} прослушиваний, {data.totals.unique_tracks} разных треков. Посмотрим, что звучало чаще всего →</p>
              </div>
            ) : i === 1 ? (
              <div>
                <p className="text-lg text-fog-300">Вы слушали музыку</p>
                <div className="mt-2 font-display text-[88px] font-bold leading-none tracking-tight"><Counter to={minutes} /></div>
                <p className="mt-1 font-display text-3xl font-bold text-ember">минут</p>
                <p className="mt-8 text-lg text-fog-300">{minutes >= 120 ? (() => { const n = Math.max(1, Math.round(minutes / 110)); return `Это примерно ${n} ${plural(n, 'фильм', 'фильма', 'фильмов')} подряд 🍿`; })() : 'Хорошее начало — дальше больше 🎶'}</p>
              </div>
            ) : i === 2 && data.top_artists[0] ? (
              <div className="text-center">
                <p className="text-lg text-fog-300">Исполнитель №1</p>
                <motion.div initial={{ scale: 0.6, rotate: -8 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 140, damping: 14 }} className="mx-auto mt-6 w-56">
                  <Cover src={data.top_artists[0].cover_url} seed={data.top_artists[0].name} className="aspect-square w-full shadow-[0_30px_80px_rgba(255,77,109,.45)]" rounded="rounded-full" />
                </motion.div>
                <h2 className="mt-7 font-display text-4xl font-bold leading-tight">{data.top_artists[0].name}</h2>
                <p className="mt-2 text-fog-300">{data.top_artists[0].plays} прослушиваний · {Math.round(data.top_artists[0].listened_ms / 60000)} мин</p>
                {data.top_artists.length > 1 && <p className="mt-6 text-sm text-fog">Дальше: {data.top_artists.slice(1, 4).map((a) => a.name).join(', ')}</p>}
              </div>
            ) : i === 3 ? (
              <div>
                <p className="text-lg text-fog-300">Ваш топ треков</p>
                <div className="mt-6 space-y-3">
                  {data.top_tracks.slice(0, 5).map((t, k) => (
                    <motion.div key={t.id} initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + k * 0.12 }} className="flex items-center gap-3">
                      <span className="w-7 font-display text-2xl font-bold text-ember">{k + 1}</span>
                      <Cover src={t.cover_url} seed={t.id} className="h-14 w-14" rounded="rounded-xl" />
                      <div className="min-w-0 flex-1"><div className="truncate font-semibold">{t.title}</div><div className="truncate text-sm text-fog">{t.artist} · {t.my_plays}×</div></div>
                    </motion.div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-center">
                <div className="text-7xl">{p.emoji}</div>
                <p className="mt-5 text-lg text-fog-300">Ваш музыкальный характер</p>
                <h2 className="mt-2 font-display text-4xl font-bold">{p.title}</h2>
                <p className="mt-3 text-fog-300">{p.text}</p>
                {topMood && <p className="mt-6 inline-block rounded-full bg-white/10 px-4 py-2 text-sm font-semibold">Любимое настроение: {topMood.title}</p>}
              </div>
            )}
          </motion.div>
        </AnimatePresence>

        {slides > 1 && i === slides - 1 && (
          <div className="absolute inset-x-6 bottom-[calc(var(--safe-bottom)+24px)] z-20 flex gap-3">
            <button onClick={playTop} className="btn-ghost h-12 flex-1"><Play className="h-4 w-4 fill-current" />Мой топ</button>
            <button onClick={() => shareCard({ period, minutes, artist: data.top_artists[0]?.name, tracks: data.top_tracks.slice(0, 5), persona: p })} className="btn-primary h-12 flex-1"><Share2 className="h-4 w-4" />Поделиться</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Story-sized summary image (1080×1920) drawn on a canvas; shared via the system sheet or downloaded. */
async function shareCard(d: { period: string; minutes: number; artist?: string; tracks: Track[]; persona: { title: string; emoji: string } }) {
  const W = 1080, H = 1920; const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d')!;
  const bg = g.createRadialGradient(250, 250, 50, 540, 900, 1400); bg.addColorStop(0, '#7a0d22'); bg.addColorStop(0.45, '#2a0711'); bg.addColorStop(1, '#0a0507');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(900, 1650, 10, 900, 1650, 700); glow.addColorStop(0, 'rgba(255,77,109,.45)'); glow.addColorStop(1, 'rgba(255,77,109,0)'); g.fillStyle = glow; g.fillRect(0, 0, W, H);
  await document.fonts.ready;
  const disp = '"Unbounded Variable", system-ui, sans-serif', body = '"Manrope Variable", system-ui, sans-serif';
  g.fillStyle = '#ffb3c3'; g.font = `800 34px ${body}`; g.fillText('RUBATO · МОИ ИТОГИ', 90, 170);
  g.fillStyle = '#fff'; g.font = `800 96px ${disp}`; g.fillText(`Мой ${d.period}`, 90, 300); g.fillText('в музыке', 90, 410);
  g.font = `800 210px ${disp}`; g.fillText(d.minutes.toLocaleString('ru-RU'), 90, 690);
  g.fillStyle = '#ff4d6d'; g.font = `800 64px ${disp}`; g.fillText('минут', 90, 780);
  if (d.artist) { g.fillStyle = '#d9c3ca'; g.font = `600 40px ${body}`; g.fillText('Исполнитель №1', 90, 900); g.fillStyle = '#fff'; g.font = `800 64px ${disp}`; g.fillText(d.artist.slice(0, 22), 90, 980); }
  g.fillStyle = '#d9c3ca'; g.font = `600 40px ${body}`; g.fillText('Топ треков', 90, 1110);
  const covers = await Promise.all(d.tracks.map((t) => new Promise<HTMLImageElement | null>((res) => { if (!t.cover_url) return res(null); const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => res(null); im.src = t.cover_url; })));
  d.tracks.forEach((t, k) => {
    const y = 1160 + k * 120;
    g.fillStyle = '#ff4d6d'; g.font = `800 48px ${disp}`; g.fillText(String(k + 1), 90, y + 70);
    const im = covers[k]; if (im) { g.save(); g.beginPath(); g.roundRect(160, y, 96, 96, 18); g.clip(); g.drawImage(im, 160, y, 96, 96); g.restore(); }
    g.fillStyle = '#fff'; g.font = `700 40px ${body}`; g.fillText(t.title.slice(0, 26), 290, y + 46);
    g.fillStyle = '#bfa9b1'; g.font = `500 32px ${body}`; g.fillText(t.artist.slice(0, 30), 290, y + 88);
  });
  g.fillStyle = '#fff'; g.font = `800 48px ${disp}`; g.fillText(`${d.persona.emoji} ${d.persona.title}`, 90, 1820);
  g.fillStyle = '#ffb3c3'; g.font = `700 34px ${body}`; g.textAlign = 'right'; g.fillText('@RubatoSy_bot', W - 90, 1820);
  const blob: Blob | null = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (!blob) return;
  const file = new File([blob], 'rubato-itogi.png', { type: 'image/png' });
  try {
    if ((navigator as any).canShare?.({ files: [file] })) { await (navigator as any).share({ files: [file], title: 'Мои итоги в Rubato' }); return; }
  } catch { /* user cancelled */ return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'rubato-itogi.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Картинка сохранена — отправьте её в сторис или друзьям');
}

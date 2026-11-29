'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { create } from 'zustand';
import { clsx } from 'clsx';
import { cueFor, type CueKind } from '@/lib/lyricCues';

/** The line being sung right now (published by the lyrics stage). */
export const useLyricNow = create<{ trackId: string | null; text: string; idx: number; set: (trackId: string, text: string, idx: number) => void; clear: () => void }>((set) => ({
  trackId: null, text: '', idx: -1,
  set: (trackId, text, idx) => set({ trackId, text, idx }),
  clear: () => set({ trackId: null, text: '', idx: -1 }),
}));

const Card = ({ children, className, color }: { children: React.ReactNode; className?: string; color: string }) => (
  <div className={clsx('relative overflow-hidden rounded-[22px] bg-white/[0.09] p-3.5 shadow-[0_18px_50px_rgba(0,0,0,.35)] ring-1 ring-white/15 backdrop-blur-xl', className)}
    style={{ boxShadow: `0 18px 50px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.12), 0 0 40px ${color}22` }}>{children}</div>
);
const Label = ({ icon, text, color }: { icon: string; text: string; color?: string }) => (
  <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-white/60"><span style={{ color }}>{icon}</span>{text}</div>
);

/** Counts from a to b over `ms`. */
function useCount(a: number, b: number, ms = 1600) {
  const [v, setV] = useState(a);
  useEffect(() => { const t0 = performance.now(); let raf = 0; const step = () => { const k = Math.min(1, (performance.now() - t0) / ms); const e = 1 - Math.pow(1 - k, 3); setV(a + (b - a) * e); if (k < 1) raf = requestAnimationFrame(step); }; step(); return () => cancelAnimationFrame(raf); }, [a, b, ms]);
  return v;
}

function Widget({ kind, text, word, color, cover }: { kind: CueKind; text: string; word: string; color: string; cover?: string | null }) {
  const seed = useMemo(() => [...text].reduce((a, c) => a + c.charCodeAt(0), 0), [text]);
  switch (kind) {
    case 'sun': { const v = useCount(28, 100, 1800); return (
      <Card color={color} className="w-[250px]"><Label icon="☀️" text="Яркость" />
        <div className="flex items-center gap-3"><div className="font-display text-3xl font-bold tabular-nums">{Math.round(v)}%</div>
          <div className="relative h-7 flex-1 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-white" style={{ width: `${v}%`, boxShadow: `0 0 30px ${color}` }} />
            <motion.span animate={{ rotate: 360 }} transition={{ duration: 6, repeat: Infinity, ease: 'linear' }} className="absolute right-2 top-1/2 -translate-y-1/2 text-lg">☀️</motion.span></div></div></Card>); }
    case 'rain': case 'snow': { const snow = kind === 'snow'; return (
      <Card color={color} className="w-[250px]">
        <div className="pointer-events-none absolute inset-0">{Array.from({ length: snow ? 14 : 20 }, (_, i) => (
          <span key={i} className={snow ? 'wd-snow' : 'wd-rain'} style={{ left: `${(i * 37 + seed) % 100}%`, animationDelay: `${(i * 0.13) % 1.2}s`, animationDuration: `${snow ? 2.4 + (i % 5) * 0.3 : 0.55 + (i % 4) * 0.1}s` }} />))}</div>
        <div className="relative flex items-center justify-between"><div><div className="text-sm font-semibold">Москва</div><div className="font-display text-4xl font-bold">{snow ? '−4°' : '3°'}</div>
          <div className="text-xs text-white/70">{snow ? 'Снегопад' : 'Сильный дождь'}</div></div><motion.div animate={{ y: [0, -4, 0] }} transition={{ duration: 2.4, repeat: Infinity }} className="text-5xl">{snow ? '🌨️' : '🌧️'}</motion.div></div></Card>); }
    case 'money': { const v = useCount(8848, 3860, 2200); const pts = Array.from({ length: 16 }, (_, i) => 10 + i * 4 + ((seed * (i + 3)) % 9) * 2.2); const d = pts.map((y, i) => `${i ? 'L' : 'M'}${i * 13},${y}`).join(' '); return (
      <Card color={color} className="w-[260px]"><Label icon="📉" text="Баланс" />
        <div className="flex items-end justify-between gap-2"><div><div className="whitespace-nowrap font-display text-[26px] font-bold tabular-nums">{Math.round(v).toLocaleString("ru-RU")}&nbsp;₽</div>
          <div className="mt-0.5 inline-block rounded-md bg-[#ff3b5c]/25 px-1.5 text-xs font-bold text-[#ff6b84]">−{Math.round((1 - v / 8848) * 100)}%</div></div>
          <svg width="96" height="60" viewBox="0 0 200 80" className="overflow-visible"><motion.path d={d} fill="none" stroke="#ff3b5c" strokeWidth="5" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 2 }} /></svg></div></Card>); }
    case 'heart': { const v = useCount(81, 118, 2400); return (
      <Card color={color} className="w-[230px]"><Label icon="♥" text="Пульс" color="#ff4d6d" />
        <div className="flex items-center justify-between"><div className="font-display text-4xl font-bold tabular-nums">{Math.round(v)}<span className="ml-1 text-sm text-white/60">уд/мин</span></div>
          <motion.div animate={{ scale: [1, 1.28, 1, 1.18, 1] }} transition={{ duration: 0.9, repeat: Infinity }} className="text-4xl drop-shadow-[0_0_20px_#ff4d6d]">❤️</motion.div></div>
        <svg viewBox="0 0 220 30" className="mt-1 h-6 w-full"><motion.path d="M0 15 H60 L70 4 L80 26 L90 15 H130 L140 2 L150 28 L160 15 H220" fill="none" stroke="#ff4d6d" strokeWidth="2.5" initial={{ pathLength: 0 }} animate={{ pathLength: [0, 1] }} transition={{ duration: 1.4, repeat: Infinity }} /></svg></Card>); }
    case 'rings': { const v = useCount(40, 99, 2000); const R = [26, 19, 12]; const C = ['#ff2d55', '#a3ff5c', '#30d5ff']; return (
      <Card color={color} className="w-[240px]"><div className="flex items-center gap-3">
        <svg width="70" height="70" viewBox="0 0 70 70" className="-rotate-90">{R.map((r, i) => (<g key={i}><circle cx="35" cy="35" r={r} fill="none" stroke={C[i]} strokeOpacity=".22" strokeWidth="6" />
          <circle cx="35" cy="35" r={r} fill="none" stroke={C[i]} strokeWidth="6" strokeLinecap="round" strokeDasharray={2 * Math.PI * r} strokeDashoffset={2 * Math.PI * r * (1 - Math.min(1, (v - i * 8) / 100))} /></g>))}</svg>
        <div><Label icon="🏆" text={word ? word.toUpperCase() : 'Уровень'} color={color} /><div className="font-display text-4xl font-bold tabular-nums" style={{ color }}>{Math.round(v)}</div></div></div></Card>); }
    case 'fly': { const v = useCount(0.4, 10.7 + (seed % 40) / 10, 2600); return (
      <Card color={color} className="w-[250px]"><Label icon="🕊️" text={word ? word : 'Полёт'} color={color} />
        <div className="flex items-center gap-3"><svg width="110" height="46" viewBox="0 0 110 46"><path d="M4 40 C 30 40, 30 8, 60 14 S 100 30, 106 6" fill="none" stroke="rgba(255,255,255,.2)" strokeWidth="3" strokeDasharray="4 5" />
          <motion.path d="M4 40 C 30 40, 30 8, 60 14 S 100 30, 106 6" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 2.6 }} /></svg>
          <div className="font-display text-2xl font-bold tabular-nums">{v.toFixed(1)} <span className="text-sm text-white/60">км</span></div></div></Card>); }
    case 'clock': { const [now, setNow] = useState(() => new Date()); useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
      const h = now.getHours() % 12, m = now.getMinutes(), s = now.getSeconds(); return (
      <Card color={color} className="w-[220px]"><div className="flex items-center gap-3">
        <div className="relative h-16 w-16 rounded-full bg-white/90 shadow-inner">{[h * 30 + m / 2, m * 6, s * 6].map((a, i) => <span key={i} className="absolute bottom-1/2 left-1/2 origin-bottom rounded-full" style={{ height: [16, 24, 26][i], width: [3.5, 2.5, 1.2][i], marginLeft: -[3.5, 2.5, 1.2][i] / 2, background: i === 2 ? '#ff4d6d' : '#111', transform: `rotate(${a}deg)`, transition: i === 2 ? 'transform .3s cubic-bezier(.4,2.3,.6,1)' : undefined }} />)}</div>
        <div><Label icon="🌙" text="Сейчас" color={color} /><div className="font-display text-3xl font-bold tabular-nums">{String(now.getHours()).padStart(2, '0')}:{String(m).padStart(2, '0')}</div></div></div></Card>); }
    case 'speed': { const v = useCount(0, 220 + (seed % 60), 1800); const a = -120 + (v / 300) * 240; return (
      <Card color={color} className="w-[230px]"><div className="flex items-center gap-3">
        <svg width="80" height="56" viewBox="0 0 80 56"><path d="M8 50 A 34 34 0 1 1 72 50" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="6" strokeLinecap="round" />
          <path d="M8 50 A 34 34 0 1 1 72 50" fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" strokeDasharray="160" strokeDashoffset={160 * (1 - v / 300)} />
          <line x1="40" y1="46" x2="40" y2="18" stroke="#fff" strokeWidth="3" strokeLinecap="round" transform={`rotate(${a} 40 46)`} /><circle cx="40" cy="46" r="4" fill="#fff" /></svg>
        <div><Label icon="🏎️" text="Скорость" color={color} /><div className="font-display text-3xl font-bold tabular-nums">{Math.round(v)}<span className="ml-1 text-xs text-white/60">км/ч</span></div></div></div></Card>); }
    case 'fire': { const v = useCount(20, 100, 1800); return (
      <Card color={color} className="w-[220px]"><Label icon="🔥" text="Температура" color={color} />
        <div className="flex items-center gap-3"><motion.div animate={{ scale: [1, 1.15, 0.95, 1.1, 1], rotate: [-4, 4, -2, 3, -4] }} transition={{ duration: 1.2, repeat: Infinity }} className="text-4xl drop-shadow-[0_0_24px_#ff7a1a]">🔥</motion.div>
          <div className="flex-1"><div className="font-display text-2xl font-bold tabular-nums">{Math.round(v * 3.2)}°</div><div className="mt-1 h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-gradient-to-r from-amber-300 to-[#ff3b1a]" style={{ width: `${v}%` }} /></div></div></div></Card>); }
    case 'message': return (
      <Card color={color} className="w-[270px]"><div className="flex items-start gap-2.5"><div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#4cd964] text-lg">💬</div>
        <div className="min-w-0"><div className="flex items-center justify-between text-xs"><b>Новое сообщение</b><span className="text-white/50">сейчас</span></div>
          <div className="mt-0.5 line-clamp-2 text-sm text-white/85">{text}</div></div></div></Card>);
    case 'photo': return (
      <Card color={color} className="w-[230px]"><Label icon="🖼️" text="Фото" color={color} />
        <div className="flex gap-1.5">{[0, 1, 2].map((i) => (
          <motion.div key={i} initial={{ y: 20, opacity: 0, rotate: (i - 1) * 8 }} animate={{ y: 0, opacity: 1, rotate: (i - 1) * 4 }} transition={{ delay: i * 0.15, type: 'spring' }}
            className="h-16 flex-1 overflow-hidden rounded-xl bg-white/10 ring-1 ring-white/20">{cover && <img src={cover} alt="" className="h-full w-full object-cover" style={{ filter: ['none', 'grayscale(1) contrast(1.2)', 'sepia(.6) saturate(1.4)'][i] }} />}</motion.div>))}</div></Card>);
    case 'search': { const [n, setN] = useState(0); useEffect(() => { setN(0); const t = setInterval(() => setN((x) => (x >= text.length ? x : x + 1)), 45); return () => clearInterval(t); }, [text]); return (
      <Card color={color} className="w-[280px]"><div className="flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2.5 text-sm"><span>🔎</span><span className="truncate">{text.slice(0, n)}</span><span className="h-4 w-px animate-pulse bg-white" /></div>
        <div className="mt-2 space-y-1 opacity-60">{[70, 52].map((wd, i) => <div key={i} className="h-2 rounded-full bg-white/25" style={{ width: `${wd}%` }} />)}</div></Card>); }
  }
}

/** Live widgets under the lyrics: show what the line is about, one at a time, for a few seconds. */
export function LyricWidgets({ trackId, cover, compact }: { trackId: string; cover?: string | null; compact?: boolean }) {
  const { text, trackId: tid } = useLyricNow();
  const [shown, setShown] = useState<{ key: number; kind: CueKind; text: string; word: string; color: string } | null>(null);
  const last = useRef<{ kind: CueKind | null; at: number }>({ kind: null, at: 0 });
  useEffect(() => { setShown(null); last.current = { kind: null, at: 0 }; }, [trackId]);
  useEffect(() => {
    if (tid !== trackId || !text) return;
    const c = cueFor(text); if (!c) return;
    const now = Date.now();
    if (c.cue.kind === last.current.kind && now - last.current.at < 9000) return;   // the chorus repeats: don't flash the same widget
    last.current = { kind: c.cue.kind, at: now };
    setShown({ key: now, kind: c.cue.kind, text, word: c.word, color: c.cue.color });
  }, [text, tid, trackId]);
  useEffect(() => { if (!shown) return; const t = setTimeout(() => setShown(null), 8000); return () => clearTimeout(t); }, [shown]);
  return (
    <div className={clsx('pointer-events-none absolute bottom-3 right-3 z-20 origin-bottom-right', compact && 'scale-[.78]')}>
      <AnimatePresence mode="popLayout">
        {shown && (
          <motion.div key={shown.key} initial={{ opacity: 0, y: 30, scale: 0.85, filter: 'blur(10px)' }} animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -16, scale: 0.92, filter: 'blur(8px)' }} transition={{ type: 'spring', stiffness: 260, damping: 22 }}>
            <Widget kind={shown.kind} text={shown.text} word={shown.word} color={shown.color} cover={cover} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Rain / snow falling over the whole player while such a widget is on. */
export function WeatherOverlay({ trackId }: { trackId: string }) {
  const { text, trackId: tid } = useLyricNow();
  const [kind, setKind] = useState<'rain' | 'snow' | null>(null);
  useEffect(() => {
    if (tid !== trackId) return;
    const c = cueFor(text);
    if (c && (c.cue.kind === 'rain' || c.cue.kind === 'snow')) { setKind(c.cue.kind); const t = setTimeout(() => setKind(null), 9000); return () => clearTimeout(t); }
  }, [text, tid, trackId]);
  return (
    <AnimatePresence>{kind && (
      <motion.div key={kind} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 1 }} className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
        {Array.from({ length: kind === 'snow' ? 50 : 90 }, (_, i) => (
          <span key={i} className={kind === 'snow' ? 'fx-snow' : 'fx-rain'} style={{ left: `${(i * 53) % 100}%`, animationDelay: `${(i * 0.071) % 2}s`, animationDuration: `${kind === 'snow' ? 5 + (i % 7) * 0.6 : 0.7 + (i % 5) * 0.12}s`, opacity: 0.25 + (i % 4) * 0.15 }} />
        ))}
      </motion.div>
    )}</AnimatePresence>
  );
}

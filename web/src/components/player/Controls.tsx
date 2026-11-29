'use client';
import { useRef, useState } from 'react';
import { clsx } from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, Minus, Pause, Play, Plus, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react';
import { usePlayer } from '@/store/player';
import { useShallow } from 'zustand/react/shallow';
import { haptic } from '@/lib/telegram';
import { isIOS } from '@/lib/engine';
import { toast } from '@/store/ui';

export function PlayButton({ size = 'lg' }: { size?: 'sm' | 'md' | 'lg' }) {
  const playing = usePlayer((s) => s.playing);
  const buffering = usePlayer((s) => s.buffering);
  const toggle = usePlayer((s) => s.toggle);
  const dim = size === 'lg' ? 'h-[72px] w-[72px]' : size === 'md' ? 'h-12 w-12' : 'h-10 w-10';
  const ic = size === 'lg' ? 'h-8 w-8' : 'h-5 w-5';
  return (
    <button onClick={() => { haptic('medium'); toggle(); }} aria-label={playing ? 'Пауза' : 'Играть'}
      className={clsx('grid shrink-0 place-items-center rounded-full bg-white text-ink transition active:scale-95 hover:scale-105', size === 'lg' && 'shadow-[0_0_50px_-6px_rgba(255,77,109,.8)]', dim)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={buffering && playing ? 'b' : playing ? 'pa' : 'pl'} className="grid place-items-center"
          initial={{ scale: 0.3, rotate: -90, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} exit={{ scale: 0.3, rotate: 90, opacity: 0 }} transition={{ type: 'spring', stiffness: 520, damping: 26 }}>
          {buffering && playing ? <Loader2 className={clsx(ic, 'animate-spin')} /> : playing ? <Pause className={clsx(ic, 'fill-ink')} /> : <Play className={clsx(ic, 'ml-1 fill-ink')} />}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

export function TransportControls({ compact }: { compact?: boolean }) {
  const s = usePlayer(useShallow((x) => ({ shuffle: x.shuffle, repeat: x.repeat, toggleShuffle: x.toggleShuffle, prev: x.prev, next: x.next, cycleRepeat: x.cycleRepeat })));
  const ic = compact ? 'h-5 w-5' : 'h-7 w-7';
  return (
    <div className={clsx('flex items-center justify-between', compact ? 'gap-2' : 'w-full max-w-sm mx-auto')}>
      <button onClick={() => { s.toggleShuffle(); haptic('select'); toast(s.shuffle ? 'Перемешивание выключено' : 'Умное перемешивание включено', 'info'); }}
        className={clsx('btn-icon', s.shuffle && 'text-ember')} aria-label="Перемешать" aria-pressed={s.shuffle}>
        <Shuffle className="h-5 w-5" />{s.shuffle && <Dot />}
      </button>
      <button onClick={() => { s.prev(); haptic(); }} className="btn-icon text-snow" aria-label="Предыдущий"><SkipBack className={clsx(ic, 'fill-current')} /></button>
      <PlayButton size={compact ? 'md' : 'lg'} />
      <button onClick={() => { s.next(); haptic(); }} className="btn-icon text-snow" aria-label="Следующий"><SkipForward className={clsx(ic, 'fill-current')} /></button>
      <button onClick={() => { s.cycleRepeat(); haptic('select'); }} className={clsx('btn-icon relative', s.repeat !== 'off' && 'text-ember')}
        aria-label={s.repeat === 'one' ? 'Повтор трека' : s.repeat === 'all' ? 'Повтор очереди' : 'Повтор выключен'} title={s.repeat === 'one' ? 'Повтор одной песни' : s.repeat === 'all' ? 'Повтор плей-листа' : 'Повтор выключен'}>
        {s.repeat === 'one' ? <Repeat1 className="h-5 w-5" /> : <Repeat className="h-5 w-5" />}{s.repeat !== 'off' && <Dot />}
      </button>
    </div>
  );
}
const Dot = () => <span className="absolute bottom-1.5 h-1 w-1 rounded-full bg-ember" />;

/**
 * Volume: perceptual curve (the engine squares it), drag with a live % bubble, mouse wheel (±2 %, Shift ±1 %),
 * arrow keys (±1 %, PageUp/Down ±10 %), and −/+ buttons that repeat while held. `compact` drops the buttons.
 */
export function VolumeControl({ className, compact }: { className?: string; compact?: boolean }) {
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const setVolume = usePlayer((s) => s.setVolume);
  const toggleMute = usePlayer((s) => s.toggleMute);
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(false);
  const [hover, setHover] = useState(false);
  const repeat = useRef<ReturnType<typeof setInterval> | null>(null);
  if (isIOS()) return <p className={clsx('text-xs text-fog-500', className)}>Громкость — кнопками iPhone</p>;
  const v = muted ? 0 : volume;
  const pct = Math.round(v * 100);
  const set = (x: number) => setVolume(Math.round(Math.max(0, Math.min(1, x)) * 100) / 100);
  const nudge = (d: number) => set((usePlayer.getState().muted ? 0 : usePlayer.getState().volume) + d);
  const fromPointer = (clientX: number) => { const r = track.current!.getBoundingClientRect(); set((clientX - r.left) / r.width); };
  const Icon = v === 0 ? VolumeX : v < 0.5 ? Volume1 : Volume2;
  const hold = (d: number) => { nudge(d); haptic('select'); const t0 = Date.now(); repeat.current = setInterval(() => nudge(Date.now() - t0 > 900 ? d * 2 : d), 90); };
  const release = () => { if (repeat.current) clearInterval(repeat.current); repeat.current = null; };
  const showBubble = drag || hover;
  return (
    <div className={clsx('flex items-center gap-1.5', className)}>
      <button onClick={toggleMute} className="btn-icon h-9 w-9 shrink-0" aria-label={muted ? 'Включить звук' : 'Выключить звук'}><Icon className="h-5 w-5" /></button>
      {!compact && <button onPointerDown={() => hold(-0.01)} onPointerUp={release} onPointerLeave={release} className="btn-icon h-8 w-8 shrink-0 text-fog" aria-label="Тише на 1%"><Minus className="h-4 w-4" /></button>}
      <div ref={track} role="slider" tabIndex={0} aria-label="Громкость" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${pct}%`}
        className="group relative flex h-9 min-w-[80px] flex-1 cursor-pointer touch-none items-center outline-none"
        onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); setDrag(true); fromPointer(e.clientX); }}
        onPointerMove={(e) => drag && fromPointer(e.clientX)}
        onPointerUp={() => setDrag(false)} onPointerCancel={() => setDrag(false)}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
        onWheel={(e) => { e.preventDefault(); nudge((e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.01 : 0.02)); }}
        onKeyDown={(e) => {
          const k: Record<string, number> = { ArrowRight: 0.01, ArrowUp: 0.01, ArrowLeft: -0.01, ArrowDown: -0.01, PageUp: 0.1, PageDown: -0.1 };
          if (k[e.key] != null) { e.preventDefault(); nudge(k[e.key]); } else if (e.key === 'Home') set(0); else if (e.key === 'End') set(1);
        }}>
        <div className={clsx('relative w-full overflow-hidden rounded-full bg-white/[0.12] transition-[height] duration-150', drag || hover ? 'h-2' : 'h-1.5')}>
          <div className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-ember-300 via-ember to-wine-500" style={{ width: `${pct}%` }} />
          {[25, 50, 75].map((m) => <span key={m} className="absolute top-0 h-full w-px bg-black/30" style={{ left: `${m}%` }} />)}
        </div>
        <span className={clsx('pointer-events-none absolute h-4 w-4 -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_4px_rgba(255,77,109,.25),0_2px_8px_rgba(0,0,0,.5)] transition-transform duration-150', drag ? 'scale-110' : hover ? 'scale-100' : 'scale-0 group-focus-visible:scale-100')} style={{ left: `${pct}%` }} />
        <span className={clsx('pointer-events-none absolute -top-8 -translate-x-1/2 rounded-lg bg-ink-900/95 px-2 py-1 text-xs font-bold tabular-nums text-snow shadow-card ring-1 ring-white/10 transition-all duration-150', showBubble ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1')} style={{ left: `${pct}%` }}>{pct}%</span>
      </div>
      {!compact && <button onPointerDown={() => hold(0.01)} onPointerUp={release} onPointerLeave={release} className="btn-icon h-8 w-8 shrink-0 text-fog" aria-label="Громче на 1%"><Plus className="h-4 w-4" /></button>}
      <span className="w-10 shrink-0 text-right text-xs font-semibold tabular-nums text-fog">{pct}%</span>
    </div>
  );
}

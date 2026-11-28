'use client';
import { clsx } from 'clsx';
import { Loader2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react';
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
      {buffering && playing ? <Loader2 className={clsx(ic, 'animate-spin')} /> : playing ? <Pause className={clsx(ic, 'fill-ink')} /> : <Play className={clsx(ic, 'ml-1 fill-ink')} />}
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

export function VolumeControl({ className }: { className?: string }) {
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const setVolume = usePlayer((s) => s.setVolume);
  const toggleMute = usePlayer((s) => s.toggleMute);
  if (isIOS()) return <p className={clsx('text-xs text-fog-500', className)}>Громкость — кнопками устройства</p>;
  const v = muted ? 0 : volume;
  const Icon = v === 0 ? VolumeX : v < 0.5 ? Volume1 : Volume2;
  return (
    <div className={clsx('flex items-center gap-2', className)}>
      <button onClick={toggleMute} className="btn-icon h-9 w-9" aria-label="Без звука"><Icon className="h-5 w-5" /></button>
      <input type="range" className="slider w-full" min={0} max={1} step={0.01} value={v} aria-label="Громкость"
        style={{ ['--p' as any]: `${v * 100}%` }} onChange={(e) => setVolume(Number(e.target.value))} />
    </div>
  );
}

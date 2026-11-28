'use client';
import { useRef, useState } from 'react';
import { usePlayer } from '@/store/player';
import { fmtTime } from '@/lib/format';
import { haptic } from '@/lib/telegram';

/** Seekable waveform built from server-computed peaks (falls back to a thin bar). */
export function Waveform({ peaks, height = 56, bars = 72, showTime = true }: { peaks: number[] | null; height?: number; bars?: number; showTime?: boolean }) {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const seek = usePlayer((s) => s.seek);
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const p = drag ?? (duration ? position / duration : 0);
  const data = resample(peaks, bars);
  const at = (clientX: number) => { const r = ref.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, (clientX - r.left) / r.width)); };
  return (
    <div className="w-full select-none">
      <div ref={ref} role="slider" aria-label="Перемотка" aria-valuemin={0} aria-valuemax={Math.round(duration / 1000)} aria-valuenow={Math.round(position / 1000)} tabIndex={0}
        className="relative flex w-full cursor-pointer touch-none items-center gap-[2px]" style={{ height }}
        onKeyDown={(e) => { if (e.key === 'ArrowRight') seek(Math.min(duration, position + 5000)); if (e.key === 'ArrowLeft') seek(Math.max(0, position - 5000)); }}
        onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); setDrag(at(e.clientX)); }}
        onPointerMove={(e) => drag !== null && setDrag(at(e.clientX))}
        onPointerUp={(e) => { if (drag !== null) { seek(at(e.clientX) * duration); haptic('select'); } setDrag(null); }}
        onPointerCancel={() => setDrag(null)}>
        {data.map((v, i) => {
          const played = i / data.length < p;
          return <span key={i} className="flex-1 rounded-full transition-colors duration-150"
            style={{ height: `${Math.max(8, v * 100)}%`, background: played ? 'linear-gradient(to top, #e63956, #ff8fa3)' : 'rgba(255,255,255,.16)', boxShadow: played ? '0 0 10px rgba(255,77,109,.35)' : undefined }} />;
        })}
      </div>
      {showTime && <div className="mt-2 flex justify-between text-xs font-semibold tabular-nums text-fog"><span>{fmtTime(p * duration)}</span><span>-{fmtTime(Math.max(0, duration - p * duration))}</span></div>}
    </div>
  );
}

function resample(peaks: number[] | null, n: number) {
  if (!peaks?.length) return Array.from({ length: n }, (_, i) => 0.35 + 0.25 * Math.abs(Math.sin(i * 0.7)) );
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = Math.floor((i / n) * peaks.length), e = Math.max(s + 1, Math.floor(((i + 1) / n) * peaks.length));
    let m = 0; for (let j = s; j < e; j++) m = Math.max(m, peaks[j] ?? 0);
    out.push(m);
  }
  return out;
}

export function ThinProgress() {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  return <div className="h-[2px] w-full bg-white/10"><div className="h-full bg-ember shadow-glow" style={{ width: `${duration ? (position / duration) * 100 : 0}%` }} /></div>;
}

export function SeekSlider() {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const seek = usePlayer((s) => s.seek);
  const [drag, setDrag] = useState<number | null>(null);
  const v = drag ?? position;
  return (
    <div className="flex w-full items-center gap-3 text-[11px] font-semibold tabular-nums text-fog">
      <span className="w-10 text-right">{fmtTime(v)}</span>
      <input type="range" className="slider flex-1" min={0} max={duration || 1} step={500} value={Math.min(v, duration || 1)}
        style={{ ['--p' as any]: `${duration ? (v / duration) * 100 : 0}%` }} aria-label="Перемотка"
        onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={() => { if (drag !== null) seek(drag); setDrag(null); }}
        onKeyUp={() => { if (drag !== null) seek(drag); setDrag(null); }} />
      <span className="w-10">{fmtTime(duration)}</span>
    </div>
  );
}

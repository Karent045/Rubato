'use client';
import { useEffect, useRef } from 'react';
import { engine } from '@/lib/engine';
import { usePlayer } from '@/store/player';

/**
 * Real-time spectrum from the Web Audio analyser. Where the analyser is unavailable (iOS Safari),
 * the bars are driven by the track's real waveform peaks around the playhead.
 */
export function Visualizer({ className, bars = 48 }: { className?: string; bars?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current!; const ctx = c.getContext('2d')!;
    let raf = 0; const freq = new Uint8Array(128); const smooth = new Float32Array(bars);
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth, h = c.clientHeight;
      if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const s = usePlayer.getState(); const t = s.queue[s.index];
      const a = engine.analyser;
      if (a && s.playing) a.getByteFrequencyData(freq);
      for (let i = 0; i < bars; i++) {
        let v: number;
        if (a && s.playing) {
          const idx = Math.floor(Math.pow(i / bars, 1.6) * 100) + 1;
          v = freq[idx] / 255;
        } else if (t?.peaks?.length && s.playing) {
          const pos = s.duration ? s.position / s.duration : 0;
          const k = Math.floor((pos * t.peaks.length + (i - bars / 2) * 0.4 + t.peaks.length) % t.peaks.length);
          v = t.peaks[k] * (0.55 + 0.45 * Math.abs(Math.sin(performance.now() / 260 + i * 0.6)));
        } else v = 0.04;
        smooth[i] += (v - smooth[i]) * 0.25;
        const bw = w / bars; const bh = Math.max(2, smooth[i] * h);
        const g = ctx.createLinearGradient(0, h, 0, h - bh);
        g.addColorStop(0, 'rgba(230,57,86,0.95)'); g.addColorStop(1, 'rgba(255,179,193,0.85)');
        ctx.fillStyle = g;
        ctx.beginPath();
        (ctx as any).roundRect ? (ctx as any).roundRect(i * bw + 1, h - bh, bw - 2, bh, 2) : ctx.rect(i * bw + 1, h - bh, bw - 2, bh);
        ctx.fill();
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [bars]);
  return <canvas ref={canvas} className={className} aria-hidden />;
}

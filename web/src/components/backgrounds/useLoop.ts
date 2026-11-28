'use client';
import { useEffect, useRef } from 'react';
import { engine } from '@/lib/engine';
import { usePlayer } from '@/store/player';

export interface BgProps { preview?: boolean; paused?: boolean }

/**
 * Canvas animation loop: handles DPR, resizing, pausing in background tabs and frame-rate caps.
 * draw(ctx, w, h, t, level) — t in seconds, level = current music energy 0..1.
 */
export function useCanvasLoop(draw: (c: CanvasRenderingContext2D, w: number, h: number, t: number, level: number) => void, opts: { fps?: number; paused?: boolean } = {}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw); drawRef.current = draw;
  useEffect(() => {
    const c = ref.current!; const ctx = c.getContext('2d')!;
    let raf = 0; let last = 0; const start = performance.now();
    const touch = window.matchMedia('(pointer: coarse)').matches; // phones: cap at 30 fps to keep CPU free for audio
    const minDt = 1000 / Math.min(opts.fps ?? 45, touch ? 30 : 60);
    const resize = () => { const dpr = Math.min(1.5, window.devicePixelRatio || 1); c.width = Math.max(1, c.clientWidth * dpr); c.height = Math.max(1, c.clientHeight * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    const ro = new ResizeObserver(resize); ro.observe(c); resize();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < minDt || document.hidden) return;
      last = now;
      drawRef.current(ctx, c.clientWidth, c.clientHeight, opts.paused ? 0 : (now - start) / 1000, musicLevel());
    };
    if (opts.paused) { drawRef.current(ctx, c.clientWidth, c.clientHeight, 0, 0); } else raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [opts.fps, opts.paused]);
  return ref;
}

const freq = new Uint8Array(128);
let smooth = 0;
/** Music energy: real spectrum where Web Audio is available, waveform peaks elsewhere (iOS). */
export function musicLevel(): number {
  const s = usePlayer.getState();
  if (!s.playing) { smooth *= 0.94; return smooth; }
  let v = 0;
  if (engine.analyser) {
    engine.analyser.getByteFrequencyData(freq);
    let sum = 0; for (let i = 1; i < 12; i++) sum += freq[i];
    v = sum / (11 * 255);
  } else {
    const t = s.queue[s.index];
    if (t?.peaks?.length && s.duration) v = t.peaks[Math.min(t.peaks.length - 1, Math.floor((s.position / s.duration) * t.peaks.length))] * 0.8;
    else v = 0.35;
  }
  smooth += (v - smooth) * 0.18;
  return smooth;
}

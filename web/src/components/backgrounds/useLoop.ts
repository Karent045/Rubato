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
  // animation time survives pause/resume (no jump back to the start) and effect re-runs
  const clock = useRef(0);
  const drawn = useRef(false);
  useEffect(() => {
    const c = ref.current!; const ctx = c.getContext('2d')!;
    let raf = 0; let last = 0; let prev = 0;
    const touch = window.matchMedia('(pointer: coarse)').matches; // phones: cap at 30 fps to keep CPU free for audio
    const minDt = 1000 / Math.min(opts.fps ?? 45, touch ? 30 : 60);
    // A still frame: some backgrounds build up over time (particles, trails), so a paused one is
    // "warmed up" by simulating ~2.5 s instead of showing an empty first frame.
    const still = () => {
      const w = c.clientWidth, h = c.clientHeight; if (!w || !h) return;
      const t0 = clock.current;
      if (!drawn.current || t0 < 2.5) { for (let i = 0; i <= 75; i++) drawRef.current(ctx, w, h, Math.max(t0, 2.5) - (75 - i) / 30, 0); clock.current = Math.max(t0, 2.5); }
      else drawRef.current(ctx, w, h, t0, 0);
      drawn.current = true;
    };
    const resize = () => {
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const W = Math.max(1, Math.round(c.clientWidth * dpr)), H = Math.max(1, Math.round(c.clientHeight * dpr));
      if (c.width === W && c.height === H) return;
      c.width = W; c.height = H; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (opts.paused) still();          // resizing clears a canvas: repaint the still frame
    };
    const ro = new ResizeObserver(resize); ro.observe(c); resize();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (document.hidden) { prev = 0; return; }
      if (now - last < minDt) return;
      const dt = prev ? Math.min(0.1, (now - prev) / 1000) : 1 / 30;   // after a hidden tab: continue, don't jump
      prev = now; last = now;
      clock.current += dt;
      drawRef.current(ctx, c.clientWidth, c.clientHeight, clock.current, musicLevel());
      drawn.current = true;
    };
    if (opts.paused) still(); else raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [opts.fps, opts.paused]);
  return ref;
}

const freq = new Uint8Array(128);
let smooth = 0;
/** Music energy: real spectrum where Web Audio is available, waveform peaks elsewhere (iOS). */
let memoAt = 0, memoV = 0;
export function musicLevel(): number {
  // many canvases call this every frame: compute once per ~frame
  const now = performance.now();
  if (now - memoAt < 12) return memoV;
  memoAt = now; memoV = computeLevel(); return memoV;
}
function computeLevel(): number {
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

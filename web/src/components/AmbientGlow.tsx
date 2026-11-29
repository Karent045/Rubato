'use client';
import { useEffect, useRef } from 'react';
import { usePlayer } from '@/store/player';
import { useTheme } from '@/store/theme';
import { engine } from '@/lib/engine';
import { useCoverTint } from '@/lib/tint';

/**
 * The whole app breathes with the music: a soft glow in the colour of the current cover sits behind
 * the content and pulses on the bass (Web Audio analyser; on iPhone — the track's waveform peaks).
 * Elements marked data-beat (the mini player cover) get a tiny kick on each beat.
 * Only transform/opacity on a few elements per frame.
 */
export function AmbientGlow() {
  const t = usePlayer((s) => (s.context?.type === 'game' ? undefined : s.queue[s.index]));
  const playing = usePlayer((s) => s.playing);
  const full = usePlayer((s) => s.full);
  const motionOn = useTheme((s) => s.motion);
  const tint = useCoverTint(t?.cover_url) ?? '255,77,109';
  const glow = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = glow.current;
    if (!el) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!playing || full || !motionOn || reduce) { el.style.transform = ''; el.style.opacity = t ? '.55' : '0'; resetBeat(); return; }
    const freq = new Uint8Array(128);
    let raf = 0, level = 0, avg = 0.2, beats: HTMLElement[] = [], lastScan = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      let v: number;
      const a = engine.analyser;
      if (a) { a.getByteFrequencyData(freq); v = (freq[1] + freq[2] + freq[3] + freq[4]) / (4 * 255); }
      else {
        const s = usePlayer.getState(); const tr = s.queue[s.index];
        const pk = tr?.peaks; const pos = s.duration ? s.position / s.duration : 0;
        v = pk?.length ? pk[Math.floor(pos * pk.length) % pk.length] * (0.7 + 0.3 * Math.sin(now / 230)) : 0.45 + 0.15 * Math.sin(now / 700);
      }
      avg += (v - avg) * 0.02;
      const kick = Math.max(0, v - avg * 1.05);           // above the running average = a beat
      level += ((v * 0.6 + kick * 2.2) - level) * (kick > level ? 0.5 : 0.08);
      el.style.opacity = String(0.45 + Math.min(0.55, level * 0.7));
      el.style.transform = `scale(${1 + Math.min(0.12, level * 0.12)})`;
      if (now - lastScan > 1000) { beats = Array.from(document.querySelectorAll<HTMLElement>('[data-beat]')); lastScan = now; }
      const k = 1 + Math.min(0.08, kick * 0.35);
      for (const b of beats) b.style.transform = `scale(${k.toFixed(3)})`;
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); resetBeat(); };
  }, [playing, full, motionOn, t]);

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-[5] overflow-hidden">
      <div ref={glow} className="absolute inset-[-10%] transition-[background] duration-1000 will-change-transform"
        style={{ opacity: t ? 0.55 : 0, background: `radial-gradient(55% 45% at 85% 0%, rgba(${tint},.22), transparent 70%), radial-gradient(50% 40% at 0% 100%, rgba(${tint},.16), transparent 70%)` }} />
    </div>
  );
}
function resetBeat() { document.querySelectorAll<HTMLElement>('[data-beat]').forEach((b) => { b.style.transform = ''; }); }

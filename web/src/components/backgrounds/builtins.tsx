'use client';
import { useEffect, useState } from 'react';
import { usePlayer } from '@/store/player';
import { useCanvasLoop, type BgProps } from './useLoop';

const EMBER = '255,77,109';

/** 1. Тлеющие угли — slow floating glows (the default look). */
export function EmberBg({ paused }: BgProps) {
  const st = { animationPlayState: paused ? 'paused' : 'running' } as const;
  return (
    <div className="absolute inset-0 overflow-hidden bg-[#0a0507]">
      <div className="absolute -left-[15%] -top-[20%] h-[75%] w-[75%] rounded-full bg-[#7d1933]/80 blur-[80px] animate-float" style={st} />
      <div className="absolute -right-[10%] top-[25%] h-[60%] w-[60%] rounded-full bg-[#ff4d6d]/[0.32] blur-[90px] animate-float [animation-delay:-7s]" style={st} />
      <div className="absolute bottom-[-20%] left-[25%] h-[55%] w-[55%] rounded-full bg-[#5c1226]/80 blur-[80px] animate-float [animation-delay:-12s]" style={st} />
    </div>
  );
}

/** 2. Северное сияние — flowing ribbons of light in wine and rose. */
export function AuroraBg({ paused, preview }: BgProps) {
  const ref = useCanvasLoop((c, w, h, t, lvl) => {
    c.fillStyle = '#08040a'; c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'lighter';
    const layers = [['255,77,109', 0.95, 0.9], ['196,42,90', 0.8, 1.3], ['255,143,163', 0.6, 0.7], ['160,30,70', 0.9, 1.1]] as const;
    layers.forEach(([col, a, sp], i) => {
      const base = h * (0.28 + i * 0.12);
      const amp = h * (0.08 + 0.05 * Math.sin(t * 0.2 + i)) * (1 + lvl * 0.8);
      c.beginPath();
      for (let x = 0; x <= w + 20; x += 20) {
        const y = base + Math.sin(x / (w * 0.22) + t * 0.35 * sp + i * 1.7) * amp + Math.sin(x / (w * 0.09) - t * 0.6 * sp) * amp * 0.25;
        x === 0 ? c.moveTo(x, y) : c.lineTo(x, y);
      }
      c.lineTo(w, base + h * 0.5); c.lineTo(0, base + h * 0.5); c.closePath();
      const g = c.createLinearGradient(0, base - amp, 0, base + h * 0.35);
      g.addColorStop(0, `rgba(${col},${a * (0.7 + lvl * 0.3)})`); g.addColorStop(0.3, `rgba(${col},${a * 0.4})`); g.addColorStop(1, `rgba(${col},0)`);
      c.fillStyle = g; c.fill();
    });
    c.globalCompositeOperation = 'source-over';
  }, { fps: preview ? 24 : 40, paused });
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" style={{ filter: 'blur(20px) saturate(1.3)', transform: 'scale(1.1)' }} />;
}

/** 3. Звёздная пыль — drifting glowing particles that swell with the music. */
export function StardustBg({ paused, preview }: BgProps) {
  const [parts] = useState(() => Array.from({ length: preview ? 50 : 150 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() ** 3 * 2.6 + 0.4, s: 0.004 + Math.random() * 0.016, ph: Math.random() * 6.28, big: Math.random() < 0.06 })));
  const ref = useCanvasLoop((c, w, h, t, lvl) => {
    const g = c.createRadialGradient(w * 0.5, h * 1.1, 0, w * 0.5, h * 1.1, Math.max(w, h));
    g.addColorStop(0, '#3a0d1a'); g.addColorStop(0.6, '#12060a'); g.addColorStop(1, '#070305');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (const p of parts) {
      const y = ((p.y - t * p.s) % 1 + 1) % 1;
      const x = p.x + Math.sin(t * 0.3 + p.ph) * 0.01;
      const tw = 0.5 + 0.5 * Math.sin(t * 2 + p.ph);
      const r = p.r * (1 + lvl * 1.6) * (p.big ? 6 : 1);
      c.beginPath(); c.arc(x * w, y * h, r, 0, 6.283);
      c.fillStyle = p.big ? `rgba(${EMBER},${0.08 + tw * 0.06})` : `rgba(255,${200 + tw * 40},${210 + tw * 30},${0.35 + tw * 0.55})`;
      c.shadowBlur = p.big ? 0 : 8; c.shadowColor = `rgba(${EMBER},.9)`;
      c.fill();
    }
    c.shadowBlur = 0;
  }, { fps: preview ? 24 : 45, paused });
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" />;
}

/** 4. Винил — a huge record that spins while music plays. */
export function VinylBg({ paused }: BgProps) {
  const playing = usePlayer((s) => s.playing);
  const spin = !paused && playing;
  return (
    <div className="absolute inset-0 overflow-hidden bg-[radial-gradient(120%_90%_at_10%_0%,#2e0a14,#0a0507_60%)]">
      <div className="absolute -bottom-[30%] -right-[40%] aspect-square w-[140%] max-w-[1400px] sm:-bottom-[45%] sm:-right-[15%] sm:w-[90%]">
        <div className="absolute inset-0 rounded-full animate-spin-slow shadow-[0_0_160px_-10px_rgba(255,77,109,.55)]"
          style={{ animationDuration: '6s', animationPlayState: spin ? 'running' : 'paused',
            background: 'repeating-radial-gradient(circle at center, #0d0709 0px, #0d0709 2px, #2a1a1f 3px, #0d0709 4px), radial-gradient(circle, #111 0, #050304 70%)' }}>
          <div className="absolute inset-0 rounded-full" style={{ background: 'conic-gradient(from 0deg, transparent 0deg, rgba(255,143,163,.28) 30deg, transparent 70deg, transparent 180deg, rgba(255,143,163,.18) 210deg, transparent 250deg)' }} />
          <div className="absolute left-1/2 top-1/2 h-[34%] w-[34%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,#ff4d6d,#7d1933_70%)] shadow-[inset_0_0_30px_rgba(0,0,0,.5)]">
            <div className="absolute left-1/2 top-1/2 h-[8%] w-[8%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#0a0507]" />
            <div className="absolute inset-[18%] rounded-full border border-white/20" />
          </div>
        </div>
      </div>
      <div className="absolute inset-0 bg-gradient-to-t from-transparent via-transparent to-[#0a0507]/40" />
    </div>
  );
}

/** 5. Под обложку — the current track's artwork, blurred and slowly drifting. */
export function CoverBg({ paused }: BgProps) {
  const cover = usePlayer((s) => s.queue[s.index]?.cover_url ?? null);
  const [layers, setLayers] = useState<{ src: string; k: number }[]>([]);
  useEffect(() => {
    if (!cover) return;
    setLayers((l) => (l[l.length - 1]?.src === cover ? l : [...l.slice(-1), { src: cover, k: Date.now() }]));
  }, [cover]);
  if (!layers.length) return <EmberBg paused={paused} />;
  return (
    <div className="absolute inset-0 overflow-hidden bg-[#0a0507]">
      {layers.map((l, i) => (
        <img key={l.k} src={l.src} alt="" className="absolute inset-0 h-full w-full object-cover transition-opacity duration-[1500ms]"
          style={{ opacity: i === layers.length - 1 ? 0.75 : 0, filter: 'blur(70px) saturate(1.6) brightness(.8)', transform: 'scale(1.5)',
            animation: paused ? undefined : 'kenburns 40s ease-in-out infinite alternate' }} />
      ))}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent,rgba(10,5,7,.75))]" />
    </div>
  );
}

/** 6. Пульс — rings that ripple out on every beat. */
export function PulseBg({ paused, preview }: BgProps) {
  const [st] = useState(() => ({ rings: [] as { r: number; a: number }[], prev: 0, lastBeat: 0 }));
  const ref = useCanvasLoop((c, w, h, t, lvl) => {
    c.fillStyle = 'rgba(10,5,7,0.35)'; c.fillRect(0, 0, w, h);
    const cx = w * 0.5, cy = h * 0.42, max = Math.hypot(w, h) * 0.6;
    const beat = lvl - st.prev > 0.035 && t - st.lastBeat > 0.28;
    if (beat || (t - st.lastBeat > 1.6)) { st.rings.push({ r: 30, a: 0.5 + lvl * 0.5 }); st.lastBeat = t; }
    st.prev = lvl;
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, max * (0.35 + lvl * 0.4));
    g.addColorStop(0, `rgba(${EMBER},${0.12 + lvl * 0.3})`); g.addColorStop(1, 'rgba(92,18,38,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    st.rings = st.rings.filter((r) => r.a > 0.01 && r.r < max);
    for (const r of st.rings) {
      r.r += (preview ? 1.4 : 2.2) + r.r * 0.012; r.a *= 0.985;
      c.beginPath(); c.arc(cx, cy, r.r, 0, 6.283);
      c.strokeStyle = `rgba(255,143,163,${r.a})`; c.lineWidth = 1.5 + r.a * 2; c.stroke();
    }
  }, { fps: preview ? 30 : 50, paused });
  return <canvas ref={ref} className="absolute inset-0 h-full w-full bg-[#0a0507]" />;
}

/** 7. Шёлк — a slowly turning liquid gradient. */
export function SilkBg({ paused }: BgProps) {
  const st = { animationPlayState: paused ? 'paused' : 'running' } as const;
  return (
    <div className="absolute inset-0 overflow-hidden bg-[#0a0507]">
      <div className="absolute left-1/2 top-1/2 aspect-square w-[180%] -translate-x-1/2 -translate-y-1/2 animate-spin-slow opacity-100"
        style={{ ...st, animationDuration: '60s', background: 'conic-gradient(from 90deg, #0a0507, #8a1a3a, #0a0507 25%, #3a0d1a, #ff4d6d88 45%, #0a0507 55%, #a32447, #0a0507 80%, #5c1226, #0a0507)', filter: 'blur(50px)' }} />
      <div className="absolute left-1/2 top-1/2 aspect-square w-[120%] -translate-x-1/2 -translate-y-1/2 animate-spin-slow opacity-50 mix-blend-screen"
        style={{ ...st, animationDuration: '90s', animationDirection: 'reverse', background: 'conic-gradient(from 0deg, transparent, #ff8fa355 20%, transparent 40%, #c22a4666 70%, transparent)', filter: 'blur(50px)' }} />
    </div>
  );
}

/** 8. Неоновый дождь — thin neon streaks; the rain speeds up with the beat. */
export function RainBg({ paused, preview }: BgProps) {
  const [drops] = useState(() => Array.from({ length: preview ? 60 : 180 }, () => ({ x: Math.random(), y: Math.random(), l: 0.03 + Math.random() * 0.09, s: 0.15 + Math.random() * 0.35, z: Math.random() })));
  const ref = useCanvasLoop((c, w, h, t, lvl) => {
    c.fillStyle = 'rgba(8,4,6,0.55)'; c.fillRect(0, 0, w, h);
    const speed = 0.016 * (1 + lvl * 2.5);
    for (const d of drops) {
      d.y += d.s * speed * (0.5 + d.z); if (d.y > 1.1) { d.y = -0.1; d.x = Math.random(); }
      const x = d.x * w + (d.y * h) * 0.12, y = d.y * h, len = d.l * h * (0.6 + d.z);
      const g = c.createLinearGradient(x, y - len, x, y);
      g.addColorStop(0, `rgba(${EMBER},0)`); g.addColorStop(1, `rgba(255,${120 + d.z * 80},${150 + d.z * 60},${0.25 + d.z * 0.6})`);
      c.strokeStyle = g; c.lineWidth = 0.6 + d.z * 1.4;
      c.beginPath(); c.moveTo(x - len * 0.12, y - len); c.lineTo(x, y); c.stroke();
    }
    const glow = c.createLinearGradient(0, h, 0, h * 0.6);
    glow.addColorStop(0, `rgba(${EMBER},${0.06 + lvl * 0.12})`); glow.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = glow; c.fillRect(0, h * 0.6, w, h * 0.4);
  }, { fps: preview ? 30 : 50, paused });
  return <canvas ref={ref} className="absolute inset-0 h-full w-full bg-[#080406]" />;
}

/** 9. Тихий — static, for saving battery. */
export function StillBg() {
  return <div className="absolute inset-0 bg-[radial-gradient(90%_70%_at_15%_0%,#3a0d1a,transparent_60%),radial-gradient(70%_60%_at_100%_100%,#2e0a14,transparent_60%),#0a0507]" />;
}

/** Custom background: a looped muted video, a GIF converted to video, or an image with slow drift. */
export function MediaBg({ kind, url, poster, paused }: BgProps & { kind: 'video' | 'image'; url: string; poster?: string | null }) {
  if (kind === 'image') {
    return <div className="absolute inset-0 overflow-hidden bg-[#0a0507]"><img src={url} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ animation: paused ? undefined : 'kenburns 50s ease-in-out infinite alternate' }} /></div>;
  }
  return (
    <div className="absolute inset-0 overflow-hidden bg-[#0a0507]">
      <video key={url} src={url} poster={poster ?? undefined} className="absolute inset-0 h-full w-full object-cover" muted loop playsInline autoPlay={!paused} preload="auto"
        ref={(v) => { if (!v) return; v.muted = true; paused ? v.pause() : v.play().catch(() => {}); }} />
    </div>
  );
}

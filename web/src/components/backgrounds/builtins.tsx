'use client';
import { useEffect, useRef, useState } from 'react';
import { usePlayer } from '@/store/player';
import { useCanvasLoop, musicLevel, type BgProps } from './useLoop';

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

/**
 * Custom background: a looped muted video, a GIF converted to video, or an image with slow drift.
 * Kept deliberately light for phones (Telegram's WebView on iPhone is killed when the GPU is
 * overloaded, which shows as a white screen): no blend modes, no per-frame transforms of the video.
 * The burgundy grade is plain semi-transparent gradients; only a small glow reacts to the music.
 * If the file fails (e.g. the signed link expired), it falls back to the poster and refreshes links.
 */
export function MediaBg({ kind, url, poster, paused, preview }: BgProps & { kind: 'video' | 'image'; url: string; poster?: string | null }) {
  const glow = useRef<HTMLDivElement>(null);
  const beat = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [url]);
  // Keep the video playing. Some WebViews (Telegram Desktop/iOS) refuse the first autoplay attempt or pause
  // the video on their own, so retry: when data arrives, on any tap/click/key, when the app is shown again,
  // and every 2 s as a safety net. Never fights an intentional pause (paused prop / hidden tab).
  useEffect(() => {
    const v = vid.current; if (!v) return;
    v.muted = true; v.defaultMuted = true; v.volume = 0; v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    if (paused) { v.pause(); return; }
    const tryPlay = () => { if (!document.hidden && v.paused) v.play().catch(() => {}); };
    tryPlay();
    const evs = ['loadeddata', 'canplay', 'pause', 'stalled'];
    evs.forEach((e) => v.addEventListener(e, tryPlay));
    const gest = ['pointerdown', 'touchstart', 'keydown'];
    gest.forEach((e) => window.addEventListener(e, tryPlay, { capture: true, passive: true }));
    const iv = setInterval(tryPlay, 2000);
    return () => { evs.forEach((e) => v.removeEventListener(e, tryPlay)); gest.forEach((e) => window.removeEventListener(e, tryPlay, { capture: true } as any)); clearInterval(iv); };
  }, [paused, url, failed]);
  useEffect(() => {
    if (preview || paused) return;
    let raf = 0, last = 0, lv = 0;
    // music pulse of the picture only on computers (mouse); phones get the cheap CSS breathing + glow
    const desktop = matchMedia('(pointer: fine)').matches && !/iPhone|iPad|Android/i.test(navigator.userAgent);
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < (desktop ? 33 : 66) || document.hidden) return; last = now;
      lv += (musicLevel() - lv) * 0.3;
      if (glow.current) glow.current.style.opacity = (0.2 + lv * 0.55).toFixed(2);
      if (desktop && beat.current) beat.current.style.transform = `scale(${(1 + lv * 0.045).toFixed(4)})`;
    };
    raf = requestAnimationFrame(loop);
    const vis = () => { const v = vid.current; if (!v) return; if (document.hidden) v.pause(); else v.play().catch(() => {}); };
    document.addEventListener('visibilitychange', vis);
    return () => { cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', vis); };
  }, [paused, preview]);
  const onError = () => { setFailed(true); import('@/lib/api').then(({ mutate }) => { mutate('/api/me/backgrounds'); mutate('/api/backgrounds'); }); };
  // previews (Appearance tiles) never decode video: the poster is enough and saves the GPU
  const showPoster = kind === 'image' || failed || (preview && !!poster);
  return (
    <div className="absolute inset-0 overflow-hidden bg-[#0a0507]">
      <div ref={beat} className="absolute inset-0">
        <div className="absolute inset-0" style={{ animation: paused || preview ? undefined : 'bgbreath 9s ease-in-out infinite alternate', transform: 'scale(1.03)' }}>
          {showPoster
            ? (kind === 'image' || poster) && <img src={kind === 'image' ? url : poster!} alt="" className="absolute inset-0 h-full w-full object-cover" onError={() => setFailed(true)} />
            : <video key={url} ref={vid} src={url} poster={poster ?? undefined} className="absolute inset-0 h-full w-full object-cover" muted loop playsInline autoPlay={!paused} preload="auto" disablePictureInPicture onError={onError} />}
        </div>
      </div>
      <div className="absolute inset-0" style={{ background: 'linear-gradient(160deg, rgba(255,77,109,0.16), rgba(60,6,20,0.42))' }} />
      <div className="absolute inset-0" style={{ background: 'radial-gradient(120% 90% at 50% 40%, transparent 45%, rgba(10,5,7,0.72) 100%)' }} />
      {!preview && <div ref={glow} className="absolute inset-0" style={{ opacity: 0.2, background: 'radial-gradient(60% 40% at 50% 100%, rgba(255,77,109,0.35), transparent 70%)' }} />}
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-[#0a0507]/80 to-transparent" />
    </div>
  );
}

// ---------------------------------------------------------------- moody set (chosen by the owner)
const rnd = Math.random;

/** 10. Сакура ночью — pink petals drifting through the dark; they fall faster with the music. */
export function SakuraBg({ paused, preview }: BgProps) {
  const [petals] = useState(() => Array.from({ length: preview ? 28 : 70 }, () => ({ x: rnd(), y: rnd(), s: 0.4 + rnd() * 0.8, a: rnd() * 6.28, r: 3 + rnd() * 5, z: 0.4 + rnd() * 0.6 })));
  const ref = useCanvasLoop((c, w, h, t, lvl) => {
    c.fillStyle = '#07040a'; c.fillRect(0, 0, w, h);
    const g = c.createRadialGradient(w * 0.2, h * 0.15, 0, w * 0.2, h * 0.15, Math.max(w, h) * 0.75);
    g.addColorStop(0, `rgba(255,170,200,${0.22 + lvl * 0.15})`); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    const sp = (preview ? 0.0012 : 0.0016) * (1 + lvl * 1.5);
    for (const p of petals) {
      p.y += p.s * sp * p.z * 1.6; p.x += (Math.sin(t * 1.2 + p.a) * 0.0006 + 0.0004) * p.z; p.a += 0.02;
      if (p.y > 1.05) { p.y = -0.05; p.x = rnd(); } if (p.x > 1.05) p.x = -0.05;
      c.save(); c.translate(p.x * w, p.y * h); c.rotate(p.a); c.scale(1, 0.5 + 0.3 * Math.sin(p.a * 2));
      c.beginPath(); c.arc(0, 0, p.r * p.z * (preview ? 0.7 : 1), 0, 6.283);
      c.fillStyle = `rgba(255,${180 + p.z * 30},${200 + p.z * 25},${0.45 + p.z * 0.45})`; c.fill(); c.restore();
    }
  }, { fps: preview ? 24 : 40, paused });
  return <canvas ref={ref} className="absolute inset-0 h-full w-full bg-[#07040a]" />;
}

/** 11. Звёздные треки — the night sky slowly turns above dark grass; spins faster on loud parts. */
export function StarTrailsBg({ paused, preview }: BgProps) {
  const [st] = useState(() => ({ stars: Array.from({ length: preview ? 160 : 420 }, () => ({ r: rnd(), a: rnd() * 6.283, b: 0.3 + rnd() * 0.7 })), rot: 0 }));
  const ref = useCanvasLoop((c, w, h, t, lvl) => {
    c.fillStyle = 'rgba(4,44,70,0.16)'; c.fillRect(0, 0, w, h); // low alpha keeps trails
    st.rot += 0.0022 * (1 + lvl * 2.5);
    const cx = w * 0.55, cy = h * 1.1, R = Math.hypot(w, h) * 1.1;
    for (const s of st.stars) {
      const a = s.a + st.rot; const x = cx + Math.cos(a) * s.r * R, y = cy + Math.sin(a) * s.r * R;
      if (x < -2 || x > w + 2 || y < -2 || y > h + 2) continue;
      c.fillStyle = `rgba(220,240,255,${s.b})`; c.fillRect(x, y, 1.6, 1.6);
    }
    c.fillStyle = '#020a10';
    const n = Math.ceil(w / 16);
    for (let k = 0; k <= n; k++) {
      const x = k * 16, hh = (preview ? 18 : 40) + ((k * 37) % 40) + Math.sin(t * 0.8 + k) * 4;
      c.beginPath(); c.moveTo(x - 2, h); c.quadraticCurveTo(x + 4, h - hh * 0.6, x + 9 + Math.sin(t + k) * 3, h - hh); c.lineTo(x + 14, h); c.fill();
    }
  }, { fps: preview ? 24 : 40, paused });
  return <canvas ref={ref} className="absolute inset-0 h-full w-full bg-[#042c46]" />;
}

/** Shared film grain: a small noise tile re-generated a few times a second and repeated (cheap on phones). */
function useGrain() {
  const [g] = useState(() => {
    if (typeof document === 'undefined') return null;
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    return { cv, ctx: cv.getContext('2d')!, last: 0 };
  });
  return (c: CanvasRenderingContext2D, w: number, h: number, strength: number) => {
    if (!g) return;
    const now = performance.now();
    if (now - g.last > 90) {
      g.last = now; const img = g.ctx.createImageData(128, 128);
      for (let i = 0; i < img.data.length; i += 4) { const v = rnd() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = rnd() < 0.5 ? strength * 255 : 0; }
      g.ctx.putImageData(img, 0, 0);
    }
    const pat = c.createPattern(g.cv, 'repeat'); if (!pat) return;
    c.save(); c.translate(rnd() * 128, rnd() * 128); c.fillStyle = pat; c.fillRect(-128, -128, w + 256, h + 256); c.restore();
  };
}

/** 12. Пепел — slow grey ash falling through grain, monochrome. */
export function AshBg({ paused, preview }: BgProps) {
  const grain = useGrain();
  const [flakes] = useState(() => Array.from({ length: preview ? 50 : 130 }, () => ({ x: rnd(), y: rnd(), s: 0.2 + rnd() * 0.8, r: 0.6 + rnd() * 2.2, p: rnd() * 6.283 })));
  const ref = useCanvasLoop((c, w, h, t) => {
    c.fillStyle = '#0c0c0c'; c.fillRect(0, 0, w, h);
    const g = c.createRadialGradient(w * 0.5, 0, 0, w * 0.5, 0, h); g.addColorStop(0, 'rgba(255,255,255,0.07)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (const f of flakes) {
      f.y += f.s * 0.0011; if (f.y > 1.02) { f.y = -0.02; f.x = rnd(); }
      const x = (f.x + Math.sin(t * 0.5 + f.p) * 0.015) * w;
      c.fillStyle = `rgba(180,180,180,${0.35 + f.s * 0.45})`; c.beginPath(); c.arc(x, f.y * h, f.r, 0, 6.283); c.fill();
    }
    grain(c, w, h, 0.07);
  }, { fps: preview ? 24 : 30, paused });
  return <canvas ref={ref} className="absolute inset-0 h-full w-full bg-[#0c0c0c]" />;
}

/** 13. Старая плёнка — grain, scratches, flicker and a heavy vignette. */
export function FilmBg({ paused, preview }: BgProps) {
  const grain = useGrain();
  const ref = useCanvasLoop((c, w, h) => {
    const fl = 0.78 + rnd() * 0.12;
    c.fillStyle = `rgb(${Math.round(42 * fl)},${Math.round(37 * fl)},${Math.round(33 * fl)})`; c.fillRect(0, 0, w, h);
    grain(c, w, h, 0.16);
    c.strokeStyle = 'rgba(255,255,255,0.22)'; c.lineWidth = 1;
    for (let k = 0; k < 3; k++) if (rnd() < 0.55) { const x = rnd() * w; c.beginPath(); c.moveTo(x, 0); c.lineTo(x + rnd() * 6 - 3, h); c.stroke(); }
    if (rnd() < 0.04) { c.fillStyle = 'rgba(0,0,0,0.6)'; c.beginPath(); c.arc(rnd() * w, rnd() * h, 2 + rnd() * 6, 0, 6.283); c.fill(); }
    const v = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.88)'); c.fillStyle = v; c.fillRect(0, 0, w, h);
  }, { fps: preview ? 18 : 24, paused });
  return <canvas ref={ref} className="absolute inset-0 h-full w-full bg-[#2a2521]" />;
}

/** 14. Красная луна — a lone silhouette under a blood moon that glows with the music; fog drifts by. */
export function RedMoonBg({ paused, preview }: BgProps) {
  const [fog] = useState(() => Array.from({ length: 6 }, (_, i) => ({ x: rnd(), y: 0.72 + i * 0.045, w: 0.4 + rnd() * 0.5, s: 0.00025 + rnd() * 0.0004 })));
  const ref = useCanvasLoop((c, w, h, t, lvl) => {
    c.fillStyle = '#08030a'; c.fillRect(0, 0, w, h);
    const mx = w * 0.66, my = h * 0.3, mr = Math.min(w, h) * (preview ? 0.17 : 0.13);
    const glow = c.createRadialGradient(mx, my, mr * 0.8, mx, my, mr * (3.2 + lvl * 1.5));
    glow.addColorStop(0, `rgba(255,48,72,${0.35 + lvl * 0.3})`); glow.addColorStop(1, 'rgba(255,48,72,0)');
    c.fillStyle = glow; c.fillRect(0, 0, w, h);
    const moon = c.createRadialGradient(mx - mr * 0.3, my - mr * 0.3, mr * 0.1, mx, my, mr);
    moon.addColorStop(0, '#e0283f'); moon.addColorStop(1, '#8e0f22');
    c.fillStyle = moon; c.beginPath(); c.arc(mx, my, mr * (1 + lvl * 0.04), 0, 6.283); c.fill();
    // ground + silhouette
    c.fillStyle = '#000'; c.fillRect(0, h * 0.9, w, h * 0.1);
    const sx = w * 0.3, sh = h * (preview ? 0.22 : 0.17), base = h * 0.9;
    c.beginPath(); c.ellipse(sx, base - sh * 0.82, sh * 0.11, sh * 0.15, 0, 0, 6.283); c.fill();
    c.beginPath(); c.moveTo(sx - sh * 0.24, base); c.quadraticCurveTo(sx - sh * 0.2, base - sh * 0.72, sx, base - sh * 0.7); c.quadraticCurveTo(sx + sh * 0.2, base - sh * 0.72, sx + sh * 0.24, base); c.fill();
    for (const f of fog) {
      f.x += f.s; if (f.x > 1 + f.w) f.x = -f.w;
      const fx = f.x * w, fy = f.y * h, fw = f.w * w;
      const fg = c.createRadialGradient(fx, fy, 0, fx, fy, fw / 2); fg.addColorStop(0, 'rgba(130,90,100,0.16)'); fg.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = fg; c.fillRect(fx - fw, fy - fw / 2, fw * 2, fw);
    }
  }, { fps: preview ? 24 : 30, paused });
  return <canvas ref={ref} className="absolute inset-0 h-full w-full bg-[#08030a]" />;
}

/** 15. Глитч — monochrome interference with red channel shifts that spike on beats. */
export function GlitchBg({ paused, preview }: BgProps) {
  const grain = useGrain();
  const ref = useCanvasLoop((c, w, h, t, lvl) => {
    c.fillStyle = '#0a0a0a'; c.fillRect(0, 0, w, h);
    for (let k = 0; k < 18; k++) { const y = (k * (h / 14) + t * 50) % h; c.fillStyle = `rgba(255,255,255,${0.03 + rnd() * 0.05})`; c.fillRect(0, y, w, 2); }
    if (rnd() < 0.12 + lvl * 0.5) {
      const y = rnd() * h, bh = 6 + rnd() * h * 0.08;
      c.fillStyle = 'rgba(220,30,50,0.55)'; c.fillRect(rnd() * 40 - 20, y, w, bh * 0.4);
      c.fillStyle = 'rgba(255,255,255,0.14)'; c.fillRect(rnd() * 30 - 15, y + bh * 0.4, w, bh * 0.6);
    }
    const size = Math.round(Math.min(w, h) * (preview ? 0.16 : 0.12));
    c.font = `600 ${size}px "Unbounded Variable", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    const o = Math.sin(t * 9) * 2 + (rnd() < 0.1 + lvl * 0.3 ? rnd() * 10 - 5 : 0);
    c.fillStyle = 'rgba(220,30,50,0.75)'; c.fillText('1000-7', w / 2 + o + 3, h * 0.42);
    c.fillStyle = 'rgba(80,220,255,0.35)'; c.fillText('1000-7', w / 2 - o - 2, h * 0.42);
    c.fillStyle = 'rgba(230,230,230,0.9)'; c.fillText('1000-7', w / 2, h * 0.42);
    grain(c, w, h, 0.1);
  }, { fps: preview ? 20 : 30, paused });
  return <canvas ref={ref} className="absolute inset-0 h-full w-full bg-[#0a0a0a]" />;
}

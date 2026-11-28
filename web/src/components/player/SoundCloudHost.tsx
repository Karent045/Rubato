'use client';
import { useEffect, useRef, useState } from 'react';
import { usePlayer } from '@/store/player';
import { registerIframe, useScHost, isSoundCloud } from '@/lib/soundcloud';

/**
 * The single, persistent SoundCloud player iframe. It is never unmounted (that would stop playback);
 * it is only moved: into the full player's slot when it's open, otherwise into a slim bar above the mini player.
 * The widget always stays visible, as SoundCloud's embed terms expect.
 */
export const SC_SLOT_ID = 'sc-slot';
export const SC_BAR_H = 64;

export function SoundCloudHost() {
  const active = useScHost((s) => s.active);
  const current = usePlayer((s) => s.queue[s.index]);
  const full = usePlayer((s) => s.full);
  const ref = useRef<HTMLIFrameElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const show = active && isSoundCloud(current);

  useEffect(() => { registerIframe(ref.current); return () => registerIframe(null); }, []);
  useEffect(() => { document.documentElement.style.setProperty('--sc-h', show && !full ? `${SC_BAR_H + 8}px` : '0px'); }, [show, full]);

  // follow the slot inside the full player
  useEffect(() => {
    if (!full || !show) { setRect(null); return; }
    let raf = 0;
    const track = () => { const el = document.getElementById(SC_SLOT_ID); setRect(el ? el.getBoundingClientRect() : null); raf = requestAnimationFrame(track); };
    track();
    return () => cancelAnimationFrame(raf);
  }, [full, show]);

  const style: React.CSSProperties = !show
    ? { position: 'fixed', left: -9999, top: 0, width: 1, height: 1, opacity: 0, pointerEvents: 'none' }
    : full && rect
      ? { position: 'fixed', left: rect.left, top: rect.top, width: rect.width, height: rect.height, zIndex: 65 }
      : full ? { position: 'fixed', left: -9999, top: 0, width: 1, height: 1 }
        : { position: 'fixed', zIndex: 39, height: SC_BAR_H };
  return (
    <div style={style} className={show && !full ? 'inset-x-2 bottom-[calc(var(--nav-h)+var(--safe-bottom)+var(--mini-h)+12px)] lg:left-auto lg:right-5 lg:bottom-[calc(var(--player-h)+10px)] lg:w-[420px]' : ''}>
      <div className="h-full w-full overflow-hidden rounded-2xl bg-black/40 ring-1 ring-white/10 shadow-card">
        <iframe ref={ref} title="SoundCloud" allow="autoplay; encrypted-media" className="h-full w-full" style={{ border: 0, colorScheme: 'normal' }} />
      </div>
    </div>
  );
}

export function ScTapHint() {
  const needsTap = useScHost((s) => s.needsTap);
  if (!needsTap) return null;
  return <p className="mt-2 text-center text-xs text-ember-200">Нажмите ▶ в плеере SoundCloud, чтобы начать — так требует ваш браузер</p>;
}

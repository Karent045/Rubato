'use client';
import { useEffect, useRef, useState } from 'react';
import { usePlayer } from '@/store/player';
import { registerIframe, useScHost, isSoundCloud } from '@/lib/soundcloud';

/**
 * The single, persistent SoundCloud player iframe. It is never unmounted (that would stop playback).
 * Normally it plays invisibly behind the app (our own player UI drives it via the Widget API, and the
 * full player credits SoundCloud with a link to the original). It only becomes visible when the browser
 * blocks programmatic start and the user has to tap ▶ inside the widget once.
 */
export const SC_SLOT_ID = 'sc-slot';
export const SC_BAR_H = 64;

export function SoundCloudHost() {
  const active = useScHost((s) => s.active);
  const current = usePlayer((s) => s.queue[s.index]);
  const full = usePlayer((s) => s.full);
  const needsTap = useScHost((s) => s.needsTap);
  const ref = useRef<HTMLIFrameElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const show = active && isSoundCloud(current) && needsTap;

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

  // hidden: kept inside the viewport at a normal size (just transparent and behind everything),
  // so browsers don't throttle it the way they do with off-screen or 1px iframes
  const style: React.CSSProperties = !show
    ? { position: 'fixed', left: 0, bottom: 0, width: 320, height: SC_BAR_H, opacity: 0, pointerEvents: 'none', zIndex: -50 }
    : full && rect
      ? { position: 'fixed', left: rect.left, top: rect.top, width: rect.width, height: rect.height, zIndex: 65 }
      : full ? { position: 'fixed', left: 0, bottom: 0, width: 320, height: SC_BAR_H, opacity: 0, pointerEvents: 'none', zIndex: -50 }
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
  return <p className="mt-2 text-center text-xs text-ember-200">Нажмите ▶ в появившемся плеере, чтобы начать — так требует ваш браузер</p>;
}

/** Place in the full player: an empty slot for the widget only while a tap is needed, otherwise nothing. */
export function ScSlot() {
  const needsTap = useScHost((s) => s.needsTap);
  return needsTap ? <div id={SC_SLOT_ID} className="mt-3 h-[64px] w-full" /> : null;
}

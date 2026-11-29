'use client';
import { haptic, inTelegram } from './telegram';

/**
 * One delegated layer for how every control feels:
 * - a ripple grows from the exact point you touched (buttons, chips, links styled as buttons, cards);
 * - a tiny Telegram haptic tick on every tap (only if the button didn't vibrate itself);
 * - on computers glass cards get a soft light that follows the cursor.
 * No per-component code needed; opt out with data-no-ripple.
 */
const RIPPLE = 'button, [role="button"], .btn, .chip, .press, .press-card a, .vibe-tile, nav a, aside a, [data-ripple]';
const NO = '[data-no-ripple], input, textarea, select, [role="slider"], .slider';

let on = false;
export function initTouch() {
  if (on || typeof window === 'undefined') return; on = true;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || reduce) return;
    const t = e.target as Element | null;
    if (!t || t.closest(NO)) return;
    const el = t.closest(RIPPLE) as HTMLElement | null;
    if (!el || (el as HTMLButtonElement).disabled) return;
    ripple(el, e.clientX, e.clientY);
  }, { passive: true });

  // haptics: one light tick per tap on a control. Buttons that call haptic() themselves still get theirs.
  if (inTelegram()) {
    document.addEventListener('click', (e) => {
      const el = (e.target as Element | null)?.closest('button, a, [role="button"], .chip');
      if (!el || el.closest('[data-no-haptic]')) return;
      lastTap = performance.now();
      haptic('select');
    }, true);
  }

  // cursor light on glass cards (mouse only)
  if (matchMedia('(hover: hover) and (pointer: fine)').matches && !reduce) {
    let cur: HTMLElement | null = null; let raf = 0; let x = 0, y = 0;
    document.addEventListener('pointermove', (e) => {
      x = e.clientX; y = e.clientY;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const el = (document.elementFromPoint(x, y)?.closest('.glass, .spot') as HTMLElement | null) ?? null;
        if (cur && cur !== el) { cur.style.removeProperty('--mx'); cur.style.removeProperty('--my'); }
        cur = el;
        if (!el) return;
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${x - r.left}px`); el.style.setProperty('--my', `${y - r.top}px`);
      });
    }, { passive: true });
  }
}
export let lastTap = 0;

function ripple(el: HTMLElement, cx: number, cy: number) {
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) return;
  let host = el.querySelector(':scope > .rpl-host') as HTMLElement | null;
  if (!host) {
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    host = document.createElement('span');
    host.className = 'rpl-host';
    host.setAttribute('aria-hidden', 'true');
    el.appendChild(host);
  }
  const size = Math.hypot(Math.max(cx - r.left, r.right - cx), Math.max(cy - r.top, r.bottom - cy)) * 2;
  const s = document.createElement('span');
  s.className = 'rpl';
  s.style.width = s.style.height = `${size}px`;
  s.style.left = `${cx - r.left - size / 2}px`;
  s.style.top = `${cy - r.top - size / 2}px`;
  host.appendChild(s);
  const end = () => { s.classList.add('rpl-out'); setTimeout(() => s.remove(), 450); };
  const up = () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); setTimeout(end, 120); };
  window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}

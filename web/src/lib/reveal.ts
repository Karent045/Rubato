'use client';
import { useEffect, type RefObject } from 'react';

/**
 * Sections of a page rise in one after another as they come into view; cards inside a shelf
 * (`.reveal-row`) and track lists (`.reveal-list`) cascade too. Content that loads later is picked up
 * by a MutationObserver. Only transform/opacity, and the inline styles are removed when done,
 * so nothing stays transformed (fixed/sticky children keep working).
 */
const SEL_ROW = '.reveal-row > *, .reveal-list > *';
const MAX_ROW = 14;

export function useReveal(box: RefObject<HTMLElement | null>, key: string) {
  useEffect(() => {
    const root = box.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const born = performance.now();
    let queue: HTMLElement[] = [];
    let flush = 0;

    const show = () => {
      flush = 0;
      const batch = queue.sort((a, b) => order(a) - order(b)); queue = [];
      // first screen of a fresh page cascades a bit slower — that's the "wow" moment
      const step = performance.now() - born < 900 ? 70 : 45;
      batch.forEach((el, i) => {
        const delay = Math.min(i, 10) * step + (Number(el.dataset.rvRow) || 0) * 38;
        el.style.transitionDelay = `${delay}ms`;
        el.dataset.rv = '1';
        const done = () => { el.dataset.rv = 'done'; el.style.transitionDelay = ''; };
        el.addEventListener('transitionend', done, { once: true });
        setTimeout(done, delay + 900);
      });
    };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); queue.push(e.target as HTMLElement); }
      if (queue.length && !flush) flush = requestAnimationFrame(show);
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.01 });

    const take = (el: Element | null, row?: number) => {
      if (!(el instanceof HTMLElement) || el.dataset.rv || el.hasAttribute('data-no-reveal')) return;
      if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') { el.dataset.rv = 'done'; return; } // hidden
      el.dataset.rv = '0';
      if (row != null) el.dataset.rvRow = String(row);
      io.observe(el);
    };
    const scan = () => {
      // the page's top-level blocks (skip wrappers with a single child)
      let base: Element = root;
      for (let i = 0; i < 3 && base.children.length === 1; i++) base = base.children[0];
      Array.from(base.children).forEach((c) => take(c));
      root.querySelectorAll(SEL_ROW).forEach((el) => {
        const idx = Array.prototype.indexOf.call(el.parentElement!.children, el);
        if (idx < MAX_ROW) take(el, idx); else (el as HTMLElement).dataset.rv ||= 'done';
      });
    };
    scan();
    let raf = 0;
    const mo = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; scan(); }); });
    mo.observe(root, { childList: true, subtree: true });
    return () => { io.disconnect(); mo.disconnect(); if (flush) cancelAnimationFrame(flush); if (raf) cancelAnimationFrame(raf); };
  }, [box, key]);
}

const order = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return r.top * 4 + r.left; };

'use client';
/**
 * Animated navigation on top of the View Transitions API.
 *
 * The browser takes a picture of the old screen, we switch the route, and CSS animates
 * old → new picture: tab ↔ tab slides sideways, going deeper zooms in, going back zooms out.
 * A cover you tap (playlist, track, artist, vibe) flies into the header of the next page.
 * Bottom nav, sidebar, mini player and the background have their own names, so they stay put.
 *
 * Browsers without the API (old iOS) fall back to the framer-motion enter animation in PageTransition.
 */
export type NavKind = 'tab-l' | 'tab-r' | 'fwd' | 'back' | 'fade';

const TABS = ['/', '/search', '/catalog', '/upload', '/library', '/playlists', '/profile'];
const tabIndex = (p: string) => TABS.findIndex((t) => (t === '/' ? p === '/' : p === t));
const depth = (p: string) => p.split('/').filter(Boolean).length;

export function kindFor(from: string, to: string): NavKind {
  const a = tabIndex(from), b = tabIndex(to);
  if (a >= 0 && b >= 0) return b > a ? 'tab-r' : 'tab-l';
  if (b >= 0 && a < 0) return 'back';
  if (depth(to) > depth(from) || (a >= 0 && b < 0)) return 'fwd';
  if (depth(to) < depth(from)) return 'back';
  return 'fade';
}

const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
export const canVT = () => typeof document !== 'undefined' && 'startViewTransition' in document && !reduced();

let pending: (() => void) | null = null;
let heroEl: HTMLElement | null = null;
/** true while the current route change is animated by a view transition (PageTransition then skips its own enter). */
export let vtRunning = false;

/** Covers that can fly into the next page's header. */
const HERO_ROUTES = /^\/(playlist|track|artist|mood)\//;

export function navigate(go: () => void, kind: NavKind, opts: { source?: Element | null; to?: string } = {}) {
  if (!canVT()) { go(); return; }
  const root = document.documentElement;
  // the tapped cover → shared element «hero»
  if (opts.source && opts.to && HERO_ROUTES.test(opts.to)) {
    const card = opts.source.closest('[data-vt-card]') ?? opts.source;
    const img = (card.matches('[data-cover]') ? card : card.querySelector('[data-cover]')) as HTMLElement | null;
    if (img && img.getBoundingClientRect().width > 24) {
      // a header cover already on this page must not carry the same name in the old picture
      document.querySelectorAll('[data-vt-hero]').forEach((el) => el.removeAttribute('data-vt-hero'));
      heroEl = img; img.style.setProperty('view-transition-name', 'hero'); root.dataset.vtFly = "1";
    }
  }
  root.dataset.vt = kind;
  root.style.setProperty('--vt-sy', `${-Math.round(window.scrollY)}px`);
  vtRunning = true;
  let vt: ViewTransition;
  try {
    vt = (document as any).startViewTransition(() => new Promise<void>((res) => {
      let done = false;
      const finish = () => { if (!done) { done = true; pending = null; res(); } };
      pending = finish;
      // old page leaves the DOM — drop the name from the old cover so it can't clash with the new hero
      try { go(); } catch { finish(); }
      setTimeout(finish, 900); // slow network: never freeze the screen for long
    }));
  } catch { cleanup(); go(); return; }
  vt.finished.finally(cleanup);
  vt.ready.catch(() => {});
}

function cleanup() {
  const root = document.documentElement;
  delete root.dataset.vt; delete root.dataset.vtFly;
  heroEl?.style.removeProperty('view-transition-name'); heroEl = null;
  vtRunning = false;
}

/** Called by PageTransition right after the new route has rendered. Waits a moment for the hero cover if one is expected. */
export function routeRendered() {
  const r = pending;
  if (!r) return;
  heroEl?.style.removeProperty('view-transition-name');
  if (!document.documentElement.dataset.vtFly) { r(); return; }
  const t0 = performance.now();
  const tick = () => {
    if (pending !== r) return;
    if (document.querySelector('[data-vt-hero]') || performance.now() - t0 > 650) r();
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Props for the header cover of a detail page: it receives the flying cover. */
export const heroProps = { 'data-vt-hero': '' } as const; // CSS: html[data-vt-fly] [data-vt-hero] { view-transition-name: hero }

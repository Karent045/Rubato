'use client';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { forwardRef, type ComponentProps, type MouseEvent } from 'react';
import { canVT, kindFor, navigate } from '@/lib/nav';
import { apiForRoute, prefetchApi } from '@/lib/api';

/**
 * Drop-in replacement for next/link: same props and prefetching, but the route change
 * runs inside a view transition (slide between tabs, zoom into pages, flying covers).
 */
const VLink = forwardRef<HTMLAnchorElement, ComponentProps<typeof NextLink>>(function VLink({ onClick, onPointerDown, onMouseEnter, href, replace, scroll, ...rest }, ref) {
  const router = useRouter();
  // start loading the next page's data the moment a finger/cursor lands on the link
  const warm = (a: HTMLAnchorElement) => { try { const p = apiForRoute(new URL(a.href).pathname); if (p) prefetchApi(p); } catch { /* ignore */ } };
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    warm(e.currentTarget);
    onClick?.(e);
    if (e.defaultPrevented || !canVT()) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.currentTarget;
    if (a.target && a.target !== '_self') return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    const to = url.pathname + url.search + url.hash;
    if (to === location.pathname + location.search + location.hash) return;
    e.preventDefault();
    navigate(() => (replace ? router.replace(to, { scroll }) : router.push(to, { scroll })), kindFor(location.pathname, url.pathname), { source: a, to: url.pathname });
  };
  return <NextLink ref={ref} href={href} replace={replace} scroll={scroll} onClick={click}
    onPointerDown={(e) => { onPointerDown?.(e); warm(e.currentTarget); }} onMouseEnter={(e) => { onMouseEnter?.(e); warm(e.currentTarget); }} {...rest} />;
});
export default VLink;

/** router.push / back with the same animation, for buttons and the Telegram back button. */
export function useNav() {
  const router = useRouter();
  return {
    push: (to: string) => navigate(() => router.push(to), kindFor(location.pathname, to.split(/[?#]/)[0])),
    replace: (to: string) => navigate(() => router.replace(to), 'fade'),
    back: () => navigate(() => router.back(), 'back'),
  };
}

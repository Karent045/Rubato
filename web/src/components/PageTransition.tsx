'use client';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';
import { kindFor, routeRendered, vtRunning } from '@/lib/nav';
import { useReveal } from '@/lib/reveal';

/**
 * Route change animation.
 * - With the View Transitions API (Chrome/Android Telegram, iOS 18+): lib/nav animates the pictures, here we only
 *   tell it the new page is on screen.
 * - Without it: framer-motion enter (sideways between tabs, rise for inner pages).
 * Then sections of the page cascade in as they scroll into view (lib/reveal).
 */
export function PageTransition({ children }: { children: ReactNode }) {
  const path = usePathname();
  const reduce = useReducedMotion();
  const prev = useRef(path);
  const kind = useRef<ReturnType<typeof kindFor>>('fade');
  const animatedByVT = useRef(false);
  if (prev.current !== path) {
    kind.current = kindFor(prev.current, path);
    animatedByVT.current = vtRunning;
    prev.current = path;
  }
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { routeRendered(); }, [path]);
  useReveal(box, path);
  useEffect(() => { document.documentElement.dataset.route = path.split('/')[1] || 'home'; }, [path]);

  const k = kind.current;
  const d = k === 'tab-r' ? 1 : k === 'tab-l' ? -1 : 0;
  const initial = animatedByVT.current ? false
    : reduce ? { opacity: 0 }
    : d ? { opacity: 0, x: d * 36, scale: 0.99 }
    : k === 'back' ? { opacity: 0, scale: 1.03 }
    : { opacity: 0, y: 18, scale: 0.975 };
  return (
    <motion.div
      ref={box}
      key={path}
      initial={initial}
      animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
      transition={{ duration: reduce ? 0.15 : 0.42, ease: [0.22, 1, 0.36, 1], opacity: { duration: 0.3 } }}
    >
      {children}
    </motion.div>
  );
}

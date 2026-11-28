'use client';
import { useRef, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';

// Order of the main tabs: moving right slides content in from the right, moving left — from the left.
const TABS = ['/', '/search', '/catalog', '/upload', '/library', '/playlists', '/profile'];
const tabIndex = (p: string) => TABS.findIndex((t) => (t === '/' ? p === '/' : p === t));

/**
 * Smooth enter animation on every route change. Only transform + opacity are animated
 * (GPU-composited, no layout or blur), so it stays fluid on phones inside Telegram.
 */
export function PageTransition({ children }: { children: ReactNode }) {
  const path = usePathname();
  const reduce = useReducedMotion();
  const prev = useRef(path);
  const dir = useRef(0);
  if (prev.current !== path) {
    const a = tabIndex(prev.current), b = tabIndex(path);
    // tab ↔ tab: horizontal; going deeper (tab → inner page): rise up; anything else: soft fade
    dir.current = a >= 0 && b >= 0 ? (b > a ? 1 : -1) : 0;
    prev.current = path;
  }
  const d = dir.current;
  const initial = reduce ? { opacity: 0 } : d ? { opacity: 0, x: d * 28 } : { opacity: 0, y: 14, scale: 0.985 };
  return (
    <motion.div
      key={path}
      initial={initial}
      animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
      transition={{ duration: reduce ? 0.15 : 0.38, ease: [0.22, 1, 0.36, 1], opacity: { duration: 0.28 } }}
    >
      {children}
    </motion.div>
  );
}

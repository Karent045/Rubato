'use client';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTheme, loadLocalTheme } from '@/store/theme';
import { usePlayer } from '@/store/player';
import { renderBackground, useCustomBackgrounds } from './registry';

const NOISE = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'><filter id='n'><feTurbulence baseFrequency='.9'/></filter><rect width='120' height='120' filter='url(%23n)'/></svg>")`;

/** App-wide animated background with a smooth cross-fade when the user switches it. */
export function Background() {
  const background = useTheme((s) => s.background);
  const dim = useTheme((s) => s.dim);
  const motionOn = useTheme((s) => s.motion);
  const custom = useCustomBackgrounds();
  const [reduced, setReduced] = useState(false);
  useEffect(() => { loadLocalTheme(); }, []);
  useEffect(() => {
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(m.matches); const f = () => setReduced(m.matches); m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  const covered = usePlayer((s) => s.full); // fully hidden behind the full-screen player
  const paused = !motionOn || reduced || covered;
  return (
    <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#0a0507]" aria-hidden>
      <AnimatePresence initial={false}>
        <motion.div key={background} className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.9 }}>
          {renderBackground(background, custom, { paused })}
        </motion.div>
      </AnimatePresence>
      <div className="absolute inset-0 bg-[#0a0507]" style={{ opacity: dim }} />
      <div className="absolute inset-0 opacity-[0.035]" style={{ backgroundImage: NOISE }} />
    </div>
  );
}

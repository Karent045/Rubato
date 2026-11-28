'use client';
import { Component, useEffect, useState, type ReactNode } from 'react';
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
          <BgBoundary key={background}>{renderBackground(background, custom, { paused })}</BgBoundary>
        </motion.div>
      </AnimatePresence>
      <div className="absolute inset-0 bg-[#0a0507]" style={{ opacity: dim }} />
      <div className="absolute inset-0 opacity-[0.035]" style={{ backgroundImage: NOISE }} />
    </div>
  );
}

/** A broken background must never take the whole app down: fall back to the plain dark one. */
class BgBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(e: unknown) { console.warn('background failed', e); }
  render() { return this.state.broken ? <div className="absolute inset-0 bg-[radial-gradient(90%_70%_at_15%_0%,#3a0d1a,transparent_60%),#0a0507]" /> : this.props.children; }
}

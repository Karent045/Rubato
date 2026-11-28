'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';

/** Number that counts up to its value. */
export function Counter({ value, from, duration = 0.5, className }: { value: number; from?: number; duration?: number; className?: string }) {
  const [shown, setShown] = useState(from ?? value);
  const prev = useRef(from ?? value);
  useEffect(() => {
    const a = prev.current, b = value, t0 = performance.now(); let raf = 0;
    const step = () => { const k = Math.min(1, (performance.now() - t0) / (duration * 1000)); const e = 1 - Math.pow(1 - k, 3); setShown(Math.round(a + (b - a) * e)); if (k < 1) raf = requestAnimationFrame(step); else prev.current = b; };
    step(); return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <span className={className}>{shown.toLocaleString('ru-RU')}</span>;
}

export function Confetti() {
  const pieces = useMemo(() => Array.from({ length: 46 }, (_, k) => ({ k, x: Math.random() * 100, d: 1.8 + Math.random() * 1.6, delay: Math.random() * 0.5, r: Math.random() * 720 - 360, c: ['#ff4d6d', '#ffb3c1', '#fbbf24', '#34d399', '#ffffff', '#a78bfa'][k % 6], w: 6 + Math.random() * 6 })), []);
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[60] overflow-hidden">
      {pieces.map((p) => (
        <motion.span key={p.k} initial={{ y: -40, x: 0, rotate: 0, opacity: 1 }} animate={{ y: '105vh', x: (Math.random() - 0.5) * 160, rotate: p.r, opacity: [1, 1, 0.8] }} transition={{ duration: p.d, delay: p.delay, ease: 'easeIn' }}
          className="absolute top-0 rounded-[2px]" style={{ left: `${p.x}%`, width: p.w, height: p.w * 1.6, background: p.c }} />
      ))}
    </div>
  );
}


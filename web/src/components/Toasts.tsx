'use client';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Check, Info } from 'lucide-react';
import { useUI } from '@/store/ui';

export function Toasts() {
  const toasts = useUI((s) => s.toasts);
  const dismiss = useUI((s) => s.dismiss);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--content-top)+12px)] z-[100] flex flex-col items-center gap-2 px-4">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} layout initial={{ opacity: 0, y: -16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10, scale: 0.96 }}
            className="pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl glass-strong px-4 py-3 shadow-card" onClick={() => dismiss(t.id)}>
            <span className={t.kind === 'error' ? 'text-ember-300' : t.kind === 'ok' ? 'text-ember' : 'text-fog-300'}>
              {t.kind === 'error' ? <AlertTriangle className="h-5 w-5" /> : t.kind === 'ok' ? <Check className="h-5 w-5" /> : <Info className="h-5 w-5" />}
            </span>
            <span className="text-sm font-semibold">{t.text}</span>
            {t.action && <button onClick={(e) => { e.stopPropagation(); t.action!.onClick(); dismiss(t.id); }} className="ml-2 text-sm font-bold text-ember">{t.action.label}</button>}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

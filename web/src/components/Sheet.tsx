'use client';
import { AnimatePresence, motion, useDragControls } from 'framer-motion';
import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';

/** Bottom sheet on phones, centered dialog on desktop. */
export function Sheet({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; wide?: boolean }) {
  const controls = useDragControls();
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:p-6">
          <motion.div className="absolute inset-0 bg-black/60 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div role="dialog" aria-modal
            className={`relative w-full ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'} max-h-[88dvh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] glass-strong shadow-card pb-[calc(var(--safe-bottom)+16px)] sm:pb-6`}
            initial={{ y: '100%', opacity: 0.5 }} animate={{ y: 0, opacity: 1 }} exit={{ y: '100%', opacity: 0 }}
            transition={{ type: 'spring', damping: 30, stiffness: 320 }}
            drag="y" dragListener={false} dragControls={controls} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, i) => { if (i.offset.y > 120 || i.velocity.y > 600) onClose(); }}>
            <div className="sticky top-0 z-10 bg-ink-700/80 backdrop-blur-xl px-5 pt-3 pb-3 touch-none" onPointerDown={(e) => controls.start(e)}>
              <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/20 sm:hidden" />
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 font-display text-base font-semibold truncate">{title}</div>
                <button onClick={onClose} className="btn-icon h-9 w-9 -mr-2" aria-label="Закрыть"><X className="h-5 w-5" /></button>
              </div>
            </div>
            <div className="px-5">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function MenuItem({ icon, label, onClick, danger, hint }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean; hint?: string }) {
  return (
    <button onClick={onClick} className={`flex w-full items-center gap-4 rounded-2xl px-3 py-3.5 text-left transition hover:bg-white/[0.05] active:bg-white/[0.08] ${danger ? 'text-ember-300' : 'text-snow'}`}>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/[0.05]">{icon}</span>
      <span className="min-w-0 flex-1"><span className="block font-semibold">{label}</span>{hint && <span className="block text-xs text-fog truncate">{hint}</span>}</span>
    </button>
  );
}

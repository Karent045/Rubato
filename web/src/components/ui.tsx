'use client';
import { clsx } from 'clsx';
import { motion } from 'framer-motion';
import { Loader2, Music2 } from 'lucide-react';
import Link from '@/components/VLink';
import { hashHue } from '@/lib/format';
import { useId, type ReactNode } from 'react';

export function Cover({ src, seed, className, rounded = 'rounded-2xl', glow, alt = '', hero }: { src?: string | null; seed: string; className?: string; rounded?: string; glow?: boolean; alt?: string; hero?: boolean }) {
  const h = hashHue(seed) % 40;
  return (
    <div data-cover="" data-vt-hero={hero ? '' : undefined} className={clsx('relative overflow-hidden bg-ink-600 shrink-0', rounded, glow && 'shadow-glow', className)}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={alt} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="absolute inset-0 grid place-items-center" style={{ background: `radial-gradient(120% 120% at 20% 10%, hsl(${345 + h} 75% 42%), hsl(${340 + h / 2} 60% 14%) 60%, #0d0608)` }}>
          <Music2 className="h-1/3 w-1/3 text-white/40" strokeWidth={1.5} />
        </div>
      )}
      <div className={clsx('pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/[0.06]', rounded)} />
    </div>
  );
}

export function EqBars({ playing = true, className }: { playing?: boolean; className?: string }) {
  return (
    <span className={clsx('inline-flex items-end gap-[2px] h-3.5', className)} aria-label="Сейчас играет">
      {[0, 0.25, 0.5, 0.12].map((d, i) => (
        <span key={i} className={clsx('w-[3px] h-full rounded-full bg-ember origin-bottom', playing ? 'animate-eq' : 'scale-y-[.35]')} style={{ animationDelay: `${d}s`, animationDuration: `${0.8 + i * 0.15}s` }} />
      ))}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) { return <Loader2 className={clsx('animate-spin text-ember', className ?? 'h-6 w-6')} />; }

export function PageLoader() { return <div className="grid place-items-center py-24"><Spinner className="h-8 w-8" /></div>; }

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('relative overflow-hidden rounded-2xl bg-white/[0.04]', className)}><div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-white/[0.05] to-transparent" /></div>;
}
export function RowsSkeleton({ n = 6 }: { n?: number }) {
  return <div className="space-y-2">{Array.from({ length: n }, (_, i) => <div key={i} className="flex items-center gap-3 p-2"><Skeleton className="h-12 w-12 rounded-xl" /><div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-1/2" /><Skeleton className="h-3 w-1/3" /></div></div>)}</div>;
}

export function Empty({ icon, title, text, action }: { icon: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="glass rounded-3xl px-6 py-12 text-center flex flex-col items-center">
      <div className="mb-4 grid h-16 w-16 place-items-center rounded-2xl bg-ember/10 text-ember">{icon}</div>
      <h3 className="font-display text-lg font-semibold">{title}</h3>
      {text && <p className="mt-2 max-w-sm text-sm text-fog">{text}</p>}
      {action && <div className="mt-6">{action}</div>}
    </motion.div>
  );
}

export function ErrorBox({ error, retry }: { error: { message: string; status?: number }; retry?: () => void }) {
  return (
    <div className="glass rounded-3xl p-6 text-center">
      <p className="text-snow font-semibold">{error.status === 403 ? 'Нет доступа' : error.status === 404 ? 'Не найдено' : 'Ошибка загрузки'}</p>
      <p className="mt-1 text-sm text-fog">{error.message}</p>
      {retry && error.status !== 403 && error.status !== 404 && <button onClick={retry} className="btn-ghost mt-4">Повторить</button>}
      {(error.status === 403 || error.status === 404) && <Link href="/" className="btn-ghost mt-4">На главную</Link>}
    </div>
  );
}

export function SectionHead({ title, href, action }: { title: ReactNode; href?: string; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3 px-1">
      <h2 className="h-section">{title}</h2>
      {href ? <Link href={href} className="text-sm font-semibold text-fog hover:text-snow transition">Все</Link> : action}
    </div>
  );
}

export function Shelf({ children }: { children: ReactNode }) {
  return <div className="reveal-row -mx-4 flex gap-3 overflow-x-auto px-4 pb-2 no-scrollbar snap-x scroll-px-4 sm:-mx-6 sm:px-6 sm:gap-4 lg:-mx-10 lg:px-10 lg:scroll-px-10">{children}</div>;
}

export function PageTitle({ title, subtitle, right }: { title: string; subtitle?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-5 flex items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight truncate">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-fog">{subtitle}</p>}
      </div>
      {right && <div className="flex shrink-0 gap-2">{right}</div>}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="flex w-full items-center justify-between gap-4 py-3 text-left">
      <span className="min-w-0"><span className="block font-semibold">{label}</span>{hint && <span className="block text-xs text-fog mt-0.5">{hint}</span>}</span>
      <span className={clsx('relative flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors duration-300', checked ? 'justify-end bg-ember shadow-glow' : 'justify-start bg-white/10')}>
        <motion.span layout transition={{ type: 'spring', stiffness: 700, damping: 30 }} whileTap={{ width: 26 }} className="h-5 w-5 rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,.35)]" />
      </span>
    </button>
  );
}

/** In-page tabs: the active pill slides from one option to the next. */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 py-0.5">
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)} className={clsx('chip relative isolate', value === o.value && 'border-transparent text-snow')}>
          {value === o.value && <motion.span layoutId={`seg-${id}`} className="absolute inset-0 -z-10 rounded-full border border-ember/40 bg-ember/15 shadow-[0_0_24px_-6px_rgba(255,77,109,.6)]" transition={{ type: 'spring', stiffness: 480, damping: 34 }} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

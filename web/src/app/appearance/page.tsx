'use client';
import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Music2, Play, Sparkles } from 'lucide-react';
import { clsx } from 'clsx';
import { useTheme } from '@/store/theme';
import { usePlayer } from '@/store/player';
import { BUILTIN, renderBackground, useCustomBackgrounds, type CustomBg } from '@/components/backgrounds/registry';
import { PageTitle, Toggle } from '@/components/ui';
import { haptic } from '@/lib/telegram';
import { useApi } from '@/lib/api';
import type { Track } from '@/lib/types';

export default function AppearancePage() {
  const { background, dim, motion: motionOn, set } = useTheme();
  const custom = useCustomBackgrounds();
  const playing = usePlayer((s) => s.playing);
  const pick = (id: string) => { set({ background: id }); haptic('select'); };
  const { data: lib } = useApi<{ items: Track[] }>(!playing ? '/api/library?limit=30' : null);
  const tryMusic = () => { const t = lib?.items.filter((x) => x.stream_url); if (t?.length) usePlayer.getState().playTracks(t, 0, { type: 'library', title: 'Моя музыка' }); };
  return (
    <div className="mx-auto max-w-5xl">
      <PageTitle title="Оформление" subtitle="Выберите анимированный фон — он сохранится на всех ваших устройствах" />
      {!playing && lib?.items.some((x) => x.stream_url) && (
        <button onClick={tryMusic} className="glass mb-5 flex w-full items-center gap-3 rounded-2xl p-3 text-left text-sm hover:bg-white/[0.07]">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-ember/15 text-ember"><Play className="h-4 w-4 fill-current" /></span>
          <span><b>Включите музыку</b><span className="block text-fog">Фоны с пометкой «реагирует» двигаются в такт</span></span>
        </button>
      )}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        {BUILTIN.map((b) => (
          <Tile key={b.id} active={background === b.id} onClick={() => pick(b.id)} title={b.title} hint={b.hint} reactive={b.reactive}>
            {renderBackground(b.id, [], { preview: true, paused: !motionOn })}
          </Tile>
        ))}
        {custom.map((b) => <CustomTile key={b.id} b={b} active={background === b.id} onClick={() => pick(b.id)} />)}
      </section>
      {custom.length === 0 && (
        <p className="mt-4 flex items-start gap-2 text-sm text-fog"><Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-ember" />Свои видео-фоны и картинки добавляет администратор в разделе «Фоны» админ-панели — они сразу появятся здесь.</p>
      )}
      <section className="glass mt-6 rounded-[28px] px-5 py-3 sm:px-6">
        <div className="py-3">
          <div className="flex justify-between"><span className="font-semibold">Затемнение фона</span><span className="text-sm tabular-nums text-fog">{Math.round(dim * 100)}%</span></div>
          <p className="text-xs text-fog">Если фон яркий — добавьте затемнение, чтобы текст читался лучше</p>
          <input type="range" className="slider mt-2 w-full" min={0} max={0.85} step={0.05} value={dim} style={{ ['--p' as any]: `${(dim / 0.85) * 100}%` }}
            onChange={(e) => set({ dim: Number(e.target.value) })} aria-label="Затемнение фона" />
        </div>
        <Toggle checked={motionOn} onChange={(v) => set({ motion: v })} label="Анимация фона" hint="Выключите, чтобы сэкономить батарею — фон останется, но замрёт" />
      </section>
    </div>
  );
}

function Tile({ active, onClick, title, hint, reactive, children }: { active: boolean; onClick: () => void; title: string; hint: string; reactive?: boolean; children: React.ReactNode }) {
  return (
    <motion.button whileTap={{ scale: 0.97 }} onClick={onClick} aria-pressed={active}
      className={clsx('group relative block w-full overflow-hidden rounded-[24px] text-left ring-2 transition', active ? 'ring-ember shadow-glow' : 'ring-white/[0.07] hover:ring-white/20')}>
      <div className="relative aspect-[3/4] w-full overflow-hidden sm:aspect-[4/3]">
        {children}
        <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/85 to-transparent" />
      </div>
      <div className="absolute inset-x-0 bottom-0 p-3.5">
        <div className="flex items-center gap-1.5 font-display text-sm font-semibold sm:text-base">{title}</div>
        <div className="mt-0.5 text-xs text-white/70">{hint}</div>
        {reactive && <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-ember/20 px-2 py-0.5 text-[10px] font-bold text-ember-200"><Music2 className="h-3 w-3" />реагирует на музыку</span>}
      </div>
      {active && <span className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full bg-ember shadow-glow"><Check className="h-4 w-4" /></span>}
    </motion.button>
  );
}

/** Video tiles show the poster and play only while visible on screen. */
function CustomTile({ b, active, onClick }: { b: CustomBg; active: boolean; onClick: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.3 });
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref}>
      <Tile active={active} onClick={onClick} title={b.title} hint={b.kind === 'video' ? 'Видео-фон' : 'Картинка'}>
        {renderBackground(b.id, [b], { preview: true, paused: !visible })}
      </Tile>
    </div>
  );
}

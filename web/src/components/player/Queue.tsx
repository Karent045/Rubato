'use client';
import { Reorder, useDragControls } from 'framer-motion';
import { GripVertical, Radio, Trash2, X } from 'lucide-react';
import { clsx } from 'clsx';
import { usePlayer } from '@/store/player';
import { Cover, EqBars, Toggle } from '../ui';
import type { Track } from '@/lib/types';

export function Queue() {
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const playing = usePlayer((s) => s.playing);
  const context = usePlayer((s) => s.context);
  const radio = usePlayer((s) => s.radio);
  const s = usePlayer.getState();
  const upcoming = queue.slice(index + 1);
  const cur = queue[index];
  return (
    <div className="flex h-full flex-col">
      {cur && (
        <div className="mb-4">
          <div className="label mb-2">Сейчас играет</div>
          <div className="flex items-center gap-3 rounded-2xl bg-ember/10 p-2">
            <Cover src={cur.cover_url} seed={cur.id} className="h-12 w-12" rounded="rounded-xl" />
            <div className="min-w-0 flex-1"><div className="truncate font-semibold text-ember-300">{cur.title}</div><div className="truncate text-sm text-fog">{cur.artist}</div></div>
            <EqBars playing={playing} className="mr-2" />
          </div>
        </div>
      )}
      <div className="mb-2 flex items-center justify-between">
        <div className="label">Далее{context?.title ? ` · ${context.title}` : ''}</div>
        {upcoming.length > 0 && <button onClick={s.clearUpcoming} className="flex items-center gap-1 text-xs font-semibold text-fog hover:text-snow"><Trash2 className="h-3.5 w-3.5" />Очистить</button>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto no-scrollbar -mx-2 px-2">
        {upcoming.length === 0 ? <p className="py-6 text-center text-sm text-fog">Очередь пуста{radio ? ' — дальше включится радио по похожим трекам' : ''}</p> : (
          <Reorder.Group axis="y" values={upcoming} onReorder={(next: Track[]) => usePlayer.setState((st) => ({ queue: [...st.queue.slice(0, st.index + 1), ...next] }))} className="space-y-1">
            {upcoming.map((t, i) => <QueueItem key={t.id + ':' + (index + 1 + i)} t={t} i={index + 1 + i} />)}
          </Reorder.Group>
        )}
      </div>
      <div className="mt-3 rounded-2xl bg-white/[0.04] px-4">
        <Toggle checked={radio} onChange={s.setRadio} label="Радио" hint="Когда очередь закончится, музыка продолжится похожими треками из доступной библиотеки" />
      </div>
    </div>
  );
}

function QueueItem({ t, i }: { t: Track; i: number }) {
  const controls = useDragControls();
  const jumpTo = usePlayer((s) => s.jumpTo);
  const removeAt = usePlayer((s) => s.removeAt);
  return (
    <Reorder.Item value={t} dragListener={false} dragControls={controls} className={clsx('flex items-center gap-2 rounded-2xl bg-ink-700/60 p-1.5 pr-1')}>
      <span onPointerDown={(e) => controls.start(e)} className="grid h-10 w-7 cursor-grab touch-none place-items-center text-fog-500 active:cursor-grabbing" aria-label="Перетащить"><GripVertical className="h-4 w-4" /></span>
      <button onClick={() => jumpTo(i)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <Cover src={t.cover_url} seed={t.id} className="h-10 w-10" rounded="rounded-lg" />
        <div className="min-w-0"><div className="truncate text-sm font-semibold">{t.title}</div><div className="truncate text-xs text-fog">{t.artist}</div></div>
      </button>
      <button onClick={() => removeAt(i)} className="btn-icon h-9 w-9" aria-label="Убрать из очереди"><X className="h-4 w-4" /></button>
    </Reorder.Item>
  );
}

export function RadioBadge() {
  const ctx = usePlayer((s) => s.context);
  if (ctx?.type !== 'radio') return null;
  return <span className="inline-flex items-center gap-1 rounded-full bg-ember/15 px-2 py-0.5 text-[11px] font-bold text-ember-300"><Radio className="h-3 w-3" />Радио</span>;
}

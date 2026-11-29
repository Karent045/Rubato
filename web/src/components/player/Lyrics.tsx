'use client';
import { clsx } from 'clsx';
import { Maximize2, Minimize2, Pencil, Quote } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useApi } from '@/lib/api';
import { usePlayer } from '@/store/player';
import { useUI } from '@/store/ui';
import type { LyricLine, Track } from '@/lib/types';
import { Spinner } from '../ui';

/** Lyrics: synced (LRC) lines highlight and auto-scroll with playback; tap a line to seek. The owner's text, otherwise LRCLIB. */
export function Lyrics({ track, big }: { track: Track; big?: boolean }) {
  const { data, loading, reload } = useApi<{ plain: string | null; synced: LyricLine[] | null; can_edit: boolean; source?: 'owner' | 'lrclib' | null }>(`/api/tracks/${track.id}/lyrics`);
  const position = usePlayer((s) => s.position);
  const seek = usePlayer((s) => s.seek);
  const lyricsFull = usePlayer((s) => s.lyricsFull);
  const setLyricsFull = usePlayer((s) => s.setLyricsFull);
  const open = useUI((s) => s.open);
  const box = useRef<HTMLDivElement>(null);
  const synced = data?.synced;
  const active = useMemo(() => {
    if (!synced) return -1;
    let a = -1; for (let i = 0; i < synced.length; i++) { if (synced[i].t <= position + 250) a = i; else break; }
    return a;
  }, [synced, position]);
  useEffect(() => {
    if (active < 0 || !box.current) return;
    const el = box.current.querySelector<HTMLElement>(`[data-l="${active}"]`);
    if (el) box.current.scrollTo({ top: el.offsetTop - box.current.clientHeight / 2 + el.clientHeight / 2, behavior: 'smooth' });
  }, [active]);

  if (loading) return <div className="grid h-full place-items-center"><Spinner /></div>;
  const edit = () => open({ type: 'lyrics-edit', track, initial: synced ? synced.map((l) => `[${String(Math.floor(l.t / 60000)).padStart(2, '0')}:${((l.t % 60000) / 1000).toFixed(2).padStart(5, '0')}] ${l.text}`).join('\n') : data?.plain ?? '', onSaved: reload });
  if (!data?.plain && !synced) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <Quote className="h-10 w-10 text-ember/60" />
        <p className="mt-3 font-semibold">Текст не найден</p>
        <p className="mt-1 max-w-xs text-sm text-fog">{data?.can_edit ? 'Добавьте текст вручную или в формате LRC с временными метками — тогда строки будут подсвечиваться синхронно с музыкой.' : 'Для этого трека текста пока нет — возможно, это инструментал или редкая версия.'}</p>
        {data?.can_edit && <button onClick={edit} className="btn-primary mt-5"><Pencil className="h-4 w-4" />Добавить текст</button>}
      </div>
    );
  }
  return (
    <div className="relative h-full">
      <div className="absolute right-0 top-0 z-10 flex gap-1">
        {data?.can_edit && <button onClick={edit} className="btn-icon h-9 w-9" aria-label="Редактировать текст"><Pencil className="h-4 w-4" /></button>}
        <button onClick={() => setLyricsFull(!lyricsFull)} className="btn-icon h-9 w-9" aria-label="Текст на весь экран">{lyricsFull ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>
      </div>
      <div ref={box} className="lyrics-mask h-full overflow-y-auto no-scrollbar py-[35%] pr-8">
        {synced ? synced.map((l, i) => (
          <button key={i} data-l={i} onClick={() => seek(l.t)}
            className={clsx('block w-full text-left font-display font-semibold leading-snug transition-all duration-300 mb-4', big ? 'text-2xl sm:text-4xl' : 'text-xl sm:text-2xl',
              i === active ? 'text-snow scale-[1.02] origin-left drop-shadow-[0_0_18px_rgba(255,77,109,.45)]' : i < active ? 'text-white/35' : 'text-white/25 hover:text-white/50')}>
            {l.text || '♪'}
          </button>
        )) : <p className={clsx('whitespace-pre-line font-display font-semibold leading-relaxed text-white/80', big ? 'text-xl sm:text-3xl' : 'text-lg')}>{data?.plain}</p>}
        {data?.source === 'lrclib' && <p className="mt-6 text-xs text-fog-500">Текст: LRCLIB{synced ? '' : ' · без синхронизации'}</p>}
      </div>
    </div>
  );
}

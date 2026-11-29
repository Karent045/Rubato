'use client';
import { clsx } from 'clsx';
import { Maximize2, Minimize2, Pencil, Quote } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useApi } from '@/lib/api';
import { usePlayer } from '@/store/player';
import { useUI } from '@/store/ui';
import type { LyricLine, Track } from '@/lib/types';
import { Spinner } from '../ui';
import { keyWords } from '@/lib/lyricCues';
import { useLyricNow } from './LyricWidgets';

type Size = 'panel' | 'big' | 'side';
interface Word { w: string; s: number; e: number }
interface Row { kind: 'line' | 'dots'; t: number; end: number; text: string; words: Word[]; src: number }

/**
 * Lyrics like on a stage: the sung word fills with white as it plays (real word timings from enhanced LRC when
 * present, otherwise spread over the line by syllable weight), the current line is big and sharp, the next ones are
 * soft and blurred, long instrumental breaks show breathing dots. Smooth 60 fps position between player updates.
 * Tap a line to jump there; scroll by hand and it follows the music again after a moment.
 */
export function Lyrics({ track, big, size }: { track: Track; big?: boolean; size?: Size }) {
  const sz: Size = size ?? (big ? 'big' : 'panel');
  const { data, loading, reload } = useApi<{ plain: string | null; synced: LyricLine[] | null; can_edit: boolean; source?: 'owner' | 'lrclib' | null }>(`/api/tracks/${track.id}/lyrics`);
  const lyricsFull = usePlayer((s) => s.lyricsFull);
  const setLyricsFull = usePlayer((s) => s.setLyricsFull);
  const open = useUI((s) => s.open);
  const synced = data?.synced ?? null;
  const rows = useMemo(() => (synced ? buildRows(synced, track.duration_ms || 0) : null), [synced, track.duration_ms]);

  if (loading) return <div className="grid h-full place-items-center"><Spinner /></div>;
  const edit = () => open({ type: 'lyrics-edit', track, initial: synced ? synced.map((l) => `[${String(Math.floor(l.t / 60000)).padStart(2, '0')}:${((l.t % 60000) / 1000).toFixed(2).padStart(5, '0')}] ${l.text}`).join('\n') : data?.plain ?? '', onSaved: reload });
  const ownText = data?.source === 'owner';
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
        {data?.can_edit && ownText && <button onClick={edit} className="btn-icon h-9 w-9 bg-black/20 backdrop-blur" aria-label="Редактировать текст"><Pencil className="h-4 w-4" /></button>}
        {sz !== 'side' && <button onClick={() => setLyricsFull(!lyricsFull)} className="btn-icon h-9 w-9 bg-black/20 backdrop-blur" aria-label="Текст на весь экран">{lyricsFull ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>}
      </div>
      {rows ? <Stage rows={rows} size={sz} credit={data?.source === 'lrclib'} trackId={track.id} /> : (
        <div className="lyrics-mask h-full overflow-y-auto no-scrollbar py-[30%] pr-6">
          <p className={clsx('whitespace-pre-line font-sans font-extrabold leading-[1.3] tracking-[-0.01em] text-white/85', SIZE[sz])}>{data?.plain}</p>
          {data?.source === 'lrclib' && <p className="mt-8 text-xs text-fog-500">Текст: LRCLIB · без синхронизации</p>}
        </div>
      )}
    </div>
  );
}

const SIZE: Record<Size, string> = { panel: 'text-[26px] sm:text-[30px]', big: 'text-[32px] sm:text-[44px]', side: 'text-[26px] sm:text-[32px]' };

/** Lines → rows with word times; long gaps become "• • •" rows. */
function buildRows(lines: LyricLine[], durationMs: number): Row[] {
  const L = lines.filter((l, i) => l.text.trim() || (lines[i + 1] && lines[i + 1].t - l.t > 4000));
  const out: Row[] = [];
  if (L.length && L[0].t > 5000) out.push({ kind: 'dots', t: 600, end: L[0].t - 250, text: '', words: [], src: -1 });
  L.forEach((l, i) => {
    const next = L[i + 1]?.t ?? (durationMs > l.t ? durationMs : l.t + 6000);
    const text = l.text.trim();
    if (!text) return;
    const toks = text.split(/\s+/);
    // how long the line is sung: real word times, or by weight (letters) with a natural pace, never past the next line
    const natural = Math.max(1100, toks.reduce((a, w) => a + w.length, 0) * 72 + toks.length * 90);
    const end = Math.min(next - 120, l.t + natural);
    let words: Word[];
    if (l.words?.length) {
      words = l.words.map((w, k) => ({ w: w.w, s: w.t, e: l.words![k + 1]?.t ?? Math.min(next - 80, w.t + 900) }));
    } else {
      const wt = toks.map((w) => Math.max(1, w.replace(/[^\p{L}\p{N}]/gu, '').length) + 1.5);
      const sum = wt.reduce((a, b) => a + b, 0); let acc = 0;
      words = toks.map((w, k) => { const s = l.t + ((end - l.t) * acc) / sum; acc += wt[k]; return { w, s, e: l.t + ((end - l.t) * acc) / sum }; });
    }
    out.push({ kind: 'line', t: l.t, end: Math.max(end, words[words.length - 1]?.e ?? end), text, words, src: i });
    if (next - end > 6000 && L[i + 1]) out.push({ kind: 'dots', t: end + 500, end: next - 250, text: '', words: [], src: -1 });
  });
  return out;
}

/** Smooth playback position: player updates arrive ~4–5×/s, we extrapolate between them. */
function useClock() {
  const ref = useRef({ pos: usePlayer.getState().position, at: performance.now(), playing: usePlayer.getState().playing });
  useEffect(() => usePlayer.subscribe((s, p) => {
    if (s.position !== p.position || s.playing !== p.playing) ref.current = { pos: s.position, at: performance.now(), playing: s.playing && !s.buffering };
  }), []);
  return () => { const r = ref.current; return r.playing ? r.pos + Math.min(1500, performance.now() - r.at) : r.pos; };
}

function Stage({ rows, size, credit, trackId }: { rows: Row[]; size: Size; credit: boolean; trackId: string }) {
  const now = useClock();
  const seek = usePlayer((s) => s.seek);
  const [active, setActive] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const manualUntil = useRef(0);
  const offset = useRef(0);
  const [, force] = useState(0);

  // the frame loop: which row is current + fill of its words (written straight to the DOM — no re-render per frame)
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const t = now();
      let a = -1; for (let i = 0; i < rows.length; i++) { if (rows[i].t <= t + 120) a = i; else break; }
      setActive((x) => (x === a ? x : a));
      const el = inner.current?.querySelector<HTMLElement>(`[data-r="${a}"]`);
      if (el && a >= 0) {
        const r = rows[a];
        if (r.kind === 'line') el.querySelectorAll<HTMLElement>('[data-w]').forEach((w, k) => {
          const wd = r.words[k]; const p = Math.max(0, Math.min(1, (t - wd.s) / Math.max(80, wd.e - wd.s)));
          w.style.setProperty('--p', String(p));
        });
        else { const p = Math.max(0, Math.min(1, (t - r.t) / Math.max(1, r.end - r.t))); el.style.setProperty('--p', String(p)); }
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  // keep the current line at ~36% of the height (springy transform), unless the user is scrolling by hand
  const place = () => {
    if (!box.current || !inner.current || Date.now() < manualUntil.current) return;
    const el = inner.current.querySelector<HTMLElement>(`[data-r="${Math.max(0, active)}"]`);
    if (!el) return;
    offset.current = el.offsetTop - box.current.clientHeight * 0.36;
    inner.current.style.transition = 'transform .75s cubic-bezier(.22,1,.36,1)';
    inner.current.style.transform = `translate3d(0, ${-offset.current}px, 0)`;
  };
  useLayoutEffect(place, [active, size]); // eslint-disable-line react-hooks/exhaustive-deps
  // tell the live widgets what's being sung
  useEffect(() => { const r = rows[active]; useLyricNow.getState().set(trackId, r?.kind === 'line' ? r.text : '', active); }, [active, rows, trackId]);
  useEffect(() => () => useLyricNow.getState().clear(), []);
  useEffect(() => { const o = new ResizeObserver(() => place()); if (box.current) o.observe(box.current); return () => o.disconnect(); }); // eslint-disable-line react-hooks/exhaustive-deps

  const manual = (dy: number) => {
    if (!inner.current || !box.current) return;
    manualUntil.current = Date.now() + 2500;
    const max = inner.current.scrollHeight - box.current.clientHeight * 0.4;
    offset.current = Math.max(-box.current.clientHeight * 0.3, Math.min(max, offset.current + dy));
    inner.current.style.transition = 'transform .12s linear';
    inner.current.style.transform = `translate3d(0, ${-offset.current}px, 0)`;
    clearTimeout((manual as any).t); (manual as any).t = setTimeout(() => { manualUntil.current = 0; place(); force((x) => x + 1); }, 2600);
  };
  const touchY = useRef<number | null>(null);

  return (
    <div ref={box} className="lyrics-mask relative h-full overflow-hidden"
      onWheel={(e) => manual(e.deltaY)}
      onTouchStart={(e) => { touchY.current = e.touches[0].clientY; }}
      onTouchMove={(e) => { if (touchY.current === null) return; const y = e.touches[0].clientY; manual(touchY.current - y); touchY.current = y; }}
      onTouchEnd={() => { touchY.current = null; }}>
      <div ref={inner} className="pr-6 will-change-transform" style={{ paddingBottom: '60%' }}>
        {rows.map((r, i) => <RowView key={i} r={r} i={i} active={active} size={size} onSeek={() => { manualUntil.current = 0; seek(r.kind === 'dots' ? r.t : Math.max(0, r.t - 150)); }} />)}
        {credit && <p className="mt-4 text-xs text-fog-500">Текст: LRCLIB</p>}
      </div>
    </div>
  );
}

const RowView = memo(function RowView({ r, i, active, size, onSeek }: { r: Row; i: number; active: number; size: Size; onSeek: () => void }) {
  const d = i - active; const cur = d === 0; const past = d < 0;
  const keys = useMemo(() => (r.kind === 'line' ? keyWords(r.text) : new Map<number, string>()), [r]);
  if (r.kind === 'dots') {
    return (
      <button data-r={i} onClick={onSeek} className={clsx('lyr-dots mb-7 flex h-10 items-center gap-3 origin-left transition-all duration-700', cur ? 'opacity-100 scale-100' : 'opacity-0 scale-75 h-0 mb-0')} aria-label="Проигрыш">
        {[0, 1, 2].map((k) => <span key={k} className="lyr-dot" style={{ ['--k' as any]: k }} />)}
      </button>
    );
  }
  return (
    <button data-r={i} onClick={onSeek}
      className={clsx('lyr-line mb-7 block w-full origin-left text-left font-sans font-extrabold leading-[1.22] tracking-[-0.015em] transition-[transform,opacity,filter] duration-700 ease-out', SIZE[size],
        cur ? 'lyr-cur scale-100 opacity-100' : past ? 'scale-[.96] opacity-40' : 'scale-[.96] opacity-[.55]')}
      style={{ filter: cur ? 'drop-shadow(0 0 22px rgba(255,255,255,.22))' : `blur(${Math.min(3, Math.abs(d) * (past ? 0.5 : 0.75))}px)` }}>
      {cur ? r.words.map((w, k) => <span key={k} data-w className={clsx('lyr-w', keys.has(k) && 'lyr-key')} style={keys.has(k) ? ({ ['--kc' as any]: keys.get(k) }) : undefined}>{w.w}{k < r.words.length - 1 ? ' ' : ''}</span>)
        : <span className={past ? 'text-white/70' : 'text-white/50'}>{r.text}</span>}
    </button>
  );
});

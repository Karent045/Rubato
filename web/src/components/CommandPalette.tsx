'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { clsx } from 'clsx';
import { create } from 'zustand';
import { ArrowDownToLine, BarChart3, Clock, CornerDownLeft, Disc3, Gamepad2, Heart, Home, Library, Mic2, Palette, Play, Radio, Search, Sparkles, Trophy, Upload, User, Users, Waves } from 'lucide-react';
import { useApi } from '@/lib/api';
import { usePlayer } from '@/store/player';
import { startWave } from '@/lib/wave';
import { useNav } from './VLink';
import { Cover } from './ui';
import type { Mood, Playlist, Track } from '@/lib/types';

/** Ctrl/⌘+K anywhere on a computer: jump to any page, vibe, track, artist or playlist from one box. */
export const usePalette = create<{ open: boolean; n: number; set: (v: boolean) => void }>((set) => ({ open: false, n: 0, set: (open) => set((s) => ({ open, n: open && !s.open ? s.n + 1 : s.n })) }));

type Item = { id: string; group: string; title: string; sub?: string; icon?: React.ReactNode; cover?: string | null; seed?: string; run: () => void };

const PAGES: [string, string, React.ElementType, string?][] = [
  ['/', 'Главная', Home], ['/search', 'Поиск', Search], ['/catalog', 'Каталог', Radio], ['/library', 'Моя музыка', Library],
  ['/playlists', 'Плей-листы', Disc3], ['/favorites', 'Любимые треки', Heart], ['/history', 'История', Clock], ['/recent', 'Недавно добавленные', Sparkles],
  ['/stats', 'Статистика', BarChart3], ['/room/new', 'Слушать вместе', Users], ['/game', 'Угадай мелодию', Gamepad2], ['/import', 'Перенос из Spotify', ArrowDownToLine],
  ['/achievements', 'Достижения', Trophy], ['/appearance', 'Оформление', Palette], ['/upload', 'Добавить музыку', Upload], ['/profile', 'Профиль', User], ['/wrapped', 'Мои итоги', Sparkles],
];

interface Result { tracks: Track[]; artists: { name: string; tracks: number; cover_url: string | null }[]; playlists: Playlist[] }

export function CommandPalette() {
  const open = usePalette((s) => s.open);
  const set = usePalette((s) => s.set);
  const n = usePalette((s) => s.n);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K' || e.key === 'л' || e.key === 'Л')) { e.preventDefault(); set(!usePalette.getState().open); }
      else if (e.key === 'Escape' && usePalette.getState().open) set(false);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [set]);
  return <AnimatePresence>{open && <Panel key={n} close={() => set(false)} />}</AnimatePresence>;
}

function Panel({ close }: { close: () => void }) {
  const nav = useNav();
  const [q, setQ] = useState(''); const [dq, setDq] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 200); return () => clearTimeout(t); }, [q]);
  useEffect(() => { input.current?.focus(); }, []);
  const { data: moods } = useApi<Mood[]>('/api/moods');
  const { data: res, loading } = useApi<Result>(dq.length >= 2 ? `/api/search?q=${encodeURIComponent(dq)}` : null);
  const go = (to: string) => { close(); nav.push(to); };

  const items = useMemo<Item[]>(() => {
    const s = q.trim().toLowerCase();
    const has = (t: string) => !s || t.toLowerCase().includes(s);
    const out: Item[] = [];
    if (!s || 'моя волна'.includes(s) || 'wave'.includes(s)) out.push({ id: 'wave', group: 'Действия', title: 'Включить «Мою волну»', sub: 'Бесконечный поток под ваш вкус', icon: <Waves className="h-5 w-5" />, run: () => { close(); startWave(); } });
    const cur = usePlayer.getState().queue[usePlayer.getState().index];
    if (cur && (!s || 'текст'.includes(s) || 'lyrics'.includes(s))) out.push({ id: 'lyr', group: 'Действия', title: 'Текст песни', sub: `${cur.title} — ${cur.artist}`, icon: <Mic2 className="h-5 w-5" />, run: () => { close(); usePlayer.getState().setPanel('lyrics'); usePlayer.getState().setFull(true); } });
    for (const m of moods ?? []) if (has(m.title) || has(m.subtitle ?? '')) out.push({ id: `v-${m.id}`, group: 'Вайбы', title: `${m.emoji ?? ''} ${m.title}`.trim(), sub: m.subtitle, icon: <span className="grid h-full w-full place-items-center rounded-xl text-lg" style={{ background: `linear-gradient(135deg, ${m.colors[0]}, ${m.colors[1]})` }}>{m.emoji}</span>, run: () => { close(); startWave(m.id, `${m.emoji ?? ''} ${m.title}`.trim()); } });
    for (const [href, title, Icon] of PAGES) if (has(title)) out.push({ id: `p-${href}`, group: 'Разделы', title, icon: <Icon className="h-5 w-5" />, run: () => go(href) });
    if (res && dq.length >= 2) {
      res.tracks.slice(0, 6).forEach((t, i) => out.push({ id: `t-${t.id}`, group: 'Треки', title: t.title, sub: t.artist, cover: t.cover_url, seed: t.id, run: () => { close(); usePlayer.getState().playTracks(res.tracks, i, { type: 'search', title: dq }); } }));
      res.artists.slice(0, 4).forEach((a) => out.push({ id: `a-${a.name}`, group: 'Исполнители', title: a.name, sub: `${a.tracks} тр.`, cover: a.cover_url, seed: a.name, run: () => go(`/artist/${encodeURIComponent(a.name)}`) }));
      res.playlists.slice(0, 4).forEach((p) => out.push({ id: `pl-${p.id}`, group: 'Плей-листы', title: p.title, cover: p.cover_url ?? p.mini_covers?.[0], seed: p.id, run: () => go(`/playlist/${p.id}`) }));
    }
    if (s.length >= 2) out.push({ id: 'all', group: 'Поиск', title: `Искать «${q.trim()}» везде`, icon: <Search className="h-5 w-5" />, run: () => go(`/search?q=${encodeURIComponent(q.trim())}`) });
    return out;
  }, [q, dq, moods, res]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setSel(0), [q, res]);
  useEffect(() => { list.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: 'nearest' }); }, [sel]);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((v) => Math.min(items.length - 1, v + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((v) => Math.max(0, v - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); items[sel]?.run(); }
  };

  let lastGroup = '';
  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center px-4 pt-[12vh]">
      <motion.div className="absolute inset-0 bg-black/55 backdrop-blur-md" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
      <motion.div role="dialog" aria-label="Быстрый переход" className="relative w-full max-w-[640px] overflow-hidden rounded-[26px] glass-strong shadow-[0_40px_120px_-20px_rgba(0,0,0,.8),0_0_0_1px_rgba(255,77,109,.12)]"
        initial={{ opacity: 0, y: -16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10, scale: 0.97 }} transition={{ type: 'spring', stiffness: 420, damping: 32 }}>
        <div className="flex items-center gap-3 border-b border-white/[0.07] px-5">
          <Search className="h-5 w-5 shrink-0 text-ember" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} placeholder="Куда пойдём? Трек, вайб, раздел…" className="h-16 flex-1 bg-transparent text-lg outline-none placeholder:text-fog-500" />
          {loading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-ember border-t-transparent" />}
          <kbd className="rounded-md border border-white/10 px-1.5 py-0.5 text-[11px] text-fog-500">Esc</kbd>
        </div>
        <div ref={list} className="max-h-[56vh] overflow-y-auto p-2 no-scrollbar">
          {!items.length && <div className="px-4 py-10 text-center text-sm text-fog">Ничего не нашлось</div>}
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? (lastGroup = it.group) : null;
            return (
              <div key={it.id}>
                {head && <div className="label px-3 pb-1.5 pt-3">{head}</div>}
                <button data-i={i} onMouseMove={() => setSel(i)} onClick={it.run} data-no-ripple
                  className={clsx('relative flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left', i === sel ? 'text-snow' : 'text-fog-300')}>
                  {i === sel && <motion.span layoutId="pal-sel" className="absolute inset-0 -z-10 rounded-2xl bg-white/[0.07] ring-1 ring-ember/25" transition={{ type: 'spring', stiffness: 600, damping: 40 }} />}
                  <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-white/[0.05]">
                    {it.icon ?? <Cover src={it.cover} seed={it.seed ?? it.id} className="h-10 w-10" rounded="rounded-xl" />}
                  </span>
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{it.title}</span>{it.sub && <span className="block truncate text-xs text-fog">{it.sub}</span>}</span>
                  {i === sel && (it.group === 'Треки' ? <Play className="h-4 w-4 fill-current text-ember" /> : <CornerDownLeft className="h-4 w-4 text-fog-500" />)}
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-4 border-t border-white/[0.07] px-5 py-2.5 text-[11px] text-fog-500">
          <span><kbd className="font-sans">↑↓</kbd> выбрать</span><span><kbd className="font-sans">Enter</kbd> открыть</span><span className="ml-auto">Rubato · Ctrl+K</span>
        </div>
      </motion.div>
    </div>
  );
}

'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from '@/components/VLink';
import { AnimatePresence, motion } from 'framer-motion';
import { clsx } from 'clsx';
import { Check, ChevronRight, FileUp, Library, Link as LinkIcon, ListMusic, Play, RefreshCw, Search, X } from 'lucide-react';
import { api, invalidate, useApi } from '@/lib/api';
import { toast, toastError } from '@/store/ui';
import { usePlayer } from '@/store/player';
import { haptic } from '@/lib/telegram';
import { Cover, Segmented, Spinner, Toggle } from './ui';
import type { Track } from '@/lib/types';

interface Item { idx: number; title: string; artists: string[]; album: string | null; state: 'pending' | 'found' | 'missing'; via: string | null; match: 'original' | 'reupload' | 'version' | null; track: Track | null }
interface Imp {
  id: string; status: 'reading' | 'matching' | 'done' | 'error'; kind: string; source: string; name: string; owner: string | null; image: string | null; error: string | null; error_code: string | null;
  total: number; done: number; found: number; missing: number; in_library: number; to_library: boolean; playlist_id: string | null; running: boolean; created_at: string; items?: Item[];
}
type Cand = { via: string; score: number; match: string; track_id: string | null; sc_id: string | null; title: string; artist: string; duration_ms: number | null; cover: string | null; preview: boolean };

const SPOTIFY = '#1ed760';
const MATCH: Record<string, [string, string]> = { original: ['Оригинал', 'bg-emerald-400/15 text-emerald-300'], reupload: ['Перезалив', 'bg-amber-300/15 text-amber-200'], version: ['Другая версия', 'bg-ember/20 text-ember-200'] };
const VIA: Record<string, string> = { rubato: 'Rubato', soundcloud: 'SoundCloud', jamendo: 'Jamendo', manual: 'выбрано вручную' };
const artistsOf = (i: Pick<Item, 'artists'>) => i.artists.join(', ');

export function MusicImport() {
  const [id, setId] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<{ name: string; image: string | null } | null>(null);
  useEffect(() => { const q = new URLSearchParams(location.search).get('id'); if (q && /^[A-Za-z0-9]{6,20}$/.test(q)) setId(q); }, []);
  const open = (x: string | null) => { setId(x); const u = new URL(location.href); if (x) u.searchParams.set('id', x); else u.searchParams.delete('id'); history.replaceState(null, '', u); };
  return (
    <AnimatePresence mode="wait">
      {id ? <motion.div key={id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}><Progress id={id} onNew={(p) => { setPrefill(p ?? null); open(null); }} /></motion.div>
        : <motion.div key="form" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}><StartForm onStarted={(x) => { setPrefill(null); open(x); }} prefill={prefill} /></motion.div>}
    </AnimatePresence>
  );
}

// ---------- start ----------
function StartForm({ onStarted, prefill }: { onStarted: (id: string) => void; prefill: { name: string; image: string | null } | null }) {
  const [mode, setMode] = useState<'link' | 'list' | 'file'>(prefill ? 'list' : 'link');
  const [link, setLink] = useState(''); const [text, setText] = useState('');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [toLib, setToLib] = useState(true);
  const [busy, setBusy] = useState(false);
  const [choose, setChoose] = useState<{ index: number; name: string; total: number }[] | null>(null);
  const { data: hist } = useApi<{ imports: Imp[] }>('/api/imports');
  const fileRef = useRef<HTMLInputElement>(null);

  const send = async (pick?: number) => {
    setBusy(true);
    try {
      const body = mode === 'link' ? { url: link.trim() } : mode === 'list' ? { text } : { text: file!.text, filename: file!.name };
      const r = await api<Imp & { choose?: { index: number; name: string; total: number }[] }>('/api/imports', { body: { ...body, pick, to_library: toLib, ...(prefill && mode !== 'link' ? { name: prefill.name } : {}) } });
      if (r.choose) { setChoose(r.choose); return; }
      setChoose(null); haptic('medium'); onStarted(r.id);
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const readFile = (f: File) => {
    if (f.size > 8 * 1024 * 1024) return toast('Файл больше 8 МБ — экспортируйте один плейлист', 'error');
    const r = new FileReader(); r.onload = () => setFile({ name: f.name, text: String(r.result ?? '') }); r.readAsText(f);
  };
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).length;
  const ready = mode === 'link' ? /spotify/i.test(link) : mode === 'list' ? lines > 0 : !!file;

  return (
    <div className="space-y-5">
      <section className="relative overflow-hidden rounded-[30px] bg-[radial-gradient(120%_140%_at_0%_0%,rgba(30,215,96,.28)_0%,rgba(18,40,28,.6)_40%,rgba(10,6,8,.9)_100%)] p-5 ring-1 ring-white/[0.06] sm:p-7">
        <div className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full bg-[#1ed760]/20 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <span className="grid h-12 w-12 place-items-center rounded-2xl text-ink" style={{ background: SPOTIFY }}><ListMusic className="h-6 w-6" /></span>
          <div><h2 className="font-display text-xl font-bold leading-tight sm:text-2xl">Перенести музыку из Spotify</h2>
            <p className="text-sm text-fog-300">Найдём те же песни и соберём их в плей-лист — в том же порядке</p></div>
        </div>
        {prefill && mode !== 'link' && (
          <div className="relative mt-4 flex items-center gap-3 rounded-2xl bg-white/[0.06] p-3">
            <Cover src={prefill.image} seed={prefill.name} className="h-11 w-11" rounded="rounded-xl" />
            <div className="min-w-0 text-sm"><div className="truncate font-semibold">{prefill.name}</div><div className="text-xs text-fog">Вставьте треки этого плейлиста — название и порядок сохранятся</div></div>
          </div>
        )}
        <div className="relative mt-5"><Segmented value={mode} onChange={setMode} options={[{ value: 'link', label: 'Ссылка' }, { value: 'list', label: 'Список' }, { value: 'file', label: 'Файл' }]} /></div>
        <div className="relative mt-4">
          {mode === 'link' && (
            <div className="space-y-2">
              <div className="relative"><LinkIcon className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-fog-500" />
                <input className="input pl-11" inputMode="url" placeholder="https://open.spotify.com/playlist/…" value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ready && send()} aria-label="Ссылка Spotify" /></div>
              <p className="text-xs text-fog">Трек, альбом или плейлист. Если Spotify не откроет плейлист приложению — перенесите его списком или файлом.</p>
            </div>
          )}
          {mode === 'list' && (
            <div className="space-y-2">
              <textarea value={text} onChange={(e) => setText(e.target.value)} rows={7} className="input min-h-[150px] w-full resize-y py-3 leading-relaxed" aria-label="Список треков"
                placeholder={'Вставьте треки из Spotify или строки:\nMiyagi & Andy Panda — Kosandra\nСкриптонит — Положение'} />
              <ol className="list-decimal space-y-0.5 pl-5 text-xs text-fog">
                <li>Откройте плейлист в Spotify на компьютере, кликните по любому треку.</li>
                <li><b>Ctrl+A</b> (на Mac ⌘A) — выделить все, <b>Ctrl+C</b> — скопировать, вставить сюда.</li>
              </ol>
            </div>
          )}
          {mode === 'file' && (
            <div className="space-y-3">
              <input ref={fileRef} type="file" accept=".csv,.tsv,.json,.txt,text/csv,application/json,text/plain" className="hidden" onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])} />
              <button onClick={() => fileRef.current?.click()} className={clsx('flex w-full items-center gap-3 rounded-2xl border border-dashed p-4 text-left transition', file ? 'border-[#1ed760]/60 bg-[#1ed760]/10' : 'border-white/20 hover:bg-white/[0.04]')}>
                <FileUp className="h-6 w-6 shrink-0" style={{ color: SPOTIFY }} />
                <span className="min-w-0"><span className="block truncate font-semibold">{file ? file.name : 'Выбрать файл'}</span><span className="block text-xs text-fog">CSV, JSON или TXT, до 8 МБ</span></span>
              </button>
              <div className="grid gap-2 text-xs text-fog sm:grid-cols-2">
                <div className="rounded-2xl bg-white/[0.04] p-3"><b className="text-white">Exportify</b> — exportify.net → войти через Spotify → «Export» у нужного плейлиста → CSV.</div>
                <div className="rounded-2xl bg-white/[0.04] p-3"><b className="text-white">Данные аккаунта</b> — spotify.com → Аккаунт → Конфиденциальность → «Скачать данные». Нужен Playlist1.json или YourLibrary.json.</div>
              </div>
            </div>
          )}
        </div>
        <div className="relative mt-2 text-sm"><Toggle checked={toLib} onChange={setToLib} label="Сразу добавить найденное в медиатеку" /></div>
        <motion.button whileTap={{ scale: 0.97 }} disabled={!ready || busy} onClick={() => send()} className="relative mt-4 flex h-13 w-full items-center justify-center gap-2 rounded-full py-3.5 font-display text-base font-bold text-ink disabled:opacity-50" style={{ background: SPOTIFY }}>
          {busy ? <Spinner className="h-5 w-5 text-ink" /> : mode === 'list' && lines > 1 ? `Перенести ${lines} треков` : 'Перенести'}
        </motion.button>
      </section>

      <AnimatePresence>{choose && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[80] grid place-items-end bg-black/60 sm:place-items-center" onClick={() => setChoose(null)}>
          <motion.div initial={{ y: 40 }} animate={{ y: 0 }} exit={{ y: 40 }} onClick={(e) => e.stopPropagation()} className="max-h-[80vh] w-full overflow-y-auto rounded-t-[28px] bg-ink-800 p-5 sm:max-w-md sm:rounded-[28px]">
            <div className="mb-3 flex items-center justify-between"><h3 className="font-display text-lg font-bold">Какой плейлист перенести?</h3><button onClick={() => setChoose(null)} className="btn-icon h-9 w-9"><X className="h-4 w-4" /></button></div>
            <div className="space-y-1.5">{choose.map((c) => (
              <button key={c.index} disabled={busy} onClick={() => send(c.index)} className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] p-3 text-left hover:bg-white/[0.08]">
                <ListMusic className="h-5 w-5 shrink-0" style={{ color: SPOTIFY }} /><span className="min-w-0 flex-1 truncate font-semibold">{c.name}</span><span className="text-sm text-fog">{c.total}</span><ChevronRight className="h-4 w-4 text-fog" />
              </button>))}</div>
          </motion.div>
        </motion.div>
      )}</AnimatePresence>

      {!!hist?.imports.length && (
        <section className="glass rounded-[28px] p-4">
          <h3 className="h-section mb-2 px-1">Прошлые переносы</h3>
          <div className="space-y-1">{hist.imports.map((h) => (
            <button key={h.id} onClick={() => onStarted(h.id)} className="flex w-full items-center gap-3 rounded-2xl p-2 text-left hover:bg-white/[0.05]">
              <Cover src={h.image} seed={h.id} className="h-11 w-11" rounded="rounded-xl" />
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{h.name || 'Из Spotify'}</span>
                <span className="block text-xs text-fog">{h.status === 'error' ? 'Ошибка' : h.status === 'done' ? `Найдено ${h.found} из ${h.total}` : `Идёт перенос… ${h.done}/${h.total}`} · {new Date(h.created_at).toLocaleDateString('ru-RU')}</span></span>
              <ChevronRight className="h-4 w-4 text-fog" />
            </button>))}</div>
        </section>
      )}
    </div>
  );
}

// ---------- progress & results ----------
function Progress({ id, onNew }: { id: string; onNew: (prefill?: { name: string; image: string | null }) => void }) {
  const [d, setD] = useState<Imp | null>(null);
  const [tab, setTab] = useState<'all' | 'found' | 'missing'>('all');
  const [pickIdx, setPickIdx] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const live = !d || d.status === 'reading' || d.status === 'matching';
  const wasLive = useRef(false);
  useEffect(() => {
    let stop = false; let t: any;
    const tick = async () => {
      try { const x = await api<Imp>(`/api/imports/${id}`); if (stop) return; setD(x);
        if (x.status === 'done' && wasLive.current) { haptic('success'); invalidate('/api/playlists'); invalidate('/api/library'); invalidate('/api/imports'); }
        wasLive.current = x.status === 'reading' || x.status === 'matching';
        if (wasLive.current) t = setTimeout(tick, 1100);
      } catch (e) { if (!stop) { toastError(e); onNew(); } }
    };
    tick();
    return () => { stop = true; clearTimeout(t); };
  }, [id, live ? 'live' : 'idle']); // eslint-disable-line react-hooks/exhaustive-deps

  const items = d?.items ?? [];
  const shown = useMemo(() => items.filter((i) => tab === 'all' || i.state === tab), [items, tab]);
  const playable = useMemo(() => items.filter((i) => i.track).map((i) => i.track!) as Track[], [items]);
  const current = items.find((i) => i.state === 'pending');
  const pct = d?.total ? Math.round((d.done / d.total) * 100) : 0;

  const act = async (name: string, fn: () => Promise<Imp | (Imp & { added: number })>) => {
    setBusy(name);
    try { const r = await fn(); setD((x) => ({ ...(x as Imp), ...r, items: r.items ?? x?.items })); if (name === 'retry') wasLive.current = true; }
    catch (e) { toastError(e); } finally { setBusy(null); }
  };
  if (!d) return <div className="grid place-items-center py-24"><Spinner className="h-8 w-8" /></div>;

  return (
    <div className="space-y-5">
      <section className="relative overflow-hidden rounded-[30px] bg-[radial-gradient(120%_140%_at_100%_0%,rgba(30,215,96,.22)_0%,rgba(18,30,24,.65)_45%,rgba(10,6,8,.92)_100%)] p-5 ring-1 ring-white/[0.06] sm:p-7">
        <div className="flex items-center gap-4">
          <div className={clsx('relative h-24 w-24 shrink-0 transition-[margin] sm:h-28 sm:w-28', live && 'mr-6')}>
            {live && <div className="game-disc absolute -right-5 top-1 h-[88%] w-[88%] rounded-full bg-[repeating-radial-gradient(circle_at_center,#0f1712_0_2px,#1a2a20_2px_4px)] shadow-[0_0_30px_rgba(30,215,96,.35)]"><div className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: SPOTIFY }} /></div>}
            <Cover src={d.image ?? playable[0]?.cover_url} seed={d.id} className="relative h-full w-full shadow-xl" rounded="rounded-2xl" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold uppercase tracking-wider" style={{ color: SPOTIFY }}>
              {d.status === 'reading' ? 'Читаю Spotify…' : d.status === 'matching' ? (d.kind === 'track' ? 'Ищу песню…' : 'Импорт плейлиста…') : d.status === 'error' ? 'Не получилось' : 'Готово'}
            </div>
            <h2 className="mt-1 line-clamp-2 font-display text-2xl font-bold leading-tight">{d.name || 'Из Spotify'}</h2>
            {d.owner && <div className="truncate text-sm text-fog">{d.owner}</div>}
          </div>
        </div>

        {d.status === 'error' ? (
          <div className="mt-5 space-y-3">
            <p className="rounded-2xl bg-white/[0.06] p-4 text-sm leading-relaxed">{d.error}</p>
            <button onClick={() => onNew(d.name ? { name: d.name, image: d.image } : undefined)} className="btn-primary h-12 w-full">Перенести списком или файлом</button>
          </div>
        ) : (
          <>
            <div className="mt-5 grid grid-cols-3 gap-2 text-center">
              <Stat value={`${d.found}`} sub={`из ${d.total || '…'}`} label="найдено" accent />
              <Stat value={`${d.in_library}`} label="в медиатеке" />
              <Stat value={`${d.missing}`} label="не найдено" />
            </div>
            <div className="relative mt-4 h-2.5 overflow-hidden rounded-full bg-white/[0.08]">
              <motion.div animate={{ width: `${d.status === 'done' ? 100 : pct}%` }} transition={{ ease: 'easeOut' }} className="h-full rounded-full" style={{ background: `linear-gradient(90deg, ${SPOTIFY}, #ff4d6d)` }} />
              {live && <span className="shine absolute inset-0" />}
            </div>
            <div className="mt-2 flex h-5 items-center gap-2 text-xs text-fog">
              {live ? <><span className="flex h-3 items-end gap-0.5">{[0, 1, 2].map((k) => <span key={k} className="game-bar w-1 rounded-full" style={{ background: SPOTIFY, animationDelay: `${k * 0.15}s` }} />)}</span>
                <span className="truncate">{current ? `Ищу: ${artistsOf(current) ? `${artistsOf(current)} — ` : ''}${current.title}` : 'Собираю плей-лист…'}</span><span className="ml-auto tabular-nums">{pct}%</span></>
                : <span>{d.found ? `Перенесено ${d.found} из ${d.total}` : 'Ничего не нашлось'}</span>}
            </div>
            {d.status === 'done' && (
              <div className="mt-5 grid gap-2 sm:grid-cols-2">
                {d.playlist_id && <Link href={`/playlist/${d.playlist_id}`} className="btn-primary h-12"><Play className="h-4 w-4 fill-current" />Открыть плей-лист</Link>}
                {!d.playlist_id && playable[0] && <button onClick={() => usePlayer.getState().playTracks(playable, 0, { type: 'home', title: d.name })} className="btn-primary h-12"><Play className="h-4 w-4 fill-current" />Слушать</button>}
                {d.missing > 0 && <button disabled={!!busy} onClick={() => act('retry', () => api(`/api/imports/${d.id}/retry`, { method: 'POST' }))} className="btn-ghost h-12">{busy === 'retry' ? <Spinner className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}Искать ненайденные ({d.missing})</button>}
                {d.found > 0 && (d.in_library >= d.found
                  ? <div className="flex h-12 items-center justify-center gap-2 rounded-full bg-white/[0.05] text-sm text-fog"><Check className="h-4 w-4 text-emerald-300" />Всё найденное в медиатеке</div>
                  : <button disabled={!!busy} onClick={() => act('lib', async () => { const r = await api<Imp & { added: number }>(`/api/imports/${d.id}/library`, { method: 'POST' }); toast(`Добавлено в медиатеку: ${r.added}`); invalidate('/api/library'); return r; })} className="btn-ghost h-12">{busy === 'lib' ? <Spinner className="h-4 w-4" /> : <Library className="h-4 w-4" />}Добавить всё в медиатеку</button>)}
                <button onClick={() => onNew()} className="btn-ghost h-12">Новый перенос</button>
              </div>
            )}
          </>
        )}
      </section>

      {items.length > 0 && (
        <section className="glass rounded-[28px] p-3 sm:p-4">
          <div className="mb-2 px-1"><Segmented value={tab} onChange={setTab} options={[{ value: 'all', label: `Все ${items.length}` }, { value: 'found', label: `Найдено ${d.found}` }, { value: 'missing', label: `Нет ${d.missing}` }]} /></div>
          <div className="divide-y divide-white/[0.04]">
            {shown.map((i) => (
              <motion.div layout="position" key={i.idx} className="flex items-center gap-3 px-1 py-2">
                <span className="w-7 shrink-0 text-right text-xs tabular-nums text-fog-500">{i.idx + 1}</span>
                {i.state === 'found' && i.track ? (
                  <button onClick={() => usePlayer.getState().playTracks(playable, playable.findIndex((t) => t.id === i.track!.id), { type: 'home', title: d.name })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <Cover src={i.track.cover_url} seed={i.track.id} className="h-11 w-11" rounded="rounded-xl" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{i.title || i.track.title}</span>
                      <span className="flex items-center gap-1.5 truncate text-xs text-fog">
                        {i.match && <span className={clsx('shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold', MATCH[i.match][1])}>{MATCH[i.match][0]}</span>}
                        <span className="truncate">{artistsOf(i) || i.track.artist}{i.via ? ` · ${VIA[i.via] ?? i.via}` : ''}</span>
                      </span>
                    </span>
                  </button>
                ) : (
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className={clsx('grid h-11 w-11 shrink-0 place-items-center rounded-xl', i.state === 'pending' ? 'bg-white/[0.05]' : 'bg-ember/10')}>
                      {i.state === 'pending' ? (live ? <Spinner className="h-4 w-4" /> : <span className="text-fog">·</span>) : <X className="h-4 w-4 text-ember-200" />}
                    </span>
                    <span className="min-w-0 flex-1"><span className={clsx('block truncate font-semibold', i.state === 'missing' && 'text-fog-300')}>{i.title || '…'}</span>
                      <span className="block truncate text-xs text-fog">{artistsOf(i)}{i.state === 'missing' ? ' · не найдено' : ''}</span></span>
                  </div>
                )}
                {d.status === 'done' && i.title && (i.state === 'missing' || i.match === 'version'
                  ? <button onClick={() => setPickIdx(i.idx)} className="btn-ghost h-9 shrink-0 px-3 text-xs"><Search className="h-3.5 w-3.5" />{i.state === 'missing' ? 'Найти' : 'Другой'}</button>
                  : i.state === 'found' && <button onClick={() => setPickIdx(i.idx)} className="btn-icon h-9 w-9 shrink-0 text-fog" aria-label="Выбрать другой вариант"><RefreshCw className="h-3.5 w-3.5" /></button>)}
              </motion.div>
            ))}
            {!shown.length && <p className="py-8 text-center text-sm text-fog">{tab === 'missing' ? 'Всё нашлось 🎉' : 'Пока пусто'}</p>}
          </div>
        </section>
      )}

      <AnimatePresence>{pickIdx !== null && <PickSheet imp={d} idx={pickIdx} onClose={() => setPickIdx(null)} onPicked={(r) => { setD(r); setPickIdx(null); invalidate('/api/playlists'); }} />}</AnimatePresence>
    </div>
  );
}

function Stat({ value, sub, label, accent }: { value: string; sub?: string; label: string; accent?: boolean }) {
  return (
    <div className="rounded-2xl bg-white/[0.06] px-2 py-3">
      <div className="font-display text-2xl font-bold tabular-nums leading-none" style={accent ? { color: SPOTIFY } : undefined}>{value}{sub && <span className="ml-1 text-sm font-semibold text-fog">{sub}</span>}</div>
      <div className="mt-1 text-[11px] text-fog">{label}</div>
    </div>
  );
}

/** Pick the right song by hand (Rubato catalogue + SoundCloud candidates). */
function PickSheet({ imp, idx, onClose, onPicked }: { imp: Imp; idx: number; onClose: () => void; onPicked: (r: Imp) => void }) {
  const { data, loading } = useApi<{ item: { title: string; artists: string[] }; candidates: Cand[] }>(`/api/imports/${imp.id}/items/${idx}/candidates`);
  const [busy, setBusy] = useState<string | null>(null);
  const pick = async (c: Cand) => {
    const key = c.track_id ?? c.sc_id!; setBusy(key);
    try { onPicked(await api<Imp>(`/api/imports/${imp.id}/items/${idx}/pick`, { body: c.track_id ? { track_id: c.track_id } : { sc_id: c.sc_id } })); haptic('success'); toast('Добавлено в плей-лист'); }
    catch (e) { toastError(e); } finally { setBusy(null); }
  };
  const fmt = (ms: number | null) => (ms ? `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}` : '');
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[80] grid place-items-end bg-black/60 sm:place-items-center" onClick={onClose}>
      <motion.div initial={{ y: 60 }} animate={{ y: 0 }} exit={{ y: 60 }} onClick={(e) => e.stopPropagation()} className="max-h-[85vh] w-full overflow-y-auto rounded-t-[28px] bg-ink-800 p-5 pb-8 sm:max-w-lg sm:rounded-[28px]">
        <div className="mb-1 flex items-start justify-between gap-3">
          <div className="min-w-0"><div className="text-xs font-bold uppercase tracking-wider" style={{ color: SPOTIFY }}>Выберите правильный трек</div>
            <div className="truncate font-display text-lg font-bold">{data?.item.title ?? '…'}</div><div className="truncate text-sm text-fog">{data?.item.artists.join(', ')}</div></div>
          <button onClick={onClose} className="btn-icon h-9 w-9 shrink-0"><X className="h-4 w-4" /></button>
        </div>
        <div className="mt-3 space-y-1">
          {loading && <div className="grid place-items-center py-10"><Spinner /></div>}
          {data && !data.candidates.length && <p className="py-8 text-center text-sm text-fog">Ничего похожего не нашлось. Попробуйте <Link href={`/search?q=${encodeURIComponent(`${data.item.artists[0] ?? ''} ${data.item.title}`.trim())}`} className="underline">обычный поиск</Link>.</p>}
          {data?.candidates.map((c) => (
            <div key={(c.track_id ?? c.sc_id)!} className="flex items-center gap-3 rounded-2xl p-2 hover:bg-white/[0.05]">
              <Cover src={c.cover} seed={(c.track_id ?? c.sc_id)!} className="h-11 w-11" rounded="rounded-xl" />
              <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{c.title}</div>
                <div className="flex items-center gap-1.5 truncate text-xs text-fog">
                  <span className={clsx('shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold', MATCH[c.match]?.[1])}>{MATCH[c.match]?.[0]}</span>
                  <span className="truncate">{c.artist}{c.duration_ms ? ` · ${fmt(c.duration_ms)}` : ''}{c.preview ? ' · 30 сек' : ''} · {VIA[c.via] ?? c.via}</span></div></div>
              <button disabled={!!busy} onClick={() => pick(c)} className="btn-ghost h-9 shrink-0 px-3 text-xs">{busy === (c.track_id ?? c.sc_id) ? <Spinner className="h-3.5 w-3.5" /> : 'Выбрать'}</button>
            </div>
          ))}
        </div>
      </motion.div>
    </motion.div>
  );
}

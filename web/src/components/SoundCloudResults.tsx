'use client';
import { useEffect, useRef, useState } from 'react';
import { ListPlus, Loader2, Play, RotateCw } from 'lucide-react';
import { clsx } from 'clsx';
import { api, useApi } from '@/lib/api';
import { usePlayer } from '@/store/player';
import { toastError } from '@/store/ui';
import { Cover, EqBars, SectionHead } from './ui';
import { fmtTime } from '@/lib/format';
import { addToPlaylistQuick } from '@/lib/actions';
import type { Track } from '@/lib/types';

interface ExtResult { sc_id: string; title: string; artist: string; duration_ms: number; artwork: string | null; preview_only: boolean; track_id: string | null }

/**
 * Search results from the wider music catalogue. Shown like any other track list: title, artist,
 * cover, duration, ▶ and "+ в плей-лист". A result becomes a real track on first play/add.
 * `excludeIds` hides tracks already listed in the app's own results (no duplicates).
 */
export function SoundCloudResults({ q, onCount, excludeIds, excludeTitles, title = 'Треки' }: { q: string; onCount?: (n: number) => void; excludeIds?: string[]; excludeTitles?: string[]; title?: string }) {
  const [more, setMore] = useState<ExtResult[]>([]);
  const [moreDone, setMoreDone] = useState(false);
  const { data, loading, error, reload } = useApi<{ enabled: boolean; items: ExtResult[] }>(q ? `/api/soundcloud/search?q=${encodeURIComponent(q)}` : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const picked = useRef(new Map<string, Track>());      // sc_id → resolved track (so a second tap is instant)
  const currentId = usePlayer((s) => s.queue[s.index]?.id);
  const playing = usePlayer((s) => s.playing);
  useEffect(() => { setMore([]); setMoreDone(false); }, [q]);
  const ex = new Set(excludeIds ?? []);
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const exT = new Set((excludeTitles ?? []).map(norm));
  const all = [...(data?.items ?? []), ...more.filter((m) => !data?.items.some((d) => d.sc_id === m.sc_id))];
  // nothing twice: not what the app already listed above (same track or same song title), not repeats among pages
  const seenT = new Set<string>();
  const items = all.filter((r) => { const k = norm(r.title); if ((r.track_id && ex.has(r.track_id)) || exT.has(k) || seenT.has(k)) return false; seenT.add(k); return true; });
  useEffect(() => { if (data) onCount?.(data.enabled ? items.length : 0); }, [data, items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data?.enabled && !loading && !error) return null;

  const resolve = async (r: ExtResult): Promise<Track> => {
    const cached = picked.current.get(r.sc_id); if (cached) return cached;
    const t = r.track_id ? await api<Track>(`/api/tracks/${r.track_id}`).catch(() => null) : null;
    const tr = t ?? await api<Track>('/api/soundcloud/pick', { body: { sc_id: r.sc_id, save: false } });
    picked.current.set(r.sc_id, tr); return tr;
  };
  const play = async (r: ExtResult) => {
    const known = picked.current.get(r.sc_id)?.id ?? r.track_id;
    if (known && known === currentId) { usePlayer.getState().toggle(); return; }
    setBusy(r.sc_id);
    try { const t = await resolve(r); usePlayer.getState().playTracks([t], 0, { type: 'search', title: `Поиск: ${q}` }); }
    catch (e) { toastError(e); } finally { setBusy(null); }
  };
  const add = async (r: ExtResult) => {
    setBusy(r.sc_id + ':a');
    try { await addToPlaylistQuick([await resolve(r)]); } catch (e) { toastError(e); } finally { setBusy(null); }
  };
  const loadMore = async () => {
    setLoadingMore(true);
    try { const r = await api<{ items: ExtResult[] }>(`/api/soundcloud/search?q=${encodeURIComponent(q)}&offset=${all.length}`); setMore((m) => [...m, ...r.items]); if (!r.items.length) setMoreDone(true); }
    catch (e) { toastError(e); } finally { setLoadingMore(false); }
  };

  return (
    <section>
      <SectionHead title={title} />
      {loading && !data ? <div className="glass space-y-1 rounded-[24px] p-1.5">{[0, 1, 2, 3].map((i) => <div key={i} className="flex items-center gap-3 p-2"><div className="h-12 w-12 animate-pulse rounded-xl bg-white/[0.06]" /><div className="flex-1 space-y-2"><div className="h-3 w-2/3 animate-pulse rounded bg-white/[0.06]" /><div className="h-3 w-1/3 animate-pulse rounded bg-white/[0.05]" /></div></div>)}</div>
        : error && !data ? <div className="glass flex items-center justify-between gap-3 rounded-[24px] p-4 text-sm text-fog"><span>Поиск сейчас не отвечает.</span><button onClick={reload} className="btn-ghost h-10"><RotateCw className="h-4 w-4" />Повторить</button></div>
        : !items.length ? <p className="px-1 text-sm text-fog">Больше ничего не нашлось.</p> : (
        <div className="glass divide-y divide-white/[0.05] rounded-[24px] p-1.5">
          {items.map((r) => {
            const tid = picked.current.get(r.sc_id)?.id ?? r.track_id;
            const isCur = !!tid && tid === currentId;
            return (
              <div key={r.sc_id} className={clsx('group flex items-center gap-3 rounded-2xl p-2 transition', isCur ? 'bg-ember/[0.07]' : 'hover:bg-white/[0.04]')}>
                <button onClick={() => play(r)} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Слушать «${r.title}»`}>
                  <span className="relative shrink-0">
                    <Cover src={r.artwork} seed={r.sc_id} className="h-12 w-12" rounded="rounded-xl" />
                    <span className={clsx('absolute inset-0 place-items-center rounded-xl bg-black/50', busy === r.sc_id || isCur ? 'grid' : 'hidden group-hover:grid')}>
                      {busy === r.sc_id ? <Loader2 className="h-5 w-5 animate-spin" /> : isCur ? <EqBars playing={playing} /> : <Play className="h-5 w-5 fill-white" />}
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={clsx('block truncate font-semibold', isCur ? 'text-ember-300' : 'text-snow')}>{r.title}</span>
                    <span className="flex items-center gap-1.5 truncate text-sm text-fog">
                      {r.preview_only && <span className="rounded bg-white/10 px-1.5 text-[10px] font-bold uppercase text-fog-300" title="Правообладатель открыл только отрывок">30 сек</span>}
                      <span className="truncate">{r.artist}</span>
                    </span>
                  </span>
                </button>
                <span className="hidden w-12 text-right text-sm tabular-nums text-fog-500 sm:block">{fmtTime(r.duration_ms)}</span>
                <button onClick={() => add(r)} disabled={!!busy} className="btn-icon h-10 w-10 shrink-0 text-fog" aria-label="Добавить в плей-лист">
                  {busy === r.sc_id + ':a' ? <Loader2 className="h-5 w-5 animate-spin" /> : <ListPlus className="h-5 w-5" />}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {all.length >= 15 && !moreDone && <button onClick={loadMore} disabled={loadingMore} className="btn-ghost mt-3 w-full">{loadingMore ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Показать ещё'}</button>}
    </section>
  );
}

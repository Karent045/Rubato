'use client';
import { useEffect, useState } from 'react';
import { Check, Loader2, Play, Plus } from 'lucide-react';
import { clsx } from 'clsx';
import { api, useApi } from '@/lib/api';
import { usePlayer } from '@/store/player';
import { toast, toastError } from '@/store/ui';
import { Cover, SectionHead } from './ui';
import { fmtTime } from '@/lib/format';
import { haptic } from '@/lib/telegram';
import type { Track } from '@/lib/types';

interface ScResult { sc_id: string; title: string; artist: string; duration_ms: number; artwork: string | null; permalink_url: string; preview_only: boolean; plays: number | null }

/** "SoundCloud" section of search: tracks from all of SoundCloud, played inside the app via the official widget. */
export function SoundCloudResults({ q, onCount }: { q: string; onCount?: (n: number) => void }) {
  const [more, setMore] = useState<ScResult[]>([]);
  const { data, loading, error } = useApi<{ enabled: boolean; items: ScResult[] }>(q ? `/api/soundcloud/search?q=${encodeURIComponent(q)}` : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [loadingMore, setLoadingMore] = useState(false);
  const current = usePlayer((s) => s.queue[s.index]);
  useEffect(() => { if (data) onCount?.(data.enabled ? data.items.length : 0); }, [data, onCount]);
  if (!data?.enabled && !loading) return null;
  const items = [...(data?.items ?? []), ...more.filter((m) => !data?.items.some((d) => d.sc_id === m.sc_id))];

  const pick = async (r: ScResult, save: boolean) => {
    setBusy(r.sc_id + (save ? ':s' : ''));
    try {
      const t = await api<Track>('/api/soundcloud/pick', { body: { sc_id: r.sc_id, save } });
      if (save) { setSaved((s) => new Set(s).add(r.sc_id)); haptic('success'); toast('Добавлено в медиатеку'); }
      else usePlayer.getState().playTracks([t], 0, { type: 'search', title: `SoundCloud: ${q}` });
    } catch (e) { toastError(e); } finally { setBusy(null); }
  };
  const loadMore = async () => {
    setLoadingMore(true);
    try { const r = await api<{ items: ScResult[] }>(`/api/soundcloud/search?q=${encodeURIComponent(q)}&offset=${items.length}`); setMore((m) => [...m, ...r.items]); }
    catch (e) { toastError(e); } finally { setLoadingMore(false); }
  };

  return (
    <section>
      <SectionHead title={<span className="flex items-center gap-2"><ScLogo />SoundCloud</span>} />
      {loading && !data ? <div className="flex items-center gap-2 text-sm text-fog"><Loader2 className="h-4 w-4 animate-spin" />Ищем на SoundCloud…</div>
        : error ? <p className="text-sm text-fog">SoundCloud сейчас не отвечает. Попробуйте позже.</p>
        : !items.length ? <p className="text-sm text-fog">На SoundCloud ничего не нашлось.</p> : (
        <div className="glass divide-y divide-white/[0.05] rounded-[24px] p-1.5">
          {items.map((r) => {
            const playing = current?.embed?.widget_url?.includes(`%2Ftracks%2F${r.sc_id}&`) || current?.embed?.widget_url?.endsWith(`%2Ftracks%2F${r.sc_id}`);
            return (
              <div key={r.sc_id} className={clsx('flex items-center gap-3 rounded-2xl p-2 transition', playing ? 'bg-white/[0.06]' : 'hover:bg-white/[0.04]')}>
                <button onClick={() => pick(r, false)} className="group relative shrink-0" aria-label={`Слушать ${r.title}`}>
                  <Cover src={r.artwork} seed={r.sc_id} className="h-12 w-12" rounded="rounded-xl" />
                  <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/40 opacity-0 transition group-hover:opacity-100 max-sm:opacity-0">
                    {busy === r.sc_id ? <Loader2 className="h-5 w-5 animate-spin" /> : <Play className="h-5 w-5 fill-white" />}
                  </span>
                  {busy === r.sc_id && <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/50 sm:hidden"><Loader2 className="h-5 w-5 animate-spin" /></span>}
                </button>
                <button onClick={() => pick(r, false)} className="min-w-0 flex-1 text-left">
                  <div className={clsx('truncate font-semibold', playing && 'text-ember')}>{r.title}</div>
                  <div className="flex items-center gap-1.5 truncate text-sm text-fog">
                    {r.preview_only && <span className="rounded bg-white/10 px-1.5 text-[10px] font-bold uppercase text-fog">30 сек</span>}
                    <span className="truncate">{r.artist}</span><span className="text-fog-500">· {fmtTime(r.duration_ms)}</span>
                  </div>
                </button>
                <button onClick={() => pick(r, true)} disabled={saved.has(r.sc_id) || !!busy} className="btn-icon h-10 w-10 shrink-0" aria-label="В медиатеку">
                  {busy === r.sc_id + ':s' ? <Loader2 className="h-5 w-5 animate-spin" /> : saved.has(r.sc_id) ? <Check className="h-5 w-5 text-ember" /> : <Plus className="h-5 w-5" />}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {items.length >= 15 && <button onClick={loadMore} disabled={loadingMore} className="btn-ghost mt-3 w-full">{loadingMore ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Ещё с SoundCloud'}</button>}
      <p className="mt-2 text-[11px] text-fog-500">Треки играют через официальный плеер SoundCloud. «30 сек» — правообладатель открыл полную версию только подписчикам SoundCloud Go+.</p>
    </section>
  );
}

function ScLogo() {
  return <svg viewBox="0 0 32 14" className="h-3.5 w-8" fill="#ff5500" aria-hidden><path d="M0 10.5c0 1.4.9 2.5 2 2.5V8c-1.1 0-2 1.1-2 2.5zM3 13h1V7.2H3zm2 0h1V6.4H5zm2 0h1V5.6H7zm2 0h1V4.4H9zm2 0h1V3.4h-1zm2 0h1V2.6h-1zm2 0h11.5a4.5 4.5 0 0 0 0-9c-.6 0-1.1.1-1.6.3A6.5 6.5 0 0 0 15 1.6z" /></svg>;
}

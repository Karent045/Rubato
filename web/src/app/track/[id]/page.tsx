'use client';
import { use, useEffect } from 'react';
import Link from '@/components/VLink';
import { motion } from 'framer-motion';
import { AlertTriangle, Bookmark, Heart, Library, Loader2, MoreHorizontal, Pause, Play, Quote, Share2 } from 'lucide-react';
import { clsx } from 'clsx';
import { useApi } from '@/lib/api';
import { usePlayer } from '@/store/player';
import { useUI } from '@/store/ui';
import { Cover, ErrorBox, PageLoader } from '@/components/ui';
import { toggleFavorite, saveToLibrary } from '@/lib/actions';
import { fmtTime, fmtBytes, VIS_LABEL, timeAgo } from '@/lib/format';
import type { Track } from '@/lib/types';

/** Shared track page: opened from t.me/bot?start=track_ID and from web links. */
export default function TrackPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: t, error, reload, set } = useApi<Track>(`/api/tracks/${id}`);
  const isCurrent = usePlayer((s) => s.queue[s.index]?.id === id);
  const playing = usePlayer((s) => s.playing);
  const open = useUI((s) => s.open);
  const { data: lyrics } = useApi<{ plain: string | null }>(t?.has_lyrics ? `/api/tracks/${id}/lyrics` : null);
  useEffect(() => { if (t?.status !== 'processing') return; const i = setInterval(reload, 2500); return () => clearInterval(i); }, [t?.status, reload]);
  if (error && !t) return <ErrorBox error={error} retry={reload} />;
  if (!t) return <PageLoader />;
  const play = () => {
    if (t.kind === 'embed' && t.embed?.provider !== 'soundcloud') return usePlayer.setState({ embed: t });
    if (isCurrent) return usePlayer.getState().toggle();
    usePlayer.getState().playTracks([t], 0, { type: 'track', id: t.id, title: t.title });
  };
  return (
    <div className="mx-auto max-w-4xl">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="relative overflow-hidden rounded-[36px] border border-white/[0.07] p-6 sm:p-10">
        {t.cover_url && <img src={t.cover_url} alt="" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-40 blur-3xl" />}
        <div className="absolute inset-0 bg-gradient-to-br from-wine-700/70 via-ink/80 to-ink" />
        <div className="relative flex flex-col items-center gap-8 text-center sm:flex-row sm:text-left">
          <div className="relative w-[70%] max-w-[300px] shrink-0 sm:w-[260px]">
            <div className={clsx('absolute -inset-5 rounded-[40px] bg-ember/30 blur-3xl transition-opacity', isCurrent && playing ? 'opacity-100' : 'opacity-50')} />
            <Cover src={t.cover_url} seed={t.id} className="relative aspect-square w-full shadow-glow-lg" rounded="rounded-[30px]" hero />
          </div>
          <div className="min-w-0 flex-1">
            <div className="label">{t.kind === 'embed' && t.embed?.provider !== 'soundcloud' ? 'Ссылка TikTok' : 'Композиция'} · {VIS_LABEL[t.visibility]}</div>
            <h1 className="mt-2 font-display text-3xl font-bold leading-tight sm:text-5xl">{t.title}</h1>
            <Link href={`/artist/${encodeURIComponent(t.artist)}`} className="mt-2 inline-block text-lg text-fog-300 hover:text-snow">{t.artist}</Link>
            <div className="mt-2 text-sm text-fog">
              {t.album && <>{t.album} · </>}{t.duration_ms > 0 && <>{fmtTime(t.duration_ms)} · </>}{t.format && <>{t.format.toUpperCase()} · {fmtBytes(t.size_bytes)} · </>}{timeAgo(t.created_at)}
              {!t.is_owner && t.owner.name && <> · добавил(а) <Link className="hover:text-snow" href={`/u/${t.owner.id}`}>{t.owner.name}</Link></>}
            </div>
            {t.license && (
              <div className="mt-2 text-xs text-fog">
                Лицензия: {t.license.url ? <a href={t.license.url} target="_blank" rel="noopener noreferrer" className="underline decoration-white/30 hover:text-snow">{t.license.name}</a> : t.license.name}
                {t.license.attribution && <> · {t.license.attribution}</>}
                {t.source_url && <> · <a href={t.source_url} target="_blank" rel="noopener noreferrer" className="underline decoration-white/30 hover:text-snow">источник</a></>}
              </div>
            )}
            {t.status === 'processing' && <div className="mt-5 inline-flex items-center gap-2 rounded-2xl bg-white/[0.06] px-4 py-3 text-sm"><Loader2 className="h-4 w-4 animate-spin text-ember" />Обрабатываем файл — обычно это занимает несколько секунд</div>}
            {t.status === 'failed' && <div className="mt-5 flex items-start gap-2 rounded-2xl bg-ember/10 px-4 py-3 text-left text-sm text-ember-200"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{t.error ?? 'Ошибка обработки'}</div>}
            {t.status === 'ready' && (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                <button onClick={play} className="btn-primary h-12 px-7 text-base">{t.kind === 'embed' && t.embed?.provider !== 'soundcloud' ? <><Bookmark className="h-5 w-5" />Открыть плеер TikTok</> : isCurrent && playing ? <><Pause className="h-5 w-5 fill-white" />Пауза</> : <><Play className="h-5 w-5 fill-white" />Слушать</>}</button>
                {(t.kind === 'audio' || t.embed?.provider === 'soundcloud') && <button onClick={() => toggleFavorite(t, (v) => set({ ...t, is_favorite: v }))} className={clsx('btn-icon glass h-12 w-12', t.is_favorite && 'text-ember')} aria-label="Любимое"><Heart className={clsx('h-5 w-5', t.is_favorite && 'fill-ember')} /></button>}
                {!t.is_owner && t.can_save && !t.in_library && <button onClick={() => saveToLibrary(t, (v) => set({ ...t, in_library: v }))} className="btn-ghost h-12"><Library className="h-5 w-5" />В мою библиотеку</button>}
                {t.share && <button onClick={() => open({ type: 'share', kind: 'track', title: t.title, subtitle: t.artist, links: t.share!, cover: t.cover_url })} className="btn-icon glass h-12 w-12" aria-label="Поделиться"><Share2 className="h-5 w-5" /></button>}
                <button onClick={() => open({ type: 'track-menu', track: t, onRemoved: reload })} className="btn-icon glass h-12 w-12" aria-label="Ещё"><MoreHorizontal className="h-5 w-5" /></button>
              </div>
            )}
          </div>
        </div>
      </motion.div>
      {lyrics?.plain && (
        <section className="glass mt-6 rounded-[28px] p-6 sm:p-8">
          <h2 className="h-section mb-4 flex items-center gap-2"><Quote className="h-5 w-5 text-ember" />Текст песни</h2>
          <p className="whitespace-pre-line text-lg leading-relaxed text-fog-300">{lyrics.plain}</p>
        </section>
      )}
    </div>
  );
}

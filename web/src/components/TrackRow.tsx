'use client';
import { clsx } from 'clsx';
import { motion } from 'framer-motion';
import { AlertTriangle, Bookmark, Heart, ListPlus, Loader2, Lock, MoreHorizontal, Play } from 'lucide-react';
import { Cover, EqBars } from './ui';
import { fmtTime } from '@/lib/format';
import { usePlayer } from '@/store/player';
import { useUI } from '@/store/ui';
import { addToPlaylistQuick, toggleFavorite } from '@/lib/actions';
import { isSoundCloud } from '@/lib/soundcloud';
import type { Track } from '@/lib/types';
import { useState } from 'react';

export function TrackRow({ track, index, onPlay, playlistId, onRemoved, showIndex, meta }: {
  track: Track; index?: number; onPlay: () => void; playlistId?: string; onRemoved?: () => void; showIndex?: boolean; meta?: string;
}) {
  const isCurrent = usePlayer((s) => s.queue[s.index]?.id === track.id);
  const playing = usePlayer((s) => s.playing);
  const open = useUI((s) => s.open);
  const [fav, setFav] = useState(track.is_favorite);
  const disabled = track.status !== 'ready';
  return (
    <motion.div layout="position"
      className={clsx('group flex items-center gap-3 rounded-2xl px-2 py-2 transition hover:bg-white/[0.04]', isCurrent && 'bg-ember/[0.07]')}
      onContextMenu={(e) => { e.preventDefault(); open({ type: 'track-menu', track, playlistId, entryId: track.entry_id, onRemoved }); }}>
      <button className="relative flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => !disabled && onPlay()} disabled={disabled}>
        {showIndex && <span className="hidden sm:block w-6 text-center text-sm tabular-nums text-fog-500">{isCurrent ? <EqBars playing={playing} /> : (index ?? 0) + 1}</span>}
        <div className="relative">
          <Cover src={track.cover_url} seed={track.id} className="h-12 w-12" rounded="rounded-xl" />
          <span className="absolute inset-0 hidden place-items-center rounded-xl bg-black/50 group-hover:grid">{!disabled && <Play className="h-5 w-5 fill-white" />}</span>
          {isCurrent && !showIndex && <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/50 group-hover:hidden"><EqBars playing={playing} /></span>}
        </div>
        <div className="min-w-0 flex-1">
          <div className={clsx('truncate font-semibold', isCurrent ? 'text-ember-300' : 'text-snow')}>{track.title}</div>
          <div className="flex items-center gap-1.5 truncate text-sm text-fog">
            {track.visibility === 'private' && track.is_owner && <Lock className="h-3 w-3 shrink-0" />}
            {track.kind === 'embed' && !isSoundCloud(track) && <span className="rounded bg-white/10 px-1.5 text-[10px] font-bold uppercase tracking-wide text-fog-300">TikTok</span>}
            {track.embed?.preview_only && <span className="rounded bg-white/10 px-1.5 text-[10px] font-bold uppercase text-fog-300" title="Правообладатель открыл только отрывок">30 сек</span>}
            <span className="truncate">{track.artist}</span>
            {meta && <span className="truncate text-fog-500">· {meta}</span>}
          </div>
        </div>
      </button>
      {track.status === 'processing' && <span className="flex items-center gap-1.5 text-xs text-fog"><Loader2 className="h-4 w-4 animate-spin text-ember" /><span className="hidden sm:inline">Обработка</span></span>}
      {track.status === 'failed' && <span className="flex items-center gap-1 text-xs text-ember-300" title={track.error ?? ''}><AlertTriangle className="h-4 w-4" /><span className="hidden sm:inline">Ошибка</span></span>}
      {track.status === 'ready' && (track.kind === 'audio' || isSoundCloud(track)) && (
        <>
          {track.can_save && !playlistId && (
            <button onClick={() => addToPlaylistQuick([track])} className="btn-icon h-10 w-10 text-fog sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100" aria-label="Добавить в плей-лист">
              <ListPlus className="h-[19px] w-[19px]" />
            </button>
          )}
          <button onClick={() => toggleFavorite({ ...track, is_favorite: fav }, setFav)} className={clsx('btn-icon h-10 w-10', fav ? 'text-ember' : 'opacity-0 group-hover:opacity-100 max-sm:hidden')} aria-label="Любимое">
            <Heart className={clsx('h-[18px] w-[18px]', fav && 'fill-ember')} />
          </button>
          <span className="hidden w-12 text-right text-sm tabular-nums text-fog-500 sm:block">{track.duration_ms ? fmtTime(track.duration_ms) : ''}</span>
        </>
      )}
      {track.kind === 'embed' && track.embed?.provider !== 'soundcloud' && <Bookmark className="h-4 w-4 text-fog-500" />}
      <button onClick={() => open({ type: 'track-menu', track: { ...track, is_favorite: fav }, playlistId, entryId: track.entry_id, onRemoved })} className="btn-icon h-10 w-10" aria-label="Действия">
        <MoreHorizontal className="h-5 w-5" />
      </button>
    </motion.div>
  );
}

export function TrackList({ tracks, ctx, playlistId, onRemoved, showIndex, metaFor }: {
  tracks: Track[]; ctx: Parameters<ReturnType<typeof usePlayer.getState>['playTracks']>[2]; playlistId?: string; onRemoved?: () => void; showIndex?: boolean; metaFor?: (t: Track) => string | undefined;
}) {
  const playTracks = usePlayer((s) => s.playTracks);
  return (
    <div className="reveal-list space-y-0.5">
      {tracks.map((t, i) => (
        <TrackRow key={(t.entry_id ?? t.id) + ':' + i} track={t} index={i} showIndex={showIndex} playlistId={playlistId} onRemoved={onRemoved}
          meta={metaFor?.(t)} onPlay={() => playTracks(tracks, i, ctx)} />
      ))}
    </div>
  );
}

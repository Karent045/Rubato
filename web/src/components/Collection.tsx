'use client';
import { Play, Shuffle } from 'lucide-react';
import type { ReactNode } from 'react';
import { usePlayer, type PlayContext } from '@/store/player';
import { TrackList } from './TrackRow';
import { fmtDuration, tracksWord } from '@/lib/format';
import type { Track } from '@/lib/types';

export function PlayBar({ tracks, ctx }: { tracks: Track[]; ctx: PlayContext }) {
  const playable = tracks.filter((t) => t.status === 'ready' && t.kind === 'audio');
  const total = playable.reduce((a, t) => a + t.duration_ms, 0);
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <button disabled={!playable.length} onClick={() => { usePlayer.setState({ shuffle: false }); usePlayer.getState().playTracks(playable, 0, ctx); }} className="btn-primary h-12 px-6"><Play className="h-5 w-5 fill-white" />Слушать</button>
      <button disabled={!playable.length} onClick={() => { usePlayer.setState({ shuffle: true }); usePlayer.getState().playTracks(playable, Math.floor(Math.random() * playable.length), ctx); }} className="btn-ghost h-12"><Shuffle className="h-5 w-5" />Перемешать</button>
      {playable.length > 0 && <span className="text-sm text-fog">{tracksWord(playable.length)} · {fmtDuration(total)}</span>}
    </div>
  );
}

export function TrackPanel({ tracks, ctx, children, onRemoved, metaFor, showIndex }: { tracks: Track[]; ctx: PlayContext; children?: ReactNode; onRemoved?: () => void; metaFor?: (t: Track) => string | undefined; showIndex?: boolean }) {
  return (
    <div className="glass rounded-[28px] p-2 sm:p-3">
      {children}
      <TrackList tracks={tracks} ctx={ctx} onRemoved={onRemoved} metaFor={metaFor} showIndex={showIndex} />
    </div>
  );
}

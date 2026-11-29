'use client';
import { motion } from 'framer-motion';
import { ListPlus, Lock, Pause, Play } from 'lucide-react';
import { addToPlaylistQuick } from '@/lib/actions';
import Link from '@/components/VLink';
import { Cover, EqBars } from './ui';
import { usePlayer, type PlayContext } from '@/store/player';
import { tracksWord } from '@/lib/format';
import type { Playlist, Track } from '@/lib/types';
import { api } from '@/lib/api';
import { toastError } from '@/store/ui';
import { clsx } from 'clsx';

export function TrackCard({ track, list, index, ctx, size = 'md' }: { track: Track; list: Track[]; index: number; ctx: PlayContext; size?: 'md' | 'lg' }) {
  const isCurrent = usePlayer((s) => s.queue[s.index]?.id === track.id);
  const playing = usePlayer((s) => s.playing);
  const playTracks = usePlayer((s) => s.playTracks);
  const toggle = usePlayer((s) => s.toggle);
  const w = size === 'lg' ? 'w-[150px] sm:w-[190px]' : 'w-[132px] sm:w-[164px]';
  return (
    <motion.div whileHover={{ y: -4 }} transition={{ type: 'spring', stiffness: 300, damping: 22 }} data-vt-card="" className={clsx('group relative shrink-0 snap-start press-card', w)}>
      <button className="relative block w-full text-left" onClick={() => (isCurrent ? toggle() : playTracks(list, index, ctx))} aria-label={`Воспроизвести ${track.title}`}>
        <Cover src={track.cover_url} seed={track.id} className="aspect-square w-full transition duration-300 group-hover:shadow-glow" rounded="rounded-[22px]" />
        <span className={clsx('absolute bottom-2.5 right-2.5 grid h-11 w-11 place-items-center rounded-full bg-ember text-white shadow-glow transition-all',
          isCurrent ? 'opacity-100' : 'opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 max-sm:opacity-100 max-sm:translate-y-0 max-sm:h-9 max-sm:w-9')}>
          {isCurrent && playing ? <Pause className="h-5 w-5 fill-white" /> : <Play className="ml-0.5 h-5 w-5 fill-white" />}
        </span>
        {isCurrent && <span className="absolute left-2.5 top-2.5 rounded-full bg-black/60 px-2 py-1 backdrop-blur"><EqBars playing={playing} /></span>}
      </button>
      {track.can_save && (
        <button onClick={() => addToPlaylistQuick([track])} aria-label={`Добавить «${track.title}» в плей-лист`}
          className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur transition hover:bg-ember sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100">
          <ListPlus className="h-[18px] w-[18px]" />
        </button>
      )}
      <Link href={`/track/${track.id}`} className="mt-2.5 block truncate text-sm font-semibold hover:text-ember-300">{track.title}</Link>
      <Link href={`/artist/${encodeURIComponent(track.artist)}`} className="block truncate text-xs text-fog hover:text-snow">{track.artist}</Link>
    </motion.div>
  );
}

export function PlaylistCover({ p, className, hero }: { p: Pick<Playlist, 'id' | 'cover_url' | 'mini_covers'>; className?: string; hero?: boolean }) {
  if (p.cover_url) return <Cover src={p.cover_url} seed={p.id} className={className} rounded="rounded-[22px]" hero={hero} />;
  const c = p.mini_covers.filter(Boolean);
  if (c.length >= 2) {
    return (
      <div data-cover="" data-vt-hero={hero ? '' : undefined} className={clsx('grid grid-cols-2 grid-rows-2 overflow-hidden rounded-[22px] bg-ink-600', className)}>
        {[0, 1, 2, 3].map((i) => <Cover key={i} src={c[i % c.length]} seed={p.id + i} rounded="rounded-none" className="h-full w-full" />)}
      </div>
    );
  }
  return <Cover src={c[0] ?? null} seed={p.id} className={className} rounded="rounded-[22px]" hero={hero} />;
}

export function PlaylistCard({ p }: { p: Playlist }) {
  const playTracks = usePlayer((s) => s.playTracks);
  const play = async (e: React.MouseEvent) => {
    e.preventDefault();
    try { const full = await api<Playlist>(`/api/playlists/${p.id}`); playTracks(full.tracks ?? [], 0, { type: 'playlist', id: p.id, title: p.title }); } catch (err) { toastError(err); }
  };
  return (
    <motion.div whileHover={{ y: -4 }} data-vt-card="" className="group w-[132px] shrink-0 snap-start sm:w-[164px] press-card">
      <Link href={`/playlist/${p.id}`} className="relative block">
        <PlaylistCover p={p} className="aspect-square w-full transition group-hover:shadow-glow" />
        {p.track_count > 0 && (
          <span onClick={play} className="absolute bottom-2.5 right-2.5 grid h-11 w-11 place-items-center rounded-full bg-ember text-white shadow-glow opacity-0 translate-y-2 transition-all group-hover:opacity-100 group-hover:translate-y-0 max-sm:hidden">
            <Play className="ml-0.5 h-5 w-5 fill-white" />
          </span>
        )}
      </Link>
      <Link href={`/playlist/${p.id}`} className="mt-2.5 flex items-center gap-1 text-sm font-semibold"><span className="truncate">{p.title}</span>{p.visibility === 'private' && <Lock className="h-3 w-3 shrink-0 text-fog-500" />}</Link>
      <div className="truncate text-xs text-fog">{p.kind === 'collection' ? 'Коллекция · ' : ''}{tracksWord(p.track_count)}</div>
    </motion.div>
  );
}

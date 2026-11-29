'use client';
import Link from '@/components/VLink';
import { motion } from 'framer-motion';
import { Disc3, Heart, Library, Settings, Share2, BarChart3, Palette } from 'lucide-react';
import { Cover, EqBars, SectionHead, Shelf } from './ui';
import { PlaylistCard, TrackCard } from './Cards';
import { TrackPanel } from './Collection';
import { useUI } from '@/store/ui';
import { timeAgo } from '@/lib/format';
import type { Playlist, Track } from '@/lib/types';

export interface Profile {
  id: number; name: string; username: string | null; avatar_url: string | null; bio: string | null; created_at: string; is_self: boolean;
  counts: { tracks: number; playlists: number; library: number; favorites: number };
  now_playing: { track: Track; at: string } | null; tracks: Track[]; playlists: Playlist[]; favorites: Track[] | null; recent: Track[] | null;
  share: { telegram: string; web: string; bot: string };
}

export function ProfileView({ p }: { p: Profile }) {
  const open = useUI((s) => s.open);
  return (
    <div className="space-y-9">
      <motion.header initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="relative overflow-hidden rounded-[32px] border border-white/[0.07] p-6 sm:p-8">
        <div className="absolute inset-0 bg-gradient-to-br from-wine-600/70 via-ink/80 to-ink" />
        <div className="absolute -right-20 -top-20 h-64 w-64 rounded-full bg-ember/20 blur-3xl" />
        <div className="relative flex flex-col items-center gap-5 text-center sm:flex-row sm:text-left">
          <div className="relative"><div className="absolute -inset-2 rounded-full bg-ember/30 blur-xl" /><Cover src={p.avatar_url} seed={String(p.id)} className="relative h-28 w-28 ring-4 ring-ink sm:h-32 sm:w-32" rounded="rounded-full" /></div>
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-3xl font-bold">{p.name}</h1>
            {p.username && <p className="text-fog">@{p.username}</p>}
            {p.bio && <p className="mt-2 max-w-xl text-fog-300">{p.bio}</p>}
            <div className="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start">
              <Stat icon={<Library className="h-4 w-4" />} v={p.counts.tracks} l="треков" />
              <Stat icon={<Disc3 className="h-4 w-4" />} v={p.counts.playlists} l="плей-листов" />
              <Stat icon={<Heart className="h-4 w-4" />} v={p.counts.favorites} l="любимых" />
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={() => open({ type: 'share', kind: 'profile', title: p.name, links: p.share })} className="btn-ghost"><Share2 className="h-4 w-4" />Профиль</button>
            {p.is_self && <Link href="/settings" className="btn-icon glass" aria-label="Настройки"><Settings className="h-5 w-5" /></Link>}
          </div>
        </div>
        {p.now_playing && (
          <div className="relative mt-6 flex items-center gap-3 rounded-2xl bg-black/30 p-3 backdrop-blur">
            <Cover src={p.now_playing.track.cover_url} seed={p.now_playing.track.id} className="h-12 w-12" rounded="rounded-xl" />
            <div className="min-w-0 flex-1"><div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ember-300"><EqBars />Сейчас слушает · {timeAgo(p.now_playing.at)}</div>
              <Link href={`/track/${p.now_playing.track.id}`} className="block truncate font-semibold">{p.now_playing.track.title} <span className="font-normal text-fog">— {p.now_playing.track.artist}</span></Link></div>
          </div>
        )}
      </motion.header>
      {p.is_self && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[['/stats', 'Статистика', BarChart3], ['/appearance', 'Оформление', Palette], ['/favorites', 'Любимые', Heart], ['/settings', 'Настройки', Settings]].map(([h, l, I]: any) => (
            <Link key={h} href={h} className="glass flex items-center gap-3 rounded-2xl p-4 font-semibold hover:bg-white/[0.07]"><I className="h-5 w-5 text-ember" />{l}</Link>
          ))}
        </div>
      )}
      {p.playlists.length > 0 && <section><SectionHead title={p.is_self ? 'Плей-листы' : 'Публичные плей-листы'} /><Shelf>{p.playlists.map((pl) => <PlaylistCard key={pl.id} p={pl} />)}</Shelf></section>}
      {p.favorites && p.favorites.length > 0 && <section><SectionHead title="Любимые треки" /><Shelf>{p.favorites.map((t, i) => <TrackCard key={t.id} track={t} list={p.favorites!} index={i} ctx={{ type: 'profile', title: `Любимое ${p.name}` }} />)}</Shelf></section>}
      {p.recent && p.recent.length > 0 && <section><SectionHead title="Недавно прослушанное" /><Shelf>{p.recent.map((t, i) => <TrackCard key={t.id} track={t} list={p.recent!} index={i} ctx={{ type: 'profile' }} />)}</Shelf></section>}
      {p.tracks.length > 0 && <section><SectionHead title={p.is_self ? 'Загруженные треки' : 'Публичные треки'} /><TrackPanel tracks={p.tracks} ctx={{ type: 'profile', title: p.name }} /></section>}
    </div>
  );
}
function Stat({ icon, v, l }: { icon: React.ReactNode; v: number; l: string }) {
  return <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1.5 text-sm"><span className="text-ember">{icon}</span><b>{v}</b><span className="text-fog">{l}</span></span>;
}

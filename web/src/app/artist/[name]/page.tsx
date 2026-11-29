'use client';
import { use } from 'react';
import { useApi } from '@/lib/api';
import { Cover, ErrorBox, PageLoader } from '@/components/ui';
import { PlayBar, TrackPanel } from '@/components/Collection';
import type { Track } from '@/lib/types';

export default function ArtistPage({ params }: { params: Promise<{ name: string }> }) {
  const { name } = use(params);
  const { data, error, reload } = useApi<{ name: string; tracks: Track[] }>(`/api/artists/${name}`);
  if (error && !data) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <PageLoader />;
  const cover = data.tracks.find((t) => t.cover_url)?.cover_url;
  const ctx = { type: 'artist' as const, id: data.name, title: data.name };
  return (
    <div>
      <header className="relative -mx-4 -mt-4 mb-6 overflow-hidden px-4 pb-8 pt-10 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
        {cover && <img src={cover} alt="" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-30 blur-3xl" />}
        <div className="absolute inset-0 bg-gradient-to-b from-wine-700/50 to-ink" />
        <div className="relative flex flex-col items-center gap-5 text-center sm:flex-row sm:text-left">
          <Cover src={cover} seed={data.name} className="h-36 w-36 shadow-glow-lg sm:h-44 sm:w-44" rounded="rounded-full" hero />
          <div><div className="label">Исполнитель</div><h1 className="mt-2 font-display text-4xl font-bold sm:text-6xl">{data.name}</h1><p className="mt-2 text-fog">{data.tracks.length} доступных треков</p></div>
        </div>
      </header>
      <PlayBar tracks={data.tracks} ctx={ctx} />
      <TrackPanel tracks={data.tracks} ctx={ctx} showIndex />
    </div>
  );
}

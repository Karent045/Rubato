'use client';
import { Heart } from 'lucide-react';
import { useApi } from '@/lib/api';
import { Empty, ErrorBox, PageTitle, RowsSkeleton } from '@/components/ui';
import { PlayBar, TrackPanel } from '@/components/Collection';
import type { Track } from '@/lib/types';

export default function FavoritesPage() {
  const { data, error, reload } = useApi<{ items: Track[] }>('/api/favorites');
  return (
    <div>
      <div className="mb-6 flex items-center gap-5">
        <div className="grid h-24 w-24 shrink-0 place-items-center rounded-[26px] bg-gradient-to-br from-ember via-ember-600 to-wine-600 shadow-glow-lg sm:h-32 sm:w-32"><Heart className="h-10 w-10 fill-white sm:h-14 sm:w-14" /></div>
        <PageTitle title="Любимые треки" subtitle={data ? `${data.items.length} в любимых` : undefined} />
      </div>
      {error && !data ? <ErrorBox error={error} retry={reload} /> : !data ? <RowsSkeleton /> : !data.items.length ? (
        <Empty icon={<Heart className="h-7 w-7" />} title="Нет любимых треков" text="Нажимайте ♥ в плеере или в списке треков — они появятся здесь." />
      ) : (<><PlayBar tracks={data.items} ctx={{ type: 'favorites', title: 'Любимые треки' }} /><TrackPanel tracks={data.items} ctx={{ type: 'favorites', title: 'Любимые треки' }} onRemoved={reload} /></>)}
    </div>
  );
}

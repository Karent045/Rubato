'use client';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Disc3, Plus } from 'lucide-react';
import { useApi } from '@/lib/api';
import { useUI } from '@/store/ui';
import { Empty, ErrorBox, PageTitle, Segmented, Skeleton } from '@/components/ui';
import { PlaylistCard } from '@/components/Cards';
import type { Playlist } from '@/lib/types';

function PlaylistsInner() {
  const [kind, setKind] = useState<'all' | 'playlist' | 'collection'>('all');
  const { data, error, reload } = useApi<{ items: Playlist[] }>(`/api/playlists?kind=${kind}`);
  const open = useUI((s) => s.open);
  const sp = useSearchParams();
  useEffect(() => { if (sp.get('new')) open({ type: 'playlist-form' }); }, [sp, open]);
  return (
    <div>
      <PageTitle title="Плей-листы" subtitle="Ваши подборки и персональные коллекции"
        right={<button onClick={() => open({ type: 'playlist-form', kind: kind === 'collection' ? 'collection' : 'playlist' })} className="btn-primary"><Plus className="h-4 w-4" /><span className="max-sm:hidden">Создать</span></button>} />
      <div className="mb-5"><Segmented value={kind} onChange={setKind} options={[{ value: 'all', label: 'Все' }, { value: 'playlist', label: 'Плей-листы' }, { value: 'collection', label: 'Коллекции' }]} /></div>
      {error && !data ? <ErrorBox error={error} retry={reload} /> : !data ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="aspect-square" />)}</div>
      ) : !data.items.length ? (
        <Empty icon={<Disc3 className="h-7 w-7" />} title="Нет плей-листов" text="Создайте первый плей-лист и добавляйте в него треки из библиотеки."
          action={<button onClick={() => open({ type: 'playlist-form' })} className="btn-primary"><Plus className="h-4 w-4" />Создать плей-лист</button>} />
      ) : (
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 [&>*]:w-full">
          {data.items.map((p) => <PlaylistCard key={p.id} p={p} />)}
        </div>
      )}
    </div>
  );
}
export default function PlaylistsPage() { return <Suspense><PlaylistsInner /></Suspense>; }

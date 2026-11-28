'use client';
import { Sparkles } from 'lucide-react';
import { useApi } from '@/lib/api';
import { Empty, ErrorBox, PageTitle, RowsSkeleton } from '@/components/ui';
import { PlayBar, TrackPanel } from '@/components/Collection';
import { timeAgo } from '@/lib/format';
import type { Track } from '@/lib/types';

export default function RecentPage() {
  const { data, error, reload } = useApi<{ items: Track[] }>('/api/library?sort=recent&limit=100');
  return (
    <div>
      <PageTitle title="Недавно добавленные" subtitle="Последние пополнения вашей библиотеки" />
      {error && !data ? <ErrorBox error={error} retry={reload} /> : !data ? <RowsSkeleton /> : !data.items.length ? (
        <Empty icon={<Sparkles className="h-7 w-7" />} title="Пока ничего нового" />
      ) : (<><PlayBar tracks={data.items} ctx={{ type: 'library', title: 'Недавно добавленные' }} /><TrackPanel tracks={data.items} ctx={{ type: 'library', title: 'Недавно добавленные' }} onRemoved={reload} metaFor={(t) => (t.added_at ? timeAgo(t.added_at) : undefined)} /></>)}
    </div>
  );
}

'use client';
import { Clock, Trash2 } from 'lucide-react';
import { api, useApi } from '@/lib/api';
import { Empty, ErrorBox, PageTitle, RowsSkeleton } from '@/components/ui';
import { TrackPanel } from '@/components/Collection';
import { timeAgo } from '@/lib/format';
import { toast, toastError } from '@/store/ui';
import type { Track } from '@/lib/types';

export default function HistoryPage() {
  const { data, error, reload } = useApi<{ items: (Track & { played_at: string; play_times?: number })[] }>('/api/history?limit=200');
  const clear = async () => {
    if (!confirm('Очистить всю историю прослушивания? Статистика тоже обнулится.')) return;
    try { await api('/api/history', { method: 'DELETE' }); toast('История очищена'); reload(); } catch (e) { toastError(e); }
  };
  return (
    <div>
      <PageTitle title="История прослушивания" subtitle="Всё, что вы слушали, по времени" right={data?.items.length ? <button onClick={clear} className="btn-ghost"><Trash2 className="h-4 w-4" /><span className="max-sm:hidden">Очистить</span></button> : null} />
      {error && !data ? <ErrorBox error={error} retry={reload} /> : !data ? <RowsSkeleton /> : !data.items.length ? (
        <Empty icon={<Clock className="h-7 w-7" />} title="История пуста" text="Здесь появятся треки, которые вы слушаете." />
      ) : <TrackPanel tracks={data.items} ctx={{ type: 'history', title: 'История' }} metaFor={(t: any) => [t.play_times > 1 ? `×${t.play_times}` : null, t.played_at ? timeAgo(t.played_at) : null].filter(Boolean).join(' · ') || undefined} />}
    </div>
  );
}

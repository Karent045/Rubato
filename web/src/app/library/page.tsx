'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Library, Search, Upload } from 'lucide-react';
import { useApi } from '@/lib/api';
import { Empty, ErrorBox, PageTitle, RowsSkeleton, Segmented } from '@/components/ui';
import { PlayBar, TrackPanel } from '@/components/Collection';
import { fmtBytes } from '@/lib/format';
import { useAuth } from '@/store/auth';
import type { Track } from '@/lib/types';

const FILTERS = [
  { value: 'all', label: 'Все' }, { value: 'uploaded', label: 'Загруженные' }, { value: 'saved', label: 'Сохранённые' },
  { value: 'tiktok', label: 'SoundCloud и TikTok' }, { value: 'processing', label: 'В обработке' },
] as const;
const SORTS = [{ value: 'recent', label: 'Недавние' }, { value: 'title', label: 'Название' }, { value: 'artist', label: 'Исполнитель' }, { value: 'plays', label: 'Популярные' }] as const;

export default function LibraryPage() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['value']>('all');
  const [sort, setSort] = useState<(typeof SORTS)[number]['value']>('recent');
  const [q, setQ] = useState(''); const [dq, setDq] = useState('');
  useEffect(() => { const t = setTimeout(() => setDq(q), 250); return () => clearTimeout(t); }, [q]);
  const me = useAuth((s) => s.me);
  const url = `/api/library?filter=${filter}&sort=${sort}${dq ? `&q=${encodeURIComponent(dq)}` : ''}`;
  const { data, error, loading, reload } = useApi<{ items: Track[]; total: number }>(url);
  const processing = data?.items.some((t) => t.status === 'processing');
  useEffect(() => { if (!processing) return; const i = setInterval(reload, 3000); return () => clearInterval(i); }, [processing, reload]);
  return (
    <div>
      <PageTitle title="Моя музыка" subtitle={data ? `${data.total} в библиотеке${me ? ` · ${fmtBytes(me.storage_bytes)} загружено` : ''}` : undefined}
        right={<Link href="/upload" className="btn-primary"><Upload className="h-4 w-4" /><span className="max-sm:hidden">Добавить</span></Link>} />
      <div className="mb-4 space-y-3">
        <div className="relative"><Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-fog-500" /><input className="input pl-11" placeholder="Поиск в библиотеке" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Segmented value={filter} options={[...FILTERS]} onChange={setFilter} />
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar"><span className="label shrink-0">Сортировка</span><Segmented value={sort} options={[...SORTS]} onChange={setSort} /></div>
      </div>
      {error && !data ? <ErrorBox error={error} retry={reload} /> : loading ? <RowsSkeleton /> : !data?.items.length ? (
        <Empty icon={<Library className="h-7 w-7" />} title={dq ? 'Ничего не найдено' : 'Здесь пока пусто'} text={dq ? 'Попробуйте другой запрос' : 'Загрузите музыку или сохраните понравившиеся публичные треки'}
          action={!dq && <Link href="/upload" className="btn-primary"><Upload className="h-4 w-4" />Добавить музыку</Link>} />
      ) : (
        <>
          <PlayBar tracks={data.items} ctx={{ type: 'library', title: 'Моя музыка' }} />
          <TrackPanel tracks={data.items} ctx={{ type: 'library', title: 'Моя музыка' }} onRemoved={reload} />
        </>
      )}
    </div>
  );
}

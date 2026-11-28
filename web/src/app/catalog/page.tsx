'use client';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Radio, Search } from 'lucide-react';
import { clsx } from 'clsx';
import { useApi } from '@/lib/api';
import { Empty, ErrorBox, PageTitle, RowsSkeleton, Segmented } from '@/components/ui';
import { PlayBar, TrackPanel } from '@/components/Collection';
import type { Mood, Track } from '@/lib/types';

function CatalogInner() {
  const sp = useSearchParams();
  const [genre, setGenre] = useState(sp.get('genre') ?? '');
  const [mood, setMood] = useState('');
  const [sort, setSort] = useState<'popular' | 'new' | 'random'>('popular');
  const [source, setSource] = useState<'all' | 'shared' | 'licensed'>('all');
  const [q, setQ] = useState(''); const [dq, setDq] = useState('');
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const { data: genres } = useApi<{ id: string; title: string; count: number }[]>('/api/catalog/genres');
  const { data: moods } = useApi<Mood[]>('/api/moods');
  const url = `/api/catalog?sort=${sort}&source=${source}&limit=200${genre ? `&genre=${encodeURIComponent(genre)}` : ''}${mood ? `&mood=${mood}` : ''}${dq ? `&q=${encodeURIComponent(dq)}` : ''}`;
  const { data, error, reload } = useApi<{ items: Track[] }>(url);
  const ctx = { type: 'home' as const, title: genre ? `Каталог · ${genres?.find((g) => g.id === genre)?.title ?? genre}` : 'Каталог Rubato' };
  return (
    <div>
      <PageTitle title="Каталог" subtitle="Всё, чем делятся слушатели, и свободная музыка независимых артистов — слушайте и добавляйте к себе" />
      <div className="mb-5 space-y-3">
        <div className="relative"><Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-fog-500" /><input className="input pl-11" placeholder="Поиск по каталогу" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Segmented value={source} onChange={setSource} options={[{ value: 'all', label: 'Всё' }, { value: 'shared', label: 'От слушателей' }, { value: 'licensed', label: 'Свободная музыка' }]} />
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          <button onClick={() => setGenre('')} className={clsx('chip', !genre && 'chip-active')}>Все жанры</button>
          {genres?.map((g) => <button key={g.id} onClick={() => setGenre(g.id)} className={clsx('chip', genre === g.id && 'chip-active')}>{g.title} <span className="text-fog-500">{g.count}</span></button>)}
        </div>
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          <button onClick={() => setMood('')} className={clsx('chip', !mood && 'chip-active')}>Любое настроение</button>
          {moods?.map((m) => <button key={m.id} onClick={() => setMood(m.id)} className={clsx('chip', mood === m.id && 'chip-active')}>{m.title}</button>)}
        </div>
        <Segmented value={sort} onChange={setSort} options={[{ value: 'popular', label: 'Популярное' }, { value: 'new', label: 'Новое' }, { value: 'random', label: 'Случайное' }]} />
      </div>
      {error && !data ? <ErrorBox error={error} retry={reload} /> : !data ? <RowsSkeleton /> : !data.items.length ? (
        <Empty icon={<Radio className="h-7 w-7" />} title="Здесь пока пусто" text={genre || mood || dq ? 'Попробуйте другой фильтр.' : 'Пришлите боту ссылку на трек SoundCloud — он появится здесь у всех.'} />
      ) : <><PlayBar tracks={data.items} ctx={ctx} /><TrackPanel tracks={data.items} ctx={ctx} /></>}
      <p className="mt-6 text-xs text-fog-500">Свободная музыка распространяется по лицензиям Creative Commons — автор и лицензия указаны на странице трека. Треки от слушателей играют через официальные плееры SoundCloud и TikTok. Скрыть свои ссылки из каталога можно в Настройках → Приватность.</p>
    </div>
  );
}
export default function CatalogPage() { return <Suspense><CatalogInner /></Suspense>; }

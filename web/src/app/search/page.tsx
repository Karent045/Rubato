'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Clock, Search as SearchIcon, X } from 'lucide-react';
import { api, useApi } from '@/lib/api';
import { Cover, Empty, RowsSkeleton, SectionHead, Shelf } from '@/components/ui';
import { PlaylistCard } from '@/components/Cards';
import { TrackPanel } from '@/components/Collection';
import { SoundCloudResults } from '@/components/SoundCloudResults';
import type { Mood, Playlist, Track } from '@/lib/types';

interface Result { tracks: Track[]; artists: { name: string; tracks: number; cover_url: string | null }[]; playlists: Playlist[]; users: { id: number; name: string; username: string | null; avatar_url: string | null }[] }

export default function SearchPage() {
  const [q, setQ] = useState(''); const [dq, setDq] = useState('');
  // /search?q=… (links from the bot) — read after mount to keep hydration identical
  useEffect(() => { const v = new URLSearchParams(location.search).get('q'); if (v) { setQ(v); setDq(v.trim()); } }, []);
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  const { data, loading } = useApi<Result>(dq ? `/api/search?q=${encodeURIComponent(dq)}` : null);
  const hist = useApi<{ items: { id: number; query: string }[] }>('/api/search/history');
  const { data: moods } = useApi<Mood[]>('/api/moods');
  const { data: fresh } = useApi<{ items: Track[] }>('/api/library?sort=recent&limit=8');
  useEffect(() => { if (dq) setTimeout(() => hist.reload(), 600); }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const [scCount, setScCount] = useState(-1);
  useEffect(() => setScCount(-1), [dq]);
  const nothing = scCount <= 0 && data && !data.tracks.length && !data.artists.length && !data.playlists.length && !data.users.length;
  return (
    <div>
      <div className="sticky top-[calc(var(--content-top))] z-20 -mx-4 bg-ink/80 px-4 pb-3 pt-1 backdrop-blur-xl sm:-mx-6 sm:px-6 lg:static lg:mx-0 lg:bg-transparent lg:px-0 lg:backdrop-blur-none">
        <h1 className="mb-3 font-display text-2xl font-bold sm:text-3xl">Поиск</h1>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-fog-500" />
          <input autoFocus className="input h-14 pl-12 pr-12 text-base" placeholder="Треки, исполнители, плей-листы, люди" value={q} onChange={(e) => setQ(e.target.value)} enterKeyHint="search" />
          {q && <button onClick={() => setQ('')} className="btn-icon absolute right-1.5 top-1/2 h-10 w-10 -translate-y-1/2" aria-label="Очистить"><X className="h-5 w-5" /></button>}
        </div>
      </div>

      {!dq ? (
        <div className="mt-4 space-y-8">
          {!!hist.data?.items.length && (
            <section>
              <SectionHead title="Недавние запросы" action={<button className="text-sm font-semibold text-fog hover:text-snow" onClick={async () => { await api('/api/search/history', { method: 'DELETE' }); hist.reload(); }}>Очистить</button>} />
              <div className="flex flex-wrap gap-2">
                {hist.data.items.map((h) => (
                  <span key={h.id} className="chip pr-1.5">
                    <button onClick={() => setQ(h.query)} className="flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" />{h.query}</button>
                    <button onClick={async () => { await api(`/api/search/history/${h.id}`, { method: 'DELETE' }); hist.reload(); }} className="ml-1 rounded-full p-1 hover:bg-white/10" aria-label="Удалить"><X className="h-3 w-3" /></button>
                  </span>
                ))}
              </div>
            </section>
          )}
          <section>
            <SectionHead title="Подборки по настроению" />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {moods?.map((m) => (
                <Link key={m.id} href={`/mood/${m.id}`} className="relative h-24 overflow-hidden rounded-[22px] p-4 transition hover:scale-[1.02]" style={{ background: `linear-gradient(135deg, ${m.colors[0]}, ${m.colors[1]})` }}>
                  <div className="font-display font-bold">{m.title}</div><div className="text-xs text-white/70">{m.subtitle}</div>
                </Link>
              ))}
            </div>
          </section>
          {!!fresh?.items.length && <section><SectionHead title="Недавно добавленная музыка" href="/recent" /><TrackPanel tracks={fresh.items} ctx={{ type: 'library', title: 'Недавно добавленные' }} /></section>}
        </div>
      ) : loading && !data ? <div className="mt-4"><RowsSkeleton /></div> : (
        <div className="mt-4 space-y-8">
          {nothing && scCount === 0 && <div className="mt-2"><Empty icon={<SearchIcon className="h-7 w-7" />} title="Ничего не найдено" text={`По запросу «${dq}» ничего нет. Проверьте написание или попробуйте короче.`} /></div>}
          {!!data?.tracks.length && <section><SectionHead title="Треки" /><TrackPanel tracks={data.tracks} ctx={{ type: 'search', title: `Поиск: ${dq}` }} /></section>}
          <SoundCloudResults q={dq} onCount={setScCount} excludeIds={data?.tracks.map((t) => t.id)} excludeTitles={data?.tracks.map((t) => t.title)} title={data?.tracks.length ? 'Ещё треки' : 'Треки'} />
          {data && data.artists.length > 0 && (
            <section><SectionHead title="Исполнители" />
              <Shelf>{data.artists.map((a) => (
                <Link key={a.name} href={`/artist/${encodeURIComponent(a.name)}`} className="w-[120px] shrink-0 text-center sm:w-[140px]">
                  <Cover src={a.cover_url} seed={a.name} className="aspect-square w-full" rounded="rounded-full" />
                  <div className="mt-2 truncate text-sm font-semibold">{a.name}</div><div className="text-xs text-fog">{a.tracks} тр.</div>
                </Link>
              ))}</Shelf>
            </section>
          )}
          {data && data.playlists.length > 0 && <section><SectionHead title="Плей-листы" /><Shelf>{data.playlists.map((p) => <PlaylistCard key={p.id} p={p} />)}</Shelf></section>}
          {data && data.users.length > 0 && (
            <section><SectionHead title="Слушатели" />
              <div className="grid gap-2 sm:grid-cols-2">{data.users.map((u) => (
                <Link key={u.id} href={`/u/${u.id}`} className="glass flex items-center gap-3 rounded-2xl p-3 hover:bg-white/[0.07]">
                  <Cover src={u.avatar_url} seed={String(u.id)} className="h-11 w-11" rounded="rounded-full" />
                  <div className="min-w-0"><div className="truncate font-semibold">{u.name}</div>{u.username && <div className="truncate text-sm text-fog">@{u.username}</div>}</div>
                </Link>
              ))}</div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

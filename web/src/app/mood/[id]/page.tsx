'use client';
import { use } from 'react';
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { useApi } from '@/lib/api';
import { Empty, ErrorBox, PageLoader } from '@/components/ui';
import { PlayBar, TrackPanel } from '@/components/Collection';
import type { Mood, Track } from '@/lib/types';

export default function MoodPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, reload } = useApi<{ mood: Mood; tracks: Track[] }>(`/api/moods/${id}`);
  if (error && !data) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <PageLoader />;
  const ctx = { type: 'mood' as const, id, title: data.mood.title };
  return (
    <div>
      <header className="relative mb-6 overflow-hidden rounded-[32px] p-7 sm:p-10" style={{ background: `linear-gradient(135deg, ${data.mood.colors[0]}, ${data.mood.colors[1]} 70%)` }}>
        <div className="absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/10 blur-3xl" />
        <div className="relative"><div className="label text-white/70">Подборка по настроению</div><h1 className="mt-2 font-display text-4xl font-bold sm:text-5xl">{data.mood.title}</h1><p className="mt-1 text-white/80">{data.mood.subtitle}</p></div>
      </header>
      {!data.tracks.length ? (
        <Empty icon={<Sparkles className="h-7 w-7" />} title="Пока пусто" text="Отметьте настроение у своих треков (меню «…» → «Редактировать»), и они появятся в этой подборке."
          action={<Link href="/library" className="btn-primary">Открыть библиотеку</Link>} />
      ) : <><PlayBar tracks={data.tracks} ctx={ctx} /><TrackPanel tracks={data.tracks} ctx={ctx} /></>}
    </div>
  );
}

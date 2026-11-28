'use client';
import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { Headphones, LogOut, Share2, Users } from 'lucide-react';
import { api } from '@/lib/api';
import { useRoom, type RoomState } from '@/components/RoomSync';
import { usePlayer } from '@/store/player';
import { useUI, toastError } from '@/store/ui';
import { Cover, EqBars, PageLoader, ErrorBox } from '@/components/ui';
import { PlayButton } from '@/components/player/Controls';
import { ReactionBar, RoomChat, Suggestions } from '@/components/RoomPanels';

export default function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const room = useRoom((s) => s.room);
  const current = usePlayer((s) => s.queue[s.index]);
  const playing = usePlayer((s) => s.playing);
  const open = useUI((s) => s.open);
  const [error, setError] = useState<any>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (id === 'new') { const r = await api<RoomState>('/api/rooms', { method: 'POST' }); useRoom.getState().set(r); router.replace(`/room/${r.id}`); return; }
        if (useRoom.getState().room?.id === id) return;
        const r = await api<RoomState>(`/api/rooms/${id}/join`, { method: 'POST' });
        if (!cancelled) useRoom.getState().set(r);
      } catch (e) { setError(e); }
    })();
    return () => { cancelled = true; };
  }, [id, router]);

  if (error) return <ErrorBox error={error} />;
  if (!room || room.id !== id) return <PageLoader />;
  const leave = async () => { try { await api(`/api/rooms/${room.id}/leave`, { method: 'POST' }); } catch (e) { toastError(e); } useRoom.getState().set(null); router.push('/'); };
  const t = room.is_host ? current : room.track;
  return (
    <div className="mx-auto max-w-2xl">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="glass relative overflow-hidden rounded-[32px] p-6 text-center sm:p-10">
        <div className="absolute -top-24 left-1/2 h-64 w-64 -translate-x-1/2 rounded-full bg-ember/25 blur-3xl" />
        <div className="relative">
          <div className="label flex items-center justify-center gap-2"><Users className="h-4 w-4" />Слушаем вместе · {room.is_host ? 'вы ведущий' : 'вы слушатель'}</div>
          <div className="mx-auto mt-6 w-56">{t ? <Cover src={t.cover_url} seed={t.id} className="aspect-square w-full shadow-glow-lg" rounded="rounded-[28px]" /> : <div className="grid aspect-square place-items-center rounded-[28px] bg-white/[0.04]"><Headphones className="h-16 w-16 text-fog-500" /></div>}</div>
          <h1 className="mt-6 font-display text-2xl font-bold">{t ? t.title : room.is_host ? 'Включите любой трек' : 'Ждём, пока ведущий включит музыку'}</h1>
          {t && <p className="text-fog">{t.artist}</p>}
          {room.is_host && <p className="mx-auto mt-3 max-w-sm text-sm text-fog">Всё, что вы включаете, паузы и перемотка синхронизируются у слушателей. Доступны треки «по ссылке» и публичные.</p>}
          {room.is_host && t && <div className="mt-6 flex justify-center"><PlayButton /></div>}
          {!room.is_host && t && <div className="mt-4 flex items-center justify-center gap-2 text-sm text-fog">{playing ? <><EqBars />Синхронно с ведущим</> : 'На паузе'}</div>}
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <button onClick={() => open({ type: 'share', kind: 'room', title: 'Приглашение послушать вместе', links: room.share })} className="btn-primary"><Share2 className="h-4 w-4" />Пригласить друзей</button>
            <button onClick={leave} className="btn-ghost"><LogOut className="h-4 w-4" />{room.is_host ? 'Закрыть комнату' : 'Выйти'}</button>
          </div>
        </div>
      </motion.div>
      <ReactionBar roomId={room.id} />
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <RoomChat roomId={room.id} />
        <Suggestions roomId={room.id} isHost={room.is_host} />
      </div>
      <section className="glass mt-6 rounded-[28px] p-5">
        <h2 className="h-section mb-3">В комнате · {room.members.length}</h2>
        <div className="flex flex-wrap gap-3">{room.members.map((m) => (
          <div key={m.id} className="flex items-center gap-2 rounded-full bg-white/[0.05] py-1 pl-1 pr-3"><Cover src={m.avatar_url} seed={String(m.id)} className="h-8 w-8" rounded="rounded-full" /><span className="text-sm font-semibold">{m.name}{m.id === room.host_id && ' 👑'}</span></div>
        ))}</div>
      </section>
    </div>
  );
}

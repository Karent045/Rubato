'use client';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { clsx } from 'clsx';
import { ListEnd, MessageCircle, Play, Search, Send, Sparkles, X } from 'lucide-react';
import { api, useApi } from '@/lib/api';
import { haptic } from '@/lib/telegram';
import { toast, toastError } from '@/store/ui';
import { useAuth } from '@/store/auth';
import { usePlayer, isPlayable } from '@/store/player';
import { Cover, Spinner } from './ui';
import { REACTIONS, useRoomFx } from './RoomFx';
import { playSuggestion } from './RoomSync';
import type { Track } from '@/lib/types';

export function ReactionBar({ roomId }: { roomId: string }) {
  const send = (emoji: string) => {
    haptic('light');
    useRoomFx.getState().fly(emoji, 'вы');      // instant feedback; the server echo for others
    api(`/api/rooms/${roomId}/react`, { body: { emoji } }).catch(() => {});
  };
  return (
    <div className="glass mt-6 flex items-center gap-1 overflow-x-auto rounded-full p-1.5 no-scrollbar">
      {REACTIONS.map((e) => (
        <motion.button key={e} whileTap={{ scale: 1.5, rotate: -12 }} whileHover={{ scale: 1.2, y: -2 }} onClick={() => send(e)}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-2xl hover:bg-white/[0.06]" aria-label={`Реакция ${e}`}>{e}</motion.button>
      ))}
    </div>
  );
}

export function RoomChat({ roomId }: { roomId: string }) {
  const chat = useRoomFx((s) => s.chat);
  const me = useAuth((s) => s.me?.id);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { useRoomFx.getState().readAll(); }, [chat.length]);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' }); }, [chat.length]);
  const send = async () => {
    const t = text.trim(); if (!t || busy) return;
    setBusy(true);
    try { const m = await api(`/api/rooms/${roomId}/chat`, { body: { text: t } }); useRoomFx.getState().addChat(m, true); setText(''); }
    catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <section className="glass flex h-[360px] flex-col rounded-[28px] p-4">
      <h2 className="h-section mb-2 flex items-center gap-2"><MessageCircle className="h-5 w-5 text-ember" />Чат</h2>
      <div ref={box} className="flex-1 space-y-2 overflow-y-auto pr-1">
        {!chat.length && <p className="pt-10 text-center text-sm text-fog">Напишите, что думаете о треке 🎶</p>}
        <AnimatePresence initial={false}>
          {chat.map((m) => {
            const mine = m.user_id === me;
            return (
              <motion.div key={m.id} initial={{ opacity: 0, y: 8, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} className={clsx('flex items-end gap-2', mine && 'flex-row-reverse')}>
                {!mine && <Cover src={m.avatar_url} seed={String(m.user_id)} className="h-7 w-7" rounded="rounded-full" />}
                <div className={clsx('max-w-[78%] rounded-2xl px-3 py-1.5 text-sm', mine ? 'rounded-br-md bg-ember text-white' : 'rounded-bl-md bg-white/[0.08]')}>
                  {!mine && <div className="text-[11px] font-bold text-ember-200">{m.name}</div>}
                  <div className="break-words">{m.text}</div>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(); }} className="mt-3 flex gap-2">
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="Сообщение…" className="input h-11 flex-1" aria-label="Сообщение в чат" />
        <button disabled={!text.trim() || busy} className="btn-primary h-11 w-11 shrink-0 p-0" aria-label="Отправить">{busy ? <Spinner className="h-4 w-4 text-white" /> : <Send className="h-4 w-4" />}</button>
      </form>
    </section>
  );
}

/** Host: what listeners propose. Listener: find a track and propose it. */
export function Suggestions({ roomId, isHost }: { roomId: string; isHost: boolean }) {
  const list = useRoomFx((s) => s.suggestions);
  const [q, setQ] = useState(''); const [dq, setDq] = useState('');
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  const { data, loading } = useApi<{ tracks: Track[] }>(!isHost && dq.length >= 2 ? `/api/search?q=${encodeURIComponent(dq)}&save=0` : null);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const suggest = async (t: Track) => {
    try { await api(`/api/rooms/${roomId}/suggest`, { body: { track_id: t.id } }); setSent((s) => new Set(s).add(t.id)); haptic('success'); toast('Предложили ведущему ✨'); }
    catch (e) { toastError(e); }
  };
  const dismiss = (id: number) => { api(`/api/rooms/${roomId}/suggest/${id}`, { method: 'DELETE' }).catch(() => {}); useRoomFx.getState().setSuggestions(list.filter((x) => x.id !== id)); };
  const shareable = (t: Track) => isPlayable(t) && (t.kind === 'embed' || t.visibility !== 'private');

  return (
    <section className="glass flex h-[360px] flex-col rounded-[28px] p-4">
      <h2 className="h-section mb-2 flex items-center gap-2"><Sparkles className="h-5 w-5 text-ember" />{isHost ? 'Предложения слушателей' : 'Предложить трек'}</h2>
      {isHost ? (
        <div className="flex-1 space-y-1.5 overflow-y-auto">
          {!list.length && <p className="pt-10 text-center text-sm text-fog">Слушатели могут предложить трек — он появится здесь</p>}
          {[...list].reverse().map((sg) => (
            <div key={sg.id} className="flex items-center gap-3 rounded-2xl bg-white/[0.04] p-2">
              <Cover src={sg.track.cover_url} seed={sg.track.id} className="h-11 w-11" rounded="rounded-xl" />
              <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{sg.track.title}</div><div className="truncate text-xs text-fog">{sg.track.artist} · от {sg.name}</div></div>
              <button onClick={() => playSuggestion(roomId, sg)} className="btn-icon h-9 w-9 bg-ember text-white" aria-label="Включить сейчас"><Play className="h-4 w-4 fill-current" /></button>
              <button onClick={() => { usePlayer.getState().addToQueue([sg.track]); dismiss(sg.id); toast('Добавлено в очередь'); }} className="btn-icon h-9 w-9" aria-label="В очередь"><ListEnd className="h-4 w-4" /></button>
              <button onClick={() => dismiss(sg.id)} className="btn-icon h-9 w-9" aria-label="Убрать"><X className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fog" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Название или исполнитель" className="input h-11 w-full pl-9" aria-label="Поиск трека для предложения" /></div>
          <div className="mt-2 flex-1 space-y-1 overflow-y-auto">
            {loading && <div className="grid place-items-center py-6"><Spinner /></div>}
            {!dq && <p className="pt-8 text-center text-sm text-fog">Найдите трек — ведущий увидит ваше предложение</p>}
            {data?.tracks.filter(shareable).slice(0, 20).map((t) => (
              <div key={t.id} className="flex items-center gap-3 rounded-2xl p-2 hover:bg-white/[0.04]">
                <Cover src={t.cover_url} seed={t.id} className="h-10 w-10" rounded="rounded-xl" />
                <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{t.title}</div><div className="truncate text-xs text-fog">{t.artist}</div></div>
                <button disabled={sent.has(t.id)} onClick={() => suggest(t)} className={clsx('btn-ghost h-9 px-3 text-sm', sent.has(t.id) && 'opacity-60')}>{sent.has(t.id) ? '✓' : 'Предложить'}</button>
              </div>
            ))}
            {data && dq && !data.tracks.filter(shareable).length && <p className="pt-6 text-center text-sm text-fog">Ничего не нашлось</p>}
          </div>
        </>
      )}
    </section>
  );
}

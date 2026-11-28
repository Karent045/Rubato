'use client';
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { api, getToken, ApiError } from '@/lib/api';
import { usePlayer } from '@/store/player';
import { toast } from '@/store/ui';
import type { Track } from '@/lib/types';
import { useRoomFx, type Suggestion } from './RoomFx';
import { useAuth } from '@/store/auth';
import { haptic } from '@/lib/telegram';

export interface RoomState {
  id: string; host_id: number; is_host: boolean; is_playing: boolean; position_ms: number; server_time: number;
  track: Track | null; members: { id: number; name: string; avatar_url: string | null }[]; share: { telegram: string; web: string; bot: string };
}
export const useRoom = create<{ room: RoomState | null; set: (r: RoomState | null) => void }>((set) => ({
  room: null,
  // remembered across reloads / reopening the Mini App, so a participant rejoins automatically
  set: (room) => { try { room ? localStorage.setItem('rb_room', room.id) : localStorage.removeItem('rb_room'); } catch { /* */ } set({ room }); },
}));

/**
 * Listening Together. Guests follow the host's track/position/pause via SSE;
 * the host's player pushes its state whenever it changes.
 */
export function RoomSync() {
  const room = useRoom((s) => s.room);
  const roomId = room?.id; const isHost = room?.is_host;
  useEffect(() => { if (!roomId) useRoomFx.getState().reset(); }, [roomId]);
  const lastPush = useRef('');
  const badTrack = useRef<string | null>(null);

  // reconnect after a reload: rejoin the room this device was in (if it is still open)
  useEffect(() => {
    let saved: string | null = null; try { saved = localStorage.getItem('rb_room'); } catch { /* */ }
    if (!saved || useRoom.getState().room) return;
    api<RoomState>(`/api/rooms/${saved}/join`, { method: 'POST' })
      .then((r) => { if (!useRoom.getState().room) { useRoom.getState().set(r); toast('Вы снова в совместном прослушивании', 'info'); } })
      .catch(() => { try { localStorage.removeItem('rb_room'); } catch { /* */ } });
  }, []);

  // subscribe to room events
  useEffect(() => {
    if (!roomId) return;
    const es = new EventSource(`/api/rooms/${roomId}/events?token=${encodeURIComponent(getToken() ?? '')}`);
    es.onmessage = (e) => {
      const st: RoomState = JSON.parse(e.data);
      useRoom.getState().set(st);
      if (!st.is_host) follow(st);
    };
    const data = (e: Event) => { try { return JSON.parse((e as MessageEvent).data); } catch { return null; } };
    const onRoomPage = () => location.pathname.startsWith('/room/');
    const myId = () => useAuth.getState().me?.id;
    es.addEventListener('history', (e) => { const d = data(e); if (d) useRoomFx.getState().setHistory(d.chat ?? [], d.suggestions ?? []); });
    es.addEventListener('reaction', (e) => { const d = data(e); if (d) { useRoomFx.getState().fly(d.emoji, d.user_id === myId() ? 'вы' : d.name); if (d.user_id !== myId()) haptic('light'); } });
    es.addEventListener('chat', (e) => { const d = data(e); if (d?.msg) useRoomFx.getState().addChat(d.msg, onRoomPage() || d.msg.user_id === myId()); });
    es.addEventListener('suggestions', (e) => { const d = data(e); if (d) useRoomFx.getState().setSuggestions(d.suggestions ?? []); });
    es.addEventListener('suggest', (e) => {
      const d = data(e); if (!d?.suggestion) return;
      useRoomFx.getState().addSuggestion(d.suggestion);
      if (useRoom.getState().room?.is_host && d.suggestion.user_id !== myId()) {
        toast(`${d.suggestion.name} предлагает «${d.suggestion.track.title}»`, 'info', { label: 'Включить', onClick: () => playSuggestion(roomId, d.suggestion) });
      }
    });
    es.addEventListener('closed', () => { toast('Хозяин закрыл комнату', 'info'); useRoom.getState().set(null); es.close(); });
    const hb = setInterval(() => api(`/api/rooms/${roomId}/heartbeat`, { method: 'POST' }).catch(() => {}), 45_000);
    return () => { es.close(); clearInterval(hb); };
  }, [roomId]);

  // host: push state changes — one request at a time, the latest state wins
  useEffect(() => {
    if (!roomId || !isHost) return;
    let inFlight = false, queued = false;
    const push = (force = false) => {
      const s = usePlayer.getState(); const t = s.queue[s.index];
      if (s.context?.type === 'game') return;            // a guessing game isn't broadcast to the room
      const key = `${t?.id}|${s.playing}|${Math.round(s.position / 4000)}`;
      if (!force && key === lastPush.current) return;
      if (t && t.id === badTrack.current) return;           // already explained for this track — no repeats
      if (inFlight) { queued = true; return; }
      inFlight = true; lastPush.current = key;
      api(`/api/rooms/${roomId}/state`, { body: { track_id: t?.id ?? null, position_ms: Math.round(s.position), is_playing: s.playing } })
        .then(() => { badTrack.current = null; })
        .catch((e: ApiError) => {
          if (e.status === 0) { lastPush.current = ''; return; }    // offline: retry on the next tick
          badTrack.current = t?.id ?? null;
          if (e.code === 'room_track_private' && t) {
            toast(e.message, 'info', { label: 'Открыть доступ', onClick: async () => {
              try { await api(`/api/tracks/${t.id}`, { method: 'PATCH', body: { visibility: 'unlisted' } }); usePlayer.getState().patchTrack(t.id, { visibility: 'unlisted' }); badTrack.current = null; toast('Трек доступен по ссылке — гости уже слушают'); push(true); }
              catch (err) { toast((err as Error).message, 'error'); }
            } });
          } else toast(e.message, 'error');
        })
        .finally(() => { inFlight = false; if (queued) { queued = false; push(true); } });
    };
    const unsub = usePlayer.subscribe((s, p) => {
      if (s.index !== p.index || s.playing !== p.playing || s.loadNonce !== p.loadNonce || Math.abs(s.position - p.position) > 2500) push(true);
    });
    const iv = setInterval(() => push(), 4000);
    push(true);
    return () => { unsub(); clearInterval(iv); };
  }, [roomId, isHost]);
  return null;
}

/** Host: play a listener's suggestion now (and drop it from the list). */
export function playSuggestion(roomId: string, sg: Suggestion) {
  usePlayer.getState().playTracks([sg.track], 0, { type: 'room', id: roomId, title: 'Слушаем вместе' });
  api(`/api/rooms/${roomId}/suggest/${sg.id}`, { method: 'DELETE' }).catch(() => {});
  useRoomFx.getState().setSuggestions(useRoomFx.getState().suggestions.filter((x) => x.id !== sg.id));
}

// guest side: one notice per problem, no endless retries of a track this device can't play
let lastTrackId: string | null = null;
let failedTrackId: string | null = null;
function follow(st: RoomState) {
  const p = usePlayer.getState();
  const cur = p.queue[p.index];
  const target = st.position_ms + (Date.now() - st.server_time) * (st.is_playing ? 1 : 0);
  if (!st.track) {
    if (lastTrackId) toast('Хозяин включил трек, который нельзя слушать вместе — ждём следующий', 'info');
    lastTrackId = null;
    if (p.playing && p.context?.type === 'room') p.setPlaying(false);
    return;
  }
  lastTrackId = st.track.id;
  if (cur?.id !== st.track.id) {
    failedTrackId = null;
    p.playTracks([st.track], 0, { type: 'room', id: st.id, title: 'Слушаем вместе' }, target);
    if (!st.is_playing) setTimeout(() => usePlayer.getState().setPlaying(false), 50);
    return;
  }
  if (p.error) {                       // this device can't play it (region, network…): tell once, then just wait
    if (failedTrackId !== st.track.id) { failedTrackId = st.track.id; toast(`У вас не воспроизводится «${st.track.title}»: ${p.error}`, 'error'); }
    return;
  }
  if (Math.abs(p.position - target) > 2500) p.seek(target);
  if (p.playing !== st.is_playing) p.setPlaying(st.is_playing);
}

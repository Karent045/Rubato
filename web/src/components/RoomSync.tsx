'use client';
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { api, getToken } from '@/lib/api';
import { usePlayer } from '@/store/player';
import { toast } from '@/store/ui';
import type { Track } from '@/lib/types';

export interface RoomState {
  id: string; host_id: number; is_host: boolean; is_playing: boolean; position_ms: number; server_time: number;
  track: Track | null; members: { id: number; name: string; avatar_url: string | null }[]; share: { telegram: string; web: string; bot: string };
}
export const useRoom = create<{ room: RoomState | null; set: (r: RoomState | null) => void }>((set) => ({ room: null, set: (room) => set({ room }) }));

/**
 * Listening Together. Guests follow the host's track/position/pause via SSE;
 * the host's player pushes its state whenever it changes.
 */
export function RoomSync() {
  const room = useRoom((s) => s.room);
  const roomId = room?.id; const isHost = room?.is_host;
  const lastPush = useRef('');
  const badTrack = useRef<string | null>(null);

  // subscribe to room events
  useEffect(() => {
    if (!roomId) return;
    const es = new EventSource(`/api/rooms/${roomId}/events?token=${encodeURIComponent(getToken() ?? '')}`);
    es.onmessage = (e) => {
      const st: RoomState = JSON.parse(e.data);
      useRoom.getState().set(st);
      if (!st.is_host) follow(st);
    };
    es.addEventListener('closed', () => { toast('Хозяин закрыл комнату', 'info'); useRoom.getState().set(null); es.close(); });
    const hb = setInterval(() => api(`/api/rooms/${roomId}/heartbeat`, { method: 'POST' }).catch(() => {}), 45_000);
    return () => { es.close(); clearInterval(hb); };
  }, [roomId]);

  // host: push state changes
  useEffect(() => {
    if (!roomId || !isHost) return;
    const push = (force = false) => {
      const s = usePlayer.getState(); const t = s.queue[s.index];
      const key = `${t?.id}|${s.playing}|${Math.round(s.position / 4000)}`;
      if (!force && key === lastPush.current) return;
      if (t && t.id === badTrack.current) return; // already told the host this track can't be shared
      lastPush.current = key;
      api(`/api/rooms/${roomId}/state`, { body: { track_id: t?.id ?? null, position_ms: Math.round(s.position), is_playing: s.playing } })
        .then(() => { badTrack.current = null; })
        .catch((e) => { badTrack.current = t?.id ?? null; toast(e.message, 'error'); });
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

function follow(st: RoomState) {
  const p = usePlayer.getState();
  const cur = p.queue[p.index];
  const target = st.position_ms + (Date.now() - st.server_time) * (st.is_playing ? 1 : 0);
  if (!st.track) { if (p.playing) p.setPlaying(false); return; }
  if (cur?.id !== st.track.id) { p.playTracks([st.track], 0, { type: 'room', id: st.id, title: 'Слушаем вместе' }, target); if (!st.is_playing) setTimeout(() => usePlayer.getState().setPlaying(false), 50); return; }
  if (Math.abs(p.position - target) > 2000) p.seek(target);
  if (p.playing !== st.is_playing) p.setPlaying(st.is_playing);
}

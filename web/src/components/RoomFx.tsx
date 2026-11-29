'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { create } from 'zustand';
import Link from '@/components/VLink';
import type { Track } from '@/lib/types';
import { useRoom } from './RoomSync';

const MotionLink = motion.create(Link);

export const REACTIONS = ['🔥', '❤️', '😂', '😍', '👏', '🎉', '💃', '🤯', '😭', '🥶'];
export interface ChatMsg { id: number; user_id: number; name: string; avatar_url: string | null; text: string; at: number }
export interface Suggestion { id: number; user_id: number; name: string; track: Track; at: number }
interface Fly { id: number; emoji: string; name: string; x: number; drift: number; size: number }

interface FxState {
  flies: Fly[]; chat: ChatMsg[]; suggestions: Suggestion[]; unread: number; bubble: ChatMsg | null;
  fly: (emoji: string, name: string) => void; addChat: (m: ChatMsg, onRoomPage: boolean) => void; reset: () => void;
  setHistory: (chat: ChatMsg[], s: Suggestion[]) => void; addSuggestion: (s: Suggestion) => void; setSuggestions: (s: Suggestion[]) => void; readAll: () => void;
}
let seq = 0;
export const useRoomFx = create<FxState>((set) => ({
  flies: [], chat: [], suggestions: [], unread: 0, bubble: null,
  fly: (emoji, name) => {
    const id = ++seq;
    set((s) => ({ flies: [...s.flies.slice(-24), { id, emoji, name, x: 8 + Math.random() * 30, drift: (Math.random() - 0.5) * 80, size: 34 + Math.random() * 18 }] }));
    setTimeout(() => set((s) => ({ flies: s.flies.filter((f) => f.id !== id) })), 3200);
  },
  addChat: (m, onRoomPage) => set((s) => (s.chat.some((x) => x.id === m.id) ? s : { chat: [...s.chat.slice(-59), m], unread: onRoomPage ? 0 : s.unread + 1, bubble: onRoomPage ? s.bubble : m })),
  setHistory: (chat, suggestions) => set({ chat, suggestions }),
  addSuggestion: (sg) => set((s) => ({ suggestions: [...s.suggestions.filter((x) => x.track.id !== sg.track.id), sg].slice(-20) })),
  setSuggestions: (suggestions) => set({ suggestions }),
  readAll: () => set({ unread: 0, bubble: null }),
  reset: () => set({ flies: [], chat: [], suggestions: [], unread: 0, bubble: null }),
}));

/** Reactions fly up over the whole app (you can be on any page while listening together); chat shows a short bubble. */
export function RoomReactions() {
  const flies = useRoomFx((s) => s.flies);
  const bubble = useRoomFx((s) => s.bubble);
  const path = usePathname();
  const roomId = useRoom((s) => s.room?.id);
  useEffect(() => { if (!bubble) return; const t = setTimeout(() => useRoomFx.setState({ bubble: null }), 4500); return () => clearTimeout(t); }, [bubble]);
  return (
    <>
      <div aria-hidden className="pointer-events-none fixed inset-0 z-[55] overflow-hidden">
        <AnimatePresence>
          {flies.map((f) => (
            <motion.div key={f.id} initial={{ y: 0, opacity: 0, scale: 0.4 }} animate={{ y: '-70vh', opacity: [0, 1, 1, 0], scale: [0.4, 1.2, 1, 0.9], x: [0, f.drift, -f.drift / 2] }} transition={{ duration: 3, ease: 'easeOut' }}
              className="absolute flex flex-col items-center" style={{ right: `${f.x}%`, bottom: '18vh' }}>
              <span style={{ fontSize: f.size }} className="drop-shadow-[0_6px_16px_rgba(0,0,0,.5)]">{f.emoji}</span>
              <span className="mt-0.5 max-w-[90px] truncate rounded-full bg-black/40 px-1.5 text-[10px] font-semibold text-white/90 backdrop-blur">{f.name}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {bubble && !path?.startsWith('/room/') && (
          <MotionLink key={bubble.id} href={roomId ? `/room/${roomId}` : '/'} onClick={() => useRoomFx.getState().readAll()}
            initial={{ x: 60, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 60, opacity: 0 }}
            className="fixed right-3 z-[56] max-w-[260px] rounded-2xl rounded-br-md bg-ink-800/95 px-3.5 py-2 text-sm shadow-card ring-1 ring-white/10 backdrop-blur"
            style={{ bottom: 'calc(var(--nav-h) + var(--mini-h) + var(--safe-bottom) + 20px)' }}>
            <span className="block text-[11px] font-bold text-ember-200">💬 {bubble.name}</span>
            <span className="line-clamp-2">{bubble.text}</span>
          </MotionLink>
        )}
      </AnimatePresence>
    </>
  );
}

'use client';
import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Loader2, Send } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/store/auth';
import { toast } from '@/store/ui';
import { haptic, openTgLink } from '@/lib/telegram';
import type { Me } from '@/lib/types';
import { Logo } from './AppShell';

/** Full-screen gate: the app is free, the only condition is joining the channel. */
export function SubscribeGate({ sub }: { sub: NonNullable<Me['subscription']> }) {
  const [checking, setChecking] = useState(false);
  const check = async (silent = false) => {
    setChecking(true);
    try {
      const s = await api<NonNullable<Me['subscription']>>('/api/subscription', { method: 'POST', body: {} });
      if (s.subscribed) { haptic('success'); if (!silent) toast('Спасибо за подписку! 🎉'); await useAuth.getState().refreshMe(); }
      else if (!silent) { haptic('error'); toast(`Пока не видим подписку на ${sub.channel}`); }
    } catch { /* ignore */ } finally { setChecking(false); }
  };
  // coming back from the channel → re-check automatically
  useEffect(() => {
    const f = () => { if (document.visibilityState === 'visible') check(true); };
    document.addEventListener('visibilitychange', f); window.addEventListener('focus', f);
    return () => { document.removeEventListener('visibilitychange', f); window.removeEventListener('focus', f); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="grid min-h-dvh place-items-center px-6 pt-[var(--content-top)] pb-[var(--safe-bottom)]">
      <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="glass w-full max-w-md rounded-[32px] p-7 text-center sm:p-9">
        <div className="flex justify-center"><Logo /></div>
        <div className="mx-auto mt-7 grid h-20 w-20 place-items-center rounded-[26px] bg-gradient-to-br from-ember to-wine-500 shadow-glow">
          <Send className="h-9 w-9 -translate-x-0.5 text-white" />
        </div>
        <h1 className="mt-6 font-display text-2xl font-bold sm:text-3xl">Подпишитесь на канал</h1>
        <p className="mt-3 text-fog">Rubato полностью бесплатный. Единственное условие — подписка на наш канал <b className="text-snow">{sub.channel}</b>. Там новости, обновления и подборки.</p>
        <button onClick={() => { haptic('medium'); openTgLink(sub.url!); }} className="btn-primary mt-7 h-14 w-full text-base"><Send className="h-5 w-5" />Подписаться на {sub.channel}</button>
        <button onClick={() => check()} disabled={checking} className="btn-ghost mt-3 h-12 w-full">{checking ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />}Я подписался</button>
        <p className="mt-5 text-xs text-fog-500">После подписки вернитесь сюда — проверка пройдёт автоматически.</p>
      </motion.div>
    </div>
  );
}

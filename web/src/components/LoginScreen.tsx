'use client';
import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Loader2, Send, Sparkles } from 'lucide-react';
import { useAuth } from '@/store/auth';
import { api, setToken, useApi } from '@/lib/api';
import { toastError } from '@/store/ui';
import { Logo } from './AppShell';

/** Browser sign-in (computer / phone browser). Inside Telegram the Mini App signs in automatically via initData. */
export function LoginScreen() {
  const { data: cfg } = useApi<{ bot_username: string; dev_auth: boolean; app_name: string }>('/api/config');
  const widget = useRef<HTMLDivElement>(null);
  const loginWith = useAuth((s) => s.loginWith);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!cfg?.bot_username || !widget.current) return;
    (window as any).onTelegramAuth = async (user: Record<string, string | number>) => {
      try { await loginWith('/api/auth/widget', user); } catch (e) { toastError(e); }
    };
    const s = document.createElement('script');
    s.src = 'https://telegram.org/js/telegram-widget.js?22';
    s.async = true;
    s.setAttribute('data-telegram-login', cfg.bot_username);
    s.setAttribute('data-size', 'large');
    s.setAttribute('data-radius', '14');
    s.setAttribute('data-onauth', 'onTelegramAuth(user)');
    s.setAttribute('data-request-access', 'write');
    widget.current.innerHTML = '';
    widget.current.appendChild(s);
  }, [cfg?.bot_username, loginWith]);

  // sign in with the bot: the app shows a code, the user confirms in Telegram, the app picks the session up by itself
  const isDesktopApp = typeof navigator !== 'undefined' && /RubatoDesktop/.test(navigator.userAgent);
  const [req, setReq] = useState<{ code: string; check: string; bot_url: string } | null>(null);
  const startBotLogin = async () => {
    try {
      const r = await api<{ code: string; check: string; bot_url: string }>('/api/auth/request', { method: 'POST', body: {} });
      setReq(r); window.open(r.bot_url, '_blank', 'noopener');
    } catch (e) { toastError(e); }
  };
  useEffect(() => {
    if (!req) return;
    let stop = false;
    const iv = setInterval(async () => {
      try {
        const r = await api<{ pending?: boolean; token?: string }>(`/api/auth/request/${req.code}`);
        if (r.token && !stop) { stop = true; clearInterval(iv); setToken(r.token); await useAuth.getState().refreshMe(); }
      } catch (e: any) { if (e?.status === 410 || e?.status === 404) { clearInterval(iv); setReq(null); toastError(e); } }
    }, 2000);
    return () => { stop = true; clearInterval(iv); };
  }, [req]);

  const dev = async () => { setBusy(true); try { await loginWith('/api/auth/dev', { tg_id: 1000001, first_name: 'Гость' }); } catch (e) { toastError(e); } finally { setBusy(false); } };

  return (
    <div className="grid min-h-dvh place-items-center px-5 py-10">
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-md">
        <div className="mb-8 flex justify-center"><Logo /></div>
        <div className="glass rounded-[32px] p-7 sm:p-9 shadow-card">
          <h1 className="font-display text-2xl font-bold leading-tight">Ваша музыка.<br /><span className="bg-gradient-to-r from-ember to-ember-200 bg-clip-text text-transparent">Везде одна.</span></h1>
          <p className="mt-3 text-sm text-fog">Войдите через Telegram — та же библиотека, плей-листы и история, что и в Mini App на телефоне.</p>
          <div className="mt-7 space-y-3">
            {req ? (
              <div className="rounded-2xl bg-white/[0.05] p-4 text-center">
                <div className="flex items-center justify-center gap-2 text-sm text-fog"><Loader2 className="h-4 w-4 animate-spin text-ember" />Подтвердите вход в Telegram</div>
                <div className="mt-2 font-display text-4xl font-bold tracking-[0.3em]">{req.check}</div>
                <p className="mt-2 text-xs text-fog">Бот покажет такой же код — нажмите там «Это я — войти». Приложение откроется само.</p>
                <div className="mt-3 flex justify-center gap-2">
                  <button onClick={() => window.open(req.bot_url, '_blank', 'noopener')} className="btn-ghost h-10 text-sm">Открыть бота ещё раз</button>
                  <button onClick={() => setReq(null)} className="btn-ghost h-10 text-sm">Отмена</button>
                </div>
              </div>
            ) : (
              <button onClick={startBotLogin} disabled={!cfg} className="btn-primary w-full h-12"><Send className="h-4 w-4" />Войти через Telegram</button>
            )}
            {!isDesktopApp && !req && <div ref={widget} className="flex min-h-[48px] justify-center" />}
            {cfg?.dev_auth && <button onClick={dev} disabled={busy} className="btn-primary w-full h-12"><Sparkles className="h-4 w-4" />Демо-вход (режим разработки)</button>}
          </div>
          <p className="mt-6 text-xs text-fog-500">Нажимая «Войти», вы подтверждаете, что загружаете только музыку, на которую у вас есть права.</p>
        </div>
      </motion.div>
    </div>
  );
}

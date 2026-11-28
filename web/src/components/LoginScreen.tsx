'use client';
import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Send, Sparkles } from 'lucide-react';
import { useAuth } from '@/store/auth';
import { useApi } from '@/lib/api';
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

  const dev = async () => { setBusy(true); try { await loginWith('/api/auth/dev', { tg_id: 1000001, first_name: 'Гость' }); } catch (e) { toastError(e); } finally { setBusy(false); } };

  return (
    <div className="grid min-h-dvh place-items-center px-5 py-10">
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-md">
        <div className="mb-8 flex justify-center"><Logo /></div>
        <div className="glass rounded-[32px] p-7 sm:p-9 shadow-card">
          <h1 className="font-display text-2xl font-bold leading-tight">Ваша музыка.<br /><span className="bg-gradient-to-r from-ember to-ember-200 bg-clip-text text-transparent">Везде одна.</span></h1>
          <p className="mt-3 text-sm text-fog">Войдите через Telegram — та же библиотека, плей-листы и история, что и в Mini App на телефоне.</p>
          <div className="mt-7 space-y-3">
            <div ref={widget} className="flex min-h-[48px] justify-center" />
            {cfg && (
              <a href={`https://t.me/${cfg.bot_username}?start=login`} target="_blank" rel="noopener noreferrer" className="btn-ghost w-full h-12">
                <Send className="h-4 w-4" />Получить ссылку для входа от бота
              </a>
            )}
            {cfg?.dev_auth && <button onClick={dev} disabled={busy} className="btn-primary w-full h-12"><Sparkles className="h-4 w-4" />Демо-вход (режим разработки)</button>}
          </div>
          <p className="mt-6 text-xs text-fog-500">Нажимая «Войти», вы подтверждаете, что загружаете только музыку, на которую у вас есть права.</p>
        </div>
      </motion.div>
    </div>
  );
}

'use client';
import { useEffect, useState, type ReactNode } from 'react';
import Link from '@/components/VLink';
import { usePathname, useRouter } from 'next/navigation';
import { clsx } from 'clsx';
import { motion } from 'framer-motion';
import { BarChart3, Clock, Disc3, Heart, Home, Library, Palette, Plus, Search, Settings, Shield, Sparkles, Upload, User, Users, Radio, Gamepad2, Trophy, ArrowDownToLine } from 'lucide-react';
import { useAuth } from '@/store/auth';
import { usePlayer } from '@/store/player';
import { engine } from '@/lib/engine';
import { initWave } from '@/lib/wave';
import { initHotkeys } from '@/lib/hotkeys';
import { initTelegram, backButton, inTelegram } from '@/lib/telegram';
import { MiniPlayer } from './player/MiniPlayer';
import { AchievementToasts } from './AchievementToasts';
import { RoomReactions } from './RoomFx';
import { FullPlayer } from './player/FullPlayer';
import { EmbedPlayer } from './player/EmbedPlayer';
import { SoundCloudHost } from './player/SoundCloudHost';
import { Sheets } from './Sheets';
import { Toasts } from './Toasts';
import { Cover, Spinner } from './ui';
import { LoginScreen } from './LoginScreen';
import { RoomSync } from './RoomSync';
import { useApi } from '@/lib/api';
import { Background } from './backgrounds/Background';
import { PageTransition } from './PageTransition';
import { SubscribeGate } from './SubscribeGate';
import { CommandPalette, usePalette } from './CommandPalette';
import { useNav } from './VLink';
import { initTouch } from '@/lib/touch';
import { AmbientGlow } from './AmbientGlow';

const NAV = [
  { href: '/', label: 'Главная', icon: Home },
  { href: '/search', label: 'Поиск', icon: Search },
  { href: '/catalog', label: 'Каталог', icon: Radio },
  { href: '/library', label: 'Моя музыка', icon: Library },
  { href: '/playlists', label: 'Плей-листы', icon: Disc3 },
  { href: '/favorites', label: 'Любимые треки', icon: Heart },
  { href: '/history', label: 'История', icon: Clock },
  { href: '/recent', label: 'Недавно добавленные', icon: Sparkles },
  { href: '/stats', label: 'Статистика', icon: BarChart3 },
  { href: '/room/new', label: 'Слушать вместе', icon: Users },
  { href: '/game', label: 'Угадай мелодию', icon: Gamepad2 },
  { href: '/import', label: 'Перенос из Spotify', icon: ArrowDownToLine },
  { href: '/achievements', label: 'Достижения', icon: Trophy },
  { href: '/appearance', label: 'Оформление', icon: Palette },
];
const MOBILE_NAV = [
  { href: '/', label: 'Главная', icon: Home },
  { href: '/search', label: 'Поиск', icon: Search },
  { href: '/upload', label: 'Добавить', icon: Plus, accent: true },
  { href: '/library', label: 'Медиатека', icon: Library },
  { href: '/profile', label: 'Профиль', icon: User },
];
const PUBLIC_PREFIXES = ['/auth', '/admin'];

function Backdrop() { return <Background />; }

export function Logo({ small }: { small?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2.5">
      <span className="relative grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-ember to-wine-500 shadow-glow">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none"><path d="M5 15c2-6 4-6 5 0s3 6 5 0 3-6 4-2" stroke="white" strokeWidth="2.4" strokeLinecap="round" /></svg>
      </span>
      {!small && <span className="font-display text-xl font-bold tracking-tight">Rubato</span>}
    </Link>
  );
}

function Sidebar() {
  const path = usePathname();
  const me = useAuth((s) => s.me);
  const { data } = useApi<{ items: { id: string; title: string }[] }>(me ? '/api/playlists' : null);
  const active = (h: string) => (h === '/' ? path === '/' : path.startsWith(h));
  return (
    <aside className="vt-side fixed bottom-[var(--player-h)] left-0 top-[var(--content-top)] z-30 hidden w-[248px] flex-col border-r border-white/[0.05] bg-ink-900/40 px-3 pt-6 backdrop-blur-xl lg:flex">
      <div className="flex items-center justify-between px-3"><Logo />
        <button onClick={() => usePalette.getState().set(true)} title="Быстрый переход (Ctrl+K)" aria-label="Быстрый переход" className="btn-icon h-9 w-9 border border-white/[0.07]"><Search className="h-4 w-4" /></button>
      </div>
      <Link href="/upload" className="btn-primary mx-2 mt-6 h-11"><Upload className="h-4 w-4" />Добавить музыку</Link>
      <nav className="mt-5 space-y-0.5">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className={clsx('group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-semibold transition', active(n.href) ? 'text-snow' : 'text-fog hover:text-snow hover:bg-white/[0.03]')}>
            {active(n.href) && <motion.span layoutId="nav-bg" className="absolute inset-0 -z-10 rounded-xl bg-gradient-to-r from-ember/[0.16] to-white/[0.03] ring-1 ring-inset ring-white/[0.05]" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
            {active(n.href) && <motion.span layoutId="nav-dot" className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-ember shadow-glow" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
            <n.icon className={clsx('h-5 w-5 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-6', active(n.href) && 'tab-pop text-ember')} />
            <span className="transition-transform duration-300 group-hover:translate-x-0.5">{n.label}</span>
          </Link>
        ))}
      </nav>
      <div className="mt-5 flex min-h-0 flex-1 flex-col">
        <div className="label px-3 pb-2">Мои плей-листы</div>
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto no-scrollbar">
          {data?.items.slice(0, 30).map((p) => (
            <Link key={p.id} href={`/playlist/${p.id}`} className={clsx('block truncate rounded-lg px-3 py-1.5 text-sm transition', path === `/playlist/${p.id}` ? 'text-snow' : 'text-fog hover:text-snow')}>{p.title}</Link>
          ))}
        </div>
      </div>
      {me && (
        <Link href="/profile" className="mb-3 mt-2 flex items-center gap-3 rounded-2xl p-2 hover:bg-white/[0.05]">
          <Cover src={me.avatar_url} seed={String(me.id)} className="h-9 w-9" rounded="rounded-full" />
          <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{me.name}</div><div className="truncate text-xs text-fog">{me.username ? `@${me.username}` : 'Профиль'}</div></div>
          <Settings className="h-4 w-4 text-fog" />
        </Link>
      )}
    </aside>
  );
}

function BottomNav() {
  const path = usePathname();
  const active = (h: string) => (h === '/' ? path === '/' : path.startsWith(h));
  return (
    <nav className="vt-nav fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.06] bg-ink-900/85 pb-[var(--safe-bottom)] backdrop-blur-2xl lg:hidden">
      <div className="mx-auto grid h-[var(--nav-h)] max-w-lg grid-cols-5">
        {MOBILE_NAV.map((n) => (
          <Link key={n.href} href={n.href} className={clsx('flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition', active(n.href) ? 'text-snow' : 'text-fog-500')}>
            {n.accent ? (
              <span className={clsx('press grid h-10 w-10 place-items-center rounded-2xl bg-gradient-to-br from-ember to-wine-500 text-white shadow-glow', active(n.href) && 'rotate-45')}><n.icon className="h-5 w-5" /></span>
            ) : (
              <span className="relative flex flex-col items-center gap-1 px-3 py-1">
                {active(n.href) && <motion.span layoutId="tab-pill" className="absolute inset-0 -z-10 rounded-2xl bg-white/[0.07]" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                <n.icon className={clsx('h-6 w-6', active(n.href) ? 'tab-pop text-ember drop-shadow-[0_0_8px_rgba(255,77,109,.6)]' : 'scale-100')} />
                <span className={clsx('transition-colors', active(n.href) && 'text-snow')}>{n.label}</span>
                {active(n.href) && <motion.span layoutId="tab-dot" className="absolute -bottom-1 h-1 w-1 rounded-full bg-ember shadow-glow" transition={{ type: 'spring', stiffness: 520, damping: 30 }} />}
              </span>
            )}
          </Link>
        ))}
      </div>
    </nav>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const status = useAuth((s) => s.status);
  const sub = useAuth((s) => s.me?.subscription);
  const error = useAuth((s) => s.error);
  const startPath = useAuth((s) => s.startPath);
  const hasTrack = usePlayer((s) => s.index >= 0 && s.context?.type !== 'game');
  const path = usePathname();
  const router = useRouter();
  const nav = useNav();
  const [booted, setBooted] = useState(false);

  useEffect(() => { initTelegram(); engine.init(); initWave(); initTouch(); initHotkeys((p) => nav.push(p)); useAuth.getState().boot().finally(() => setBooted(true)); }, []);
  // deep link from Telegram start_param (t.me/bot?startapp=track_ID)
  useEffect(() => { if (status === 'authed' && startPath) { router.replace(startPath); useAuth.setState({ startPath: null }); } }, [status, startPath, router]);
  // Telegram BackButton on inner pages
  useEffect(() => {
    if (!inTelegram()) return;
    const root = ['/', '/search', '/library', '/profile', '/upload'].includes(path);
    return backButton(!root, () => nav.back());
  }, [path, router]);

  if (PUBLIC_PREFIXES.some((p) => path.startsWith(p))) return <><Backdrop />{children}<Toasts /></>;
  if (!booted || status === 'loading') return <Splash />;
  if (status === 'error') return <div className="grid min-h-dvh place-items-center p-6 text-center"><Backdrop /><div><Logo /><p className="mt-6 font-semibold">Не удалось войти</p><p className="mt-1 text-sm text-fog">{error}</p><button className="btn-primary mt-5" onClick={() => location.reload()}>Повторить</button></div></div>;
  if (status === 'guest') return <><Backdrop /><LoginScreen /><Toasts /></>;
  if (sub?.required && !sub.subscribed) return <><Backdrop /><SubscribeGate sub={sub} /><Toasts /></>;

  return (
    <>
      <Backdrop />
      <AmbientGlow />
      <Sidebar />
      <main className={clsx('min-h-dvh lg:pl-[248px]', hasTrack ? 'pb-[calc(var(--nav-h)+var(--mini-h)+var(--safe-bottom)+var(--sc-h,0px)+28px)] lg:pb-[calc(var(--player-h)+var(--sc-h,0px)+24px)]' : 'pb-[calc(var(--nav-h)+var(--safe-bottom)+20px)] lg:pb-10')}>
        <div className="vt-main mx-auto w-full max-w-[1400px] px-4 pt-[calc(var(--content-top)+16px)] sm:px-6 lg:px-10 lg:pt-[calc(var(--content-top)+32px)]">
          <Maintenance />
          <PageTransition>{children}</PageTransition>
        </div>
      </main>
      <MiniPlayer />
      <BottomNav />
      <FullPlayer />
      <EmbedPlayer />
      <SoundCloudHost />
      <Sheets />
      <RoomSync />
      <RoomReactions />
      <AchievementToasts />
      <CommandPalette />
      <Toasts />
    </>
  );
}

/** Boot screen: the logo's wave draws itself while rings pulse out. */
function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center"><Backdrop />
      <div className="flex flex-col items-center gap-6">
        <span className="relative grid h-20 w-20 place-items-center">
          <span className="splash-ring absolute inset-0 rounded-[26px] border-2 border-ember/60" />
          <span className="splash-ring absolute inset-0 rounded-[26px] border-2 border-ember/40 [animation-delay:.6s]" />
          <span className="splash-logo relative grid h-20 w-20 place-items-center rounded-[26px] bg-gradient-to-br from-ember to-wine-500">
            <svg viewBox="0 0 24 24" className="h-11 w-11" fill="none"><path className="splash-wave" d="M5 15c2-6 4-6 5 0s3 6 5 0 3-6 4-2" stroke="white" strokeWidth="2.4" strokeLinecap="round" /></svg>
          </span>
        </span>
        <span className="font-display text-2xl font-bold tracking-tight">Rubato</span>
      </div>
    </div>
  );
}

function Maintenance() {
  const { data } = useApi<{ maintenance_message: string }>('/api/config');
  if (!data?.maintenance_message) return null;
  return <div className="mb-5 rounded-2xl border border-ember/30 bg-ember/10 px-4 py-3 text-sm text-ember-200">{data.maintenance_message}</div>;
}

export function AdminLink() { return <Link href="/admin" className="inline-flex items-center gap-1 text-xs text-fog-500 hover:text-fog"><Shield className="h-3 w-3" />Администрирование</Link>; }

/* Thin wrapper around Telegram WebApp SDK (loaded via <Script> in layout). Safe to call outside Telegram. */
type TG = any;
export const tg = (): TG | null => (typeof window !== 'undefined' && (window as any).Telegram?.WebApp?.initData ? (window as any).Telegram.WebApp : null);
export const inTelegram = () => !!tg();

export function initTelegram() {
  const w = tg();
  if (!w) return;
  try {
    w.ready();
    w.expand();
    w.setHeaderColor?.('#0a0507');
    w.setBackgroundColor?.('#0a0507');
    w.setBottomBarColor?.('#0a0507');
    w.disableVerticalSwipes?.();
    // On computers (Telegram Desktop, macOS app, Telegram Web) open full screen right away
    // instead of the small phone-sized window. Phones keep the normal expanded mode.
    if (isDesktopTelegram() && !w.isFullscreen && w.isVersionAtLeast?.('8.0')) {
      w.onEvent?.('fullscreenFailed', () => { /* not supported on this client — stay expanded */ });
      try { w.requestFullscreen?.(); } catch { /* ignore */ }
    }
    const applyInsets = () => {
      const r = document.documentElement.style;
      const s = w.safeAreaInset ?? {}; const c = w.contentSafeAreaInset ?? {};
      r.setProperty('--tg-safe-area-inset-top', `${s.top ?? 0}px`);
      r.setProperty('--tg-safe-area-inset-bottom', `${s.bottom ?? 0}px`);
      r.setProperty('--tg-content-safe-area-inset-top', `${c.top ?? 0}px`);
    };
    applyInsets();
    w.onEvent?.('safeAreaChanged', applyInsets);
    w.onEvent?.('contentSafeAreaChanged', applyInsets);
    w.onEvent?.('fullscreenChanged', applyInsets);
  } catch { /* older clients */ }
}

const DESKTOP_APPS = ['tdesktop', 'macos', 'unigram'];
export function isDesktopTelegram() {
  const p = tg()?.platform as string | undefined;
  if (p && DESKTOP_APPS.includes(p)) return true;
  // Telegram Web (web.telegram.org) runs on phones too: only treat it as desktop with a mouse and a wide screen
  return !!p?.startsWith('web') && matchMedia('(pointer: fine)').matches && window.screen.width >= 900;
}

export const startParam = (): string | null => tg()?.initDataUnsafe?.start_param ?? null;

export function haptic(kind: 'light' | 'medium' | 'success' | 'error' | 'select' = 'light') {
  const h = tg()?.HapticFeedback;
  if (!h) return;
  try {
    if (kind === 'success' || kind === 'error') h.notificationOccurred(kind);
    else if (kind === 'select') h.selectionChanged();
    else h.impactOccurred(kind);
  } catch { /* noop */ }
}

export function openTgLink(url: string) {
  const w = tg();
  if (w?.openTelegramLink && /^https:\/\/t\.me\//.test(url)) w.openTelegramLink(url);
  else window.open(url, '_blank', 'noopener');
}
export function shareToTelegram(url: string, text: string) {
  openTgLink(`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`);
}

export function backButton(show: boolean, onClick?: () => void) {
  const b = tg()?.BackButton;
  if (!b) return () => {};
  if (show && onClick) { b.show(); b.onClick(onClick); return () => { b.offClick(onClick); }; }
  b.hide();
  return () => {};
}

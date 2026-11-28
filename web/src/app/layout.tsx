import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import '@fontsource-variable/unbounded';
import '@fontsource-variable/manrope';
import './globals.css';
import { AppShell } from '@/components/AppShell';

export const metadata: Metadata = {
  title: 'Rubato — ваша музыка',
  description: 'Музыкальная платформа в Telegram: плеер, плей-листы, тексты песен и обмен треками.',
  icons: { icon: '/icon.svg' },
  manifest: '/manifest.webmanifest',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, viewportFit: 'cover', themeColor: '#0a0507' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <head><Script src="https://telegram.org/js/telegram-web-app.js?57" strategy="beforeInteractive" /></head>
      <body><AppShell>{children}</AppShell></body>
    </html>
  );
}

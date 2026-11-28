'use client';
/**
 * Story pictures (1080×1920): a track card, a game result, «Итоги».
 * Inside Telegram the picture goes straight into the story editor (shareToStory needs a public link,
 * so it's uploaded first); elsewhere — the system share sheet or a download.
 */
import { api } from './api';
import { tg } from './telegram';
import { toast } from '@/store/ui';

export const W = 1080, H = 1920;
export const FONT_DISPLAY = '"Unbounded Variable", system-ui, sans-serif';
export const FONT_BODY = '"Manrope Variable", system-ui, sans-serif';

export function canvas() {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  return { c, g: c.getContext('2d')! };
}

export function loadImage(src?: string | null): Promise<HTMLImageElement | null> {
  return new Promise((res) => {
    if (!src) return res(null);
    const im = new Image(); im.crossOrigin = 'anonymous';
    // a picture without CORS would "taint" the canvas and make it unexportable — skip such images
    im.onload = () => { try { const t = document.createElement('canvas'); t.width = t.height = 1; const x = t.getContext('2d')!; x.drawImage(im, 0, 0, 1, 1); x.getImageData(0, 0, 1, 1); res(im); } catch { res(null); } };
    im.onerror = () => res(null); im.src = src;
    setTimeout(() => res(null), 6000);
  });
}

export function brandBackground(g: CanvasRenderingContext2D) {
  const bg = g.createRadialGradient(250, 250, 50, 540, 900, 1400); bg.addColorStop(0, '#7a0d22'); bg.addColorStop(0.45, '#2a0711'); bg.addColorStop(1, '#0a0507');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(900, 1650, 10, 900, 1650, 700); glow.addColorStop(0, 'rgba(255,77,109,.45)'); glow.addColorStop(1, 'rgba(255,77,109,0)');
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
}

/** Cuts text to fit maxWidth, with an ellipsis. */
export function fit(g: CanvasRenderingContext2D, text: string, maxWidth: number) {
  if (g.measureText(text).width <= maxWidth) return text;
  let s = text; while (s.length > 1 && g.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/** Wraps text into at most `lines` lines; the last line gets an ellipsis if the text doesn't fit. */
export function wrap(g: CanvasRenderingContext2D, text: string, maxWidth: number, lines = 2) {
  const words = text.split(/\s+/).filter(Boolean); const out: string[] = []; let cur = '';
  for (let i = 0; i < words.length; i++) {
    const next = cur ? `${cur} ${words[i]}` : words[i];
    if (g.measureText(next).width <= maxWidth || !cur) { cur = next; continue; }
    out.push(fit(g, cur, maxWidth));
    if (out.length === lines - 1) { cur = words.slice(i).join(' '); break; }
    cur = words[i];
  }
  out.push(fit(g, cur, maxWidth));
  return out;
}

export const storySupported = () => { const w = tg(); return !!(w?.shareToStory && w.isVersionAtLeast?.('7.8')); };

/**
 * mode 'story': Telegram story editor (falls back to 'file' outside Telegram).
 * mode 'file': system share sheet with the picture, or a download.
 */
export async function sharePicture(c: HTMLCanvasElement, o: { mode: 'story' | 'file'; filename: string; title: string; text?: string; link?: { url: string; name: string } }) {
  if (o.mode === 'story' && storySupported()) {
    try {
      const { url } = await api<{ url: string }>('/api/share/image', { body: { data: c.toDataURL('image/jpeg', 0.9) } });
      const w = tg();
      const premium = !!w?.initDataUnsafe?.user?.is_premium;
      w.shareToStory(url, { text: o.text?.slice(0, 200), ...(premium && o.link ? { widget_link: o.link } : {}) });
      return;
    } catch (e: any) { toast(e?.message ?? 'Не удалось подготовить историю', 'error'); return; }
  }
  const blob: Blob | null = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (!blob) return;
  const file = new File([blob], o.filename, { type: 'image/png' });
  try {
    if ((navigator as any).canShare?.({ files: [file] })) { await (navigator as any).share({ files: [file], title: o.title, text: o.text }); return; }
  } catch { return; /* cancelled */ }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = o.filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Картинка сохранена — отправьте её в сторис или друзьям');
}

/** «Сейчас слушаю» — a track card with a blurred cover backdrop. */
export async function trackStory(t: { title: string; artist: string; cover_url: string | null }) {
  const { c, g } = canvas();
  await document.fonts.ready;
  brandBackground(g);
  const cover = await loadImage(t.cover_url);
  if (cover) {
    g.save(); g.filter = 'blur(60px) saturate(1.4) brightness(0.55)'; g.drawImage(cover, -300, -200, W + 600, H + 400); g.restore();
    const shade = g.createLinearGradient(0, 0, 0, H); shade.addColorStop(0, 'rgba(10,5,7,.2)'); shade.addColorStop(0.6, 'rgba(10,5,7,.55)'); shade.addColorStop(1, 'rgba(10,5,7,.92)');
    g.fillStyle = shade; g.fillRect(0, 0, W, H);
  }
  g.fillStyle = '#ffb3c3'; g.font = `800 36px ${FONT_BODY}`; g.fillText('🎧 СЕЙЧАС СЛУШАЮ', 110, 250);
  const size = 760, x = (W - size) / 2, y = 340;
  g.save(); g.shadowColor = 'rgba(255,77,109,.55)'; g.shadowBlur = 120; g.fillStyle = '#2a0711'; g.beginPath(); g.roundRect(x, y, size, size, 56); g.fill(); g.restore();
  g.save(); g.beginPath(); g.roundRect(x, y, size, size, 56); g.clip();
  if (cover) g.drawImage(cover, x, y, size, size);
  else { const gr = g.createLinearGradient(x, y, x + size, y + size); gr.addColorStop(0, '#ff4d6d'); gr.addColorStop(1, '#5a0f24'); g.fillStyle = gr; g.fillRect(x, y, size, size); g.fillStyle = 'rgba(255,255,255,.85)'; g.font = `800 260px ${FONT_DISPLAY}`; g.textAlign = 'center'; g.fillText('♪', W / 2, y + size / 2 + 90); g.textAlign = 'left'; }
  g.restore();
  // fake progress line + "playing" bars
  const by = y + size + 110;
  g.fillStyle = '#fff'; g.font = `800 76px ${FONT_DISPLAY}`;
  const titleLines = wrap(g, t.title, W - 220, 2);
  titleLines.forEach((l, i) => g.fillText(l, 110, by + i * 92));
  const ay = by + titleLines.length * 92 + 10;
  g.fillStyle = '#d9c3ca'; g.font = `600 48px ${FONT_BODY}`; g.fillText(fit(g, t.artist, W - 220), 110, ay);
  const py = ay + 90;
  g.fillStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.roundRect(110, py, W - 220, 10, 5); g.fill();
  g.fillStyle = '#ff4d6d'; g.beginPath(); g.roundRect(110, py, (W - 220) * 0.38, 10, 5); g.fill();
  g.beginPath(); g.arc(110 + (W - 220) * 0.38, py + 5, 18, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
  [38, 70, 50, 86, 44].forEach((h, i) => { g.fillStyle = '#ff4d6d'; g.beginPath(); g.roundRect(110 + i * 26, 1810 - h, 14, h, 7); g.fill(); });
  g.fillStyle = '#fff'; g.font = `800 44px ${FONT_DISPLAY}`; g.fillText('Rubato', 260, 1806);
  g.fillStyle = '#ffb3c3'; g.font = `700 34px ${FONT_BODY}`; g.textAlign = 'right'; g.fillText('@RubatoSy_bot', W - 110, 1806); g.textAlign = 'left';
  return c;
}

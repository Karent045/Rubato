'use client';
import { useEffect, useState } from 'react';

/** The cover's main colour ("r,g,b") — the whole player is tinted with it. */
const tintCache = new Map<string, string | null>();
export function useCoverTint(url?: string | null) {
  const [c, setC] = useState<string | null>(url ? tintCache.get(url) ?? null : null);
  useEffect(() => {
    if (!url) { setC(null); return; }
    if (tintCache.has(url)) { setC(tintCache.get(url)!); return; }
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const cv = document.createElement('canvas'); cv.width = cv.height = 24; const g = cv.getContext('2d')!; g.drawImage(im, 0, 0, 24, 24);
        const d = g.getImageData(0, 0, 24, 24).data; let r = 0, gg = 0, b = 0, wsum = 0;
        for (let i = 0; i < d.length; i += 4) {
          const R = d[i], G = d[i + 1], B = d[i + 2]; const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
          const sat = mx ? (mx - mn) / mx : 0; const wgt = 0.15 + sat * sat * (mx > 40 && mx < 250 ? 1 : 0.2);   // prefer vivid colours
          r += R * wgt; gg += G * wgt; b += B * wgt; wsum += wgt;
        }
        let [R, G, B] = [r / wsum, gg / wsum, b / wsum];
        const mx = Math.max(R, G, B) || 1; const k = Math.min(1.9, 200 / mx); [R, G, B] = [R * k, G * k, B * k];   // lift dark covers
        const v = `${Math.round(R)},${Math.round(G)},${Math.round(B)}`; tintCache.set(url, v); setC(v);
      } catch { tintCache.set(url, null); setC(null); }
    };
    im.onerror = () => { tintCache.set(url, null); setC(null); };
    im.src = url;
  }, [url]);
  return c;
}

export interface LyricLine { t: number; text: string; words?: { t: number; w: string }[] }

/** Parses LRC ([mm:ss.xx] text). Returns null when no timestamps are present. */
export function parseLrc(input: string): LyricLine[] | null {
  const out: LyricLine[] = [];
  const re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  for (const raw of input.split(/\r?\n/)) {
    const stamps: number[] = [];
    let m: RegExpExecArray | null;
    re.lastIndex = 0;
    let lastIdx = 0;
    while ((m = re.exec(raw))) {
      const frac = m[3] ? Number(m[3].padEnd(3, '0').slice(0, 3)) : 0;
      stamps.push(Number(m[1]) * 60000 + Number(m[2]) * 1000 + frac);
      lastIdx = re.lastIndex;
    }
    if (!stamps.length) continue;
    let text = raw.slice(lastIdx).trim();
    // enhanced LRC: <mm:ss.xx>word timings inside the line → karaoke highlighting by real word times
    let words: { t: number; w: string }[] | undefined;
    if (/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/.test(text)) {
      words = [];
      const wre = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>([^<]*)/g; let w: RegExpExecArray | null;
      while ((w = wre.exec(text))) { const ms = Number(w[1]) * 60000 + Number(w[2]) * 1000 + (w[3] ? Number(w[3].padEnd(3, '0').slice(0, 3)) : 0); for (const part of w[4].split(/\s+/).filter(Boolean)) words.push({ t: ms, w: part }); }
      text = text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      if (!words.length) words = undefined;
    }
    for (const t of stamps) out.push(words ? { t, text, words } : { t, text });
  }
  if (!out.length) return null;
  return out.sort((a, b) => a.t - b.t);
}
export function lrcToPlain(lines: LyricLine[]) { return lines.map((l) => l.text).join('\n'); }

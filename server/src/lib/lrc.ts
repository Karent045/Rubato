export interface LyricLine { t: number; text: string }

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
    const text = raw.slice(lastIdx).trim();
    for (const t of stamps) out.push({ t, text });
  }
  if (!out.length) return null;
  return out.sort((a, b) => a.t - b.t);
}
export function lrcToPlain(lines: LyricLine[]) { return lines.map((l) => l.text).join('\n'); }

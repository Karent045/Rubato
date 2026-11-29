/**
 * What a lyric line is about → a little live widget under the lyrics (like iOS widgets reacting to the song):
 * «дождь» → weather with rain, «блики/солнце» → brightness, «деньги» → a falling chart, «сердце/раны» → pulse…
 * Matching is by word stems (Russian + English), so «деньги / денег / бабки / money» all hit the same cue.
 */
export type CueKind = 'rain' | 'snow' | 'sun' | 'money' | 'heart' | 'rings' | 'fly' | 'clock' | 'speed' | 'fire' | 'message' | 'photo' | 'search';
export interface Cue { kind: CueKind; re: RegExp; color: string }

// Russian stems take any ending; English words must match whole. No lookbehind (old iOS WebViews lack it).
const w = (stems: string, exact = '') => new RegExp(`(?:^|[^\\p{L}])(${[stems && `(?:${stems})[\\p{L}]*`, exact && `(?:${exact})(?![\\p{L}])`].filter(Boolean).join('|')})`, 'iu');

export const CUES: Cue[] = [
  { kind: 'rain', re: w('дожд|ливн|ливен|гроз|лужи|лужа', 'rain|raining|storm|thunder'), color: '#7cc4ff' },
  { kind: 'snow', re: w('снег|снеж|зим|мороз|холод|лёд|льд', 'snow|winter|cold|ice|frozen'), color: '#bfe3ff' },
  { kind: 'sun', re: w('солн|блик|ослеп|свет|ярк', 'sun|sunshine|shine|shining|bright|light|lights'), color: '#ffd23f' },
  { kind: 'money', re: w('деньг|денег|бабк|бабл|кэш|кеш|налич|доллар|рубл|евро|миллион|лям|богат|бабос', 'money|cash|rich|dollars?|bands|racks|bag|bags|millions?'), color: '#ff5c7a' },
  { kind: 'heart', re: w('сердц|сердеч|любл|любов|любим|раны|рану|ранен|лечит|пульс', 'heart|hearts|love|loving|wounds?|pulse'), color: '#ff4d6d' },
  { kind: 'rings', re: w('уровен|уровн|сильн|сила|силы|лучш|побед|чемпион|недосяга|топов', 'level|win|winner|winning|top|best|power|goat|champion'), color: '#a3ff5c' },
  { kind: 'fly', re: w('летя|летит|летел|летать|улета|полет|полёт|птиц|крыль|небо|неба|небес|облак|далек|далёк', 'fly|flying|bird|birds|sky|wings|away'), color: '#5cd3ff' },
  { kind: 'clock', re: w('ночь|ночи|ночью|ночн|время|времен|часы|часов|утро|утром|рассвет|полноч', 'night|tonight|time|clock|midnight|morning'), color: '#c9b6ff' },
  { kind: 'speed', re: w('скорост|газу|гоню|гонк|тачк|машин|дрифт|трасс|мотор|педал', 'speed|race|racing|drive|driving|cars?|drift|gas'), color: '#ff9f43' },
  { kind: 'fire', re: w('огон|огн|пламя|горю|горит|жара|пожар|пыла', 'fire|burn|burning|flame|flames'), color: '#ff7a1a' },
  { kind: 'message', re: w('телефон|звонк|звонит|позвони|сообщен|смс|пиши|напиш|переписк', 'phone|call|calling|text|texting|message|dm'), color: '#4cd964' },
  { kind: 'photo', re: w('фот|снимк|камер|кадр|селфи', 'photo|photos|picture|camera|selfie'), color: '#ffb3c1' },
];

/** The cue of a line (first match) and the matched word, or a "search" cue for questions. */
export function cueFor(text: string): { cue: Cue; word: string } | null {
  for (const c of CUES) { const m = text.match(c.re); if (m) return { cue: c, word: m[1] }; }
  if (/\?\s*$/.test(text) && text.length > 8) return { cue: { kind: 'search', re: /$^/, color: '#ffffff' }, word: '' };
  return null;
}

/** Which words of a line are the "key" ones (get the accent colour while sung). */
export function keyWords(text: string): Map<number, string> {
  const out = new Map<number, string>();
  text.split(/\s+/).forEach((tok, i) => { for (const c of CUES) if (c.re.test(tok)) { out.set(i, c.color); break; } });
  return out;
}

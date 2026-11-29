/**
 * «Вайбы» — the mood playlists, the way people actually listen: «Депрессия», «КС2», «В качалку»…
 * Each vibe is filled from SoundCloud by its queries (see sc-curate) plus tracks people tag with it.
 * `legacy` = old mood ids that were merged into this vibe (kept so old links and data still work).
 */
export interface Vibe { id: string; title: string; subtitle: string; emoji: string; colors: [string, string]; queries: string[]; legacy?: string[] }

export const MOODS: Vibe[] = [
  { id: 'depression', title: 'Депрессия', subtitle: 'Грустный рэп и мысли в 3 ночи', emoji: '🥀', colors: ['#3b4a8f', '#0b0d1f'], queries: ['грустный рэп', 'депрессивный рэп', 'грустные треки рэп', 'emo rap', 'грустный рэп про любовь'], legacy: ['sad'] },
  { id: 'cs2', title: 'КС2', subtitle: 'Катка, клатч и фонк в ушах', emoji: '🎯', colors: ['#f59e0b', '#2a1300'], queries: ['cs2 phonk', 'csgo music', 'gaming phonk', 'brazilian phonk', 'cs go phonk'] },
  { id: 'gym', title: 'В качалку', subtitle: 'Жим лёжа под агрессивный фонк', emoji: '🏋️', colors: ['#e11d48', '#2a0410'], queries: ['gym phonk', 'workout rap', 'aggressive phonk', 'phonk для качалки'], legacy: ['workout'] },
  { id: 'drift', title: 'Ночной дрифт', subtitle: 'Неон, пустые трассы и бас', emoji: '🏎️', colors: ['#7c3aed', '#0d0420'], queries: ['drift phonk', 'night drive phonk', 'synthwave night drive', 'phonk night'], legacy: ['night'] },
  { id: 'taxi', title: 'Плачу в такси', subtitle: 'Огни города и мысли о ней', emoji: '🚕', colors: ['#f472b6', '#1f0718'], queries: ['грустные песни о любви', 'грустная песня', 'грустные песни', 'грустный трек о любви'] },
  { id: 'block', title: 'Пацанский вайб', subtitle: 'Бэнгеры на районе', emoji: '🧢', colors: ['#22c55e', '#04140a'], queries: ['русский рэп хиты', 'russian drill', 'russian trap', 'русский рэп бэнгер'] },
  { id: 'love', title: 'Влюбился', subtitle: 'Бабочки в животе', emoji: '💘', colors: ['#ff6b8b', '#3a0a1c'], queries: ['песни о любви', 'love songs', 'r&b love', 'романтичные песни'], legacy: ['romance'] },
  { id: 'party', title: 'Тусовка', subtitle: 'Громче, ещё громче!', emoji: '🪩', colors: ['#06b6d4', '#03141c'], queries: ['party hits', 'club mix', 'вечеринка хиты', 'dance hits'], legacy: ['energy'] },
  { id: 'tiktok', title: 'Залетело в ТикТок', subtitle: 'Звуки, которые все крутят', emoji: '📱', colors: ['#ff0050', '#00151a'], queries: ['tiktok songs', 'тренды тик ток', 'tiktok viral', 'speed up songs'] },
  { id: 'anime', title: 'Аниме вайб', subtitle: 'Опенинги и японский сити-поп', emoji: '🌸', colors: ['#fb7185', '#1e0b2b'], queries: ['anime opening', 'anime phonk', 'japanese city pop', 'anime songs'] },
  { id: 'study', title: 'Сессия', subtitle: 'Учёба без отвлечений', emoji: '📚', colors: ['#0ea5e9', '#06121c'], queries: ['lofi study', 'lofi hip hop beats', 'deep focus music', 'chillhop'], legacy: ['focus'] },
  { id: 'sleep', title: 'Перед сном', subtitle: 'Тихо и мягко', emoji: '🌙', colors: ['#6366f1', '#070718'], queries: ['sleep music', 'chill music', 'relaxing piano', 'lofi sleep'], legacy: ['calm'] },
  { id: 'nostalgia', title: 'Ностальгия 2000-х', subtitle: 'То, что играло в маршрутке', emoji: '📼', colors: ['#eab308', '#1a1203'], queries: ['хиты 2000х', 'русские хиты 2000', 'песни нулевых', 'хиты 2000-х русские'] },
];
export const MOOD_IDS = MOODS.map((m) => m.id) as [string, ...string[]];
/** old id → vibe (for links from before the rename and for Jamendo tag mapping) */
export const LEGACY: Record<string, string> = Object.fromEntries(MOODS.flatMap((m) => (m.legacy ?? []).map((l) => [l, m.id])));
LEGACY.party = 'party';
export const normalizeMood = (id: string | null | undefined) => (id ? (MOOD_IDS.includes(id) ? id : LEGACY[id] ?? null) : null);
/** Tracks of a vibe: tagged with it, or picked for it by the SoundCloud curation. */
export const moodSql = (alias: string, param: string) => `(${alias}.mood = ${param} OR coalesce(${alias}.embed->'curated', '[]'::jsonb) ? ${param})`;
/** What the client gets (no search queries). */
export const publicMoods = () => MOODS.map(({ queries: _q, legacy: _l, ...m }) => m);
/** Accepts new vibe ids and the old mood ids (older app builds), stores the vibe. */
import { z } from 'zod';
export const moodInput = z.string().max(30).transform((v, ctx) => { const m = normalizeMood(v); if (!m) { ctx.addIssue({ code: 'custom', message: 'Неизвестный вайб' }); return z.NEVER; } return m; });

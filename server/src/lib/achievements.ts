import { q, one } from '../db/index.js';

/** Days are counted in Moscow time — most listeners are there, and a "day" should end at their midnight. */
const TZ = 'Europe/Moscow';

export interface AchievementDef { code: string; emoji: string; title: string; desc: string; goal: number; metric: keyof Metrics; tier: 1 | 2 | 3 }
interface Metrics {
  plays: number; hours: number; tracks: number; artists: number; night: number; morning: number; streak_best: number;
  likes: number; playlists: number; uploads: number; hosted: number; wave: number; games: number; game_best: number; perfect: number; challenges: number;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { code: 'first_play', emoji: '🎧', title: 'Первый трек', desc: 'Включить музыку в Rubato', goal: 1, metric: 'plays', tier: 1 },
  { code: 'hours_10', emoji: '⏱', title: '10 часов музыки', desc: 'Наслушать 10 часов', goal: 10, metric: 'hours', tier: 1 },
  { code: 'hours_100', emoji: '🔊', title: 'Меломан', desc: 'Наслушать 100 часов', goal: 100, metric: 'hours', tier: 3 },
  { code: 'tracks_100', emoji: '💯', title: 'Сотня', desc: 'Послушать 100 разных треков', goal: 100, metric: 'tracks', tier: 2 },
  { code: 'artists_50', emoji: '🧭', title: 'Исследователь', desc: 'Послушать 50 разных исполнителей', goal: 50, metric: 'artists', tier: 2 },
  { code: 'night_owl', emoji: '🦉', title: 'Ночная сова', desc: '20 треков между полуночью и 5 утра', goal: 20, metric: 'night', tier: 1 },
  { code: 'early_bird', emoji: '🌅', title: 'Ранняя пташка', desc: '20 треков между 5 и 8 утра', goal: 20, metric: 'morning', tier: 1 },
  { code: 'streak_3', emoji: '🔥', title: 'В ритме', desc: 'Слушать музыку 3 дня подряд', goal: 3, metric: 'streak_best', tier: 1 },
  { code: 'streak_7', emoji: '⚡', title: 'Неделя без пауз', desc: '7 дней подряд', goal: 7, metric: 'streak_best', tier: 2 },
  { code: 'streak_30', emoji: '👑', title: 'Месяц в эфире', desc: '30 дней подряд', goal: 30, metric: 'streak_best', tier: 3 },
  { code: 'likes_10', emoji: '❤️', title: 'Ценитель', desc: 'Добавить 10 треков в избранное', goal: 10, metric: 'likes', tier: 1 },
  { code: 'likes_100', emoji: '💖', title: 'Коллекционер', desc: '100 треков в избранном', goal: 100, metric: 'likes', tier: 3 },
  { code: 'curator', emoji: '💿', title: 'Куратор', desc: 'Создать 3 плей-листа', goal: 3, metric: 'playlists', tier: 1 },
  { code: 'uploader', emoji: '⬆️', title: 'Своя музыка', desc: 'Загрузить свой трек', goal: 1, metric: 'uploads', tier: 1 },
  { code: 'host', emoji: '🎉', title: 'Душа компании', desc: 'Послушать вместе с другом', goal: 1, metric: 'hosted', tier: 2 },
  { code: 'wave_50', emoji: '🌊', title: 'На волне', desc: '50 треков в «Моей волне»', goal: 50, metric: 'wave', tier: 2 },
  { code: 'gamer', emoji: '🎮', title: 'Знаток', desc: 'Сыграть в «Угадай мелодию»', goal: 1, metric: 'games', tier: 1 },
  { code: 'game_2000', emoji: '🎯', title: 'Абсолютный слух', desc: 'Набрать 2000 очков за игру', goal: 2000, metric: 'game_best', tier: 3 },
  { code: 'game_perfect', emoji: '🏆', title: '10 из 10', desc: 'Угадать все мелодии за игру', goal: 1, metric: 'perfect', tier: 3 },
  { code: 'duelist', emoji: '⚔️', title: 'Дуэлянт', desc: 'Принять вызов друга', goal: 1, metric: 'challenges', tier: 2 },
];

/** Current and best run of consecutive days with music; `today` = already listened today. */
export async function streakOf(userId: number) {
  const rows = await q<{ d: string }>(`SELECT DISTINCT (started_at AT TIME ZONE '${TZ}')::date::text d FROM plays
    WHERE user_id=$1 AND started_at > now() - interval '400 days' ORDER BY 1 DESC`, [userId]);
  const days = rows.map((r) => Date.parse(`${r.d}T00:00:00Z`) / 86400000);
  const todayRow = await one<{ d: string }>(`SELECT (now() AT TIME ZONE '${TZ}')::date::text d`);
  const today = Date.parse(`${todayRow!.d}T00:00:00Z`) / 86400000;
  let current = 0;
  if (days.length && (days[0] === today || days[0] === today - 1)) {
    current = 1;
    for (let i = 1; i < days.length && days[i] === days[i - 1] - 1; i++) current++;
  }
  let best = 0, run = 0;
  for (let i = 0; i < days.length; i++) { run = i > 0 && days[i] === days[i - 1] - 1 ? run + 1 : 1; best = Math.max(best, run); }
  // the last 7 days, oldest first — for the little week strip on the home screen
  const set = new Set(days);
  const week = Array.from({ length: 7 }, (_, i) => set.has(today - 6 + i));
  return { current, best, today: days[0] === today, week };
}

async function metrics(userId: number, streakBest: number): Promise<Metrics> {
  const m = await one<any>(`SELECT
      (SELECT count(*) FROM plays WHERE user_id=$1)::int plays,
      (SELECT coalesce(sum(listened_ms),0) / 3600000.0 FROM plays WHERE user_id=$1)::float hours,
      (SELECT count(DISTINCT track_id) FROM plays WHERE user_id=$1 AND listened_ms > 20000)::int tracks,
      (SELECT count(DISTINCT lower(t.artist)) FROM plays p JOIN tracks t ON t.id=p.track_id WHERE p.user_id=$1 AND p.listened_ms > 20000)::int artists,
      (SELECT count(*) FROM plays WHERE user_id=$1 AND listened_ms > 30000 AND extract(hour FROM started_at AT TIME ZONE '${TZ}') < 5)::int night,
      (SELECT count(*) FROM plays WHERE user_id=$1 AND listened_ms > 30000 AND extract(hour FROM started_at AT TIME ZONE '${TZ}') BETWEEN 5 AND 7)::int morning,
      (SELECT count(*) FROM favorites WHERE user_id=$1)::int likes,
      (SELECT count(*) FROM playlists WHERE owner_id=$1 AND kind='playlist')::int playlists,
      (SELECT count(*) FROM tracks WHERE owner_id=$1 AND kind='audio' AND source IN ('upload','video_upload','telegram_audio','telegram_video') AND status='ready')::int uploads,
      (SELECT count(*) FROM rooms r WHERE (r.host_id=$1 OR EXISTS (SELECT 1 FROM room_members m0 WHERE m0.room_id=r.id AND m0.user_id=$1))
         AND (SELECT count(*) FROM room_members m WHERE m.room_id=r.id) >= 2)::int hosted,
      (SELECT count(*) FROM plays WHERE user_id=$1 AND context_type='wave')::int wave,
      (SELECT count(*) FROM game_sessions WHERE user_id=$1 AND finished_at IS NOT NULL)::int games,
      (SELECT coalesce(max(score),0) FROM game_sessions WHERE user_id=$1 AND finished_at IS NOT NULL)::int game_best,
      (SELECT count(*) FROM game_sessions WHERE user_id=$1 AND finished_at IS NOT NULL AND correct >= jsonb_array_length(rounds))::int perfect,
      (SELECT count(*) FROM game_sessions WHERE user_id=$1 AND finished_at IS NOT NULL AND challenge_of IS NOT NULL)::int challenges`, [userId]);
  return { ...m, streak_best: streakBest };
}

export async function achievementsOf(userId: number) {
  const streak = await streakOf(userId);
  const m = await metrics(userId, streak.best);
  const reached = ACHIEVEMENTS.filter((a) => m[a.metric] >= a.goal).map((a) => a.code);
  if (reached.length) await q(`INSERT INTO user_achievements(user_id, code) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`, [userId, reached]);
  const saved = new Map((await q<{ code: string; unlocked_at: string; seen: boolean }>('SELECT code, unlocked_at, seen FROM user_achievements WHERE user_id=$1', [userId])).map((r) => [r.code, r]));
  const items = ACHIEVEMENTS.map((a) => {
    const s = saved.get(a.code);
    const cur = a.metric === 'hours' ? Math.floor(m.hours * 10) / 10 : m[a.metric];
    return { code: a.code, emoji: a.emoji, title: a.title, desc: a.desc, tier: a.tier, goal: a.goal, cur: Math.min(cur, a.goal), unlocked: !!s, unlocked_at: s?.unlocked_at ?? null, new: !!s && !s.seen };
  });
  return { streak, items, unlocked: items.filter((i) => i.unlocked).length, total: items.length };
}

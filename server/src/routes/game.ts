/**
 * «Угадай мелодию» — a 10-round guessing game.
 * The server fixes the rounds at start (track, 4 options, snippet start), checks every answer itself and keeps
 * the score, so the client never learns the right option before answering. Finished games feed a weekly
 * leaderboard; any game can be sent to a friend as a challenge (the same tracks, options reshuffled).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q, one } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { serializeTrack, displayName, avatarUrl } from '../lib/serialize.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';
import { MOOD_IDS, moodSql } from '../lib/moods.js';
import { shareLinks } from '../config.js';

export const ROUNDS = 10;
export const ROUND_MS = 15_000;
const PLAYABLE = `t.status='ready' AND NOT u.is_banned AND t.duration_ms >= 30000
  AND (t.kind='audio' OR (t.source='soundcloud_embed' AND t.embed->>'widget_url' IS NOT NULL AND coalesce((t.embed->>'preview_only')::boolean,false)=false))`;

interface Round { track_id: string; options: string[]; correct: number; start_ms: number }
interface Answer { choice: number; ms: number; correct: boolean; points: number }
type PoolRow = { id: string; title: string; artist: string; duration_ms: number };

const norm = (s: string) => s.toLowerCase().replace(/\s*[([].*?[)\]]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const shuffle = <T,>(a: T[]) => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };

async function pool(me: number, mode: string): Promise<PoolRow[]> {
  const cols = 't.id, t.title, t.artist, t.duration_ms';
  if (mode === 'mine') {
    return q<PoolRow>(`SELECT DISTINCT ON (t.id) ${cols} FROM ${TRACK_FROM}
      WHERE ${PLAYABLE} AND (t.visibility <> 'private' OR t.owner_id=$1) AND t.id IN (
        SELECT track_id FROM favorites WHERE user_id=$1 UNION SELECT track_id FROM library_items WHERE user_id=$1
        UNION SELECT track_id FROM (SELECT track_id FROM plays WHERE user_id=$1 ORDER BY started_at DESC LIMIT 300) p)`, [me]);
  }
  if (MOOD_IDS.includes(mode as any)) {
    return q<PoolRow>(`SELECT ${cols} FROM ${TRACK_FROM} WHERE ${PLAYABLE} AND t.visibility='public' AND ${moodSql('t', '$1')}
      ORDER BY coalesce((t.embed->>'sc_plays')::bigint, 0) + t.play_count * 1000 DESC LIMIT 150`, [mode]);
  }
  // hits: the most played public music right now
  return q<PoolRow>(`SELECT ${cols} FROM ${TRACK_FROM} WHERE ${PLAYABLE} AND t.visibility='public'
    ORDER BY coalesce((t.embed->>'sc_plays')::bigint, 0) + t.play_count * 1000 DESC LIMIT 160`);
}

/** 10 answers with different artists/titles, each with 3 believable wrong options. */
export function buildRounds(main: PoolRow[], extra: PoolRow[]): Round[] | null {
  const answers: PoolRow[] = []; const usedArtist = new Set<string>(); const usedTitle = new Set<string>();
  for (const t of shuffle(main)) {
    const a = norm(t.artist); const ti = norm(t.title);
    if (!ti || usedArtist.has(a) || usedTitle.has(ti)) continue;
    usedArtist.add(a); usedTitle.add(ti); answers.push(t);
    if (answers.length === ROUNDS) break;
  }
  if (answers.length < ROUNDS) return null;
  const all = [...new Map([...main, ...extra].map((t) => [t.id, t])).values()];
  const rounds: Round[] = [];
  for (const ans of answers) {
    const taken = new Set([norm(ans.title)]);
    const wrong: PoolRow[] = [];
    for (const t of shuffle(all)) {
      const ti = norm(t.title);
      if (t.id === ans.id || taken.has(ti) || norm(t.artist) === norm(ans.artist)) continue;
      taken.add(ti); wrong.push(t);
      if (wrong.length === 3) break;
    }
    if (wrong.length < 3) return null;
    const options = shuffle([ans, ...wrong]).map((t) => t.id);
    const d = ans.duration_ms;
    // start somewhere in the middle (the hook is rarely in the intro); short tracks from the start
    const start_ms = d > 75_000 ? Math.round(d * (0.22 + Math.random() * 0.3)) : 0;
    rounds.push({ track_id: ans.id, options, correct: options.indexOf(ans.id), start_ms });
  }
  return rounds;
}

/** Points: 100 for a right answer + up to 100 for speed, ×1.5 from a 3-streak, ×2 from a 5-streak. */
export function pointsFor(correct: boolean, ms: number, comboBefore: number) {
  if (!correct) return 0;
  const speed = Math.round(100 * Math.max(0, 1 - ms / ROUND_MS));
  const combo = comboBefore + 1;
  const mult = combo >= 5 ? 2 : combo >= 3 ? 1.5 : 1;
  return Math.round((100 + speed) * mult);
}

async function titles(ids: string[]) {
  const rows = await q<PoolRow>(`SELECT id, title, artist, duration_ms FROM tracks WHERE id = ANY($1::text[])`, [ids]);
  return new Map(rows.map((r) => [r.id, r]));
}

/** What the client gets for a round: a playable but anonymous track and 4 options without ids. */
async function publicRound(sid: string, me: number, r: Round, i: number, names: Map<string, PoolRow>) {
  const t = await one(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.id=$2`, [me, r.track_id]);
  if (!t) return null;
  const s = serializeTrack(t, me) as any;
  const masked = {
    ...s, id: `game-${sid}-${i}`, title: 'Угадай мелодию', artist: 'Rubato', album: null, genre: null, mood: null, cover_url: null,
    owner: { id: 0, name: null, username: null }, license: null, has_lyrics: false, has_synced_lyrics: false, is_owner: false, source_url: null, share: null, peaks: null, is_favorite: false, in_library: false,
    embed: s.embed ? { provider: s.embed.provider, widget_url: s.embed.widget_url } : null,
  };
  return { index: i, start_ms: r.start_ms, track: masked, options: r.options.map((id) => ({ title: names.get(id)?.title ?? '—', artist: names.get(id)?.artist ?? '' })) };
}

async function sessionView(g: any, me: number) {
  const names = await titles(g.rounds.flatMap((r: Round) => r.options));
  const rounds = [];
  for (let i = 0; i < g.rounds.length; i++) rounds.push(await publicRound(g.id, me, g.rounds[i], i, names));
  let challenge = null;
  if (g.challenge_of) {
    const c = await one(`SELECT u.*, g.score, g.correct FROM game_sessions g JOIN users u ON u.id=g.user_id WHERE g.id=$1`, [g.challenge_of]);
    if (c) challenge = { id: g.challenge_of, name: displayName(c), avatar_url: avatarUrl(c), score: c.score, correct: c.correct };
  }
  return { id: g.id, mode: g.mode, round_ms: ROUND_MS, rounds: rounds.filter(Boolean), answered: (g.answers as Answer[]).length, score: g.score, challenge };
}

async function rankOf(score: number) {
  const r = await one<{ n: number }>(`SELECT count(*)::int n FROM (SELECT user_id, max(score) s FROM game_sessions
    WHERE finished_at > now() - interval '7 days' GROUP BY user_id) b WHERE b.s > $1`, [score]);
  return (r?.n ?? 0) + 1;
}

export default async function gameRoutes(app: FastifyInstance) {
  app.post('/api/game/start', { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, async (req) => {
    const me = uid(req);
    const b = z.object({ mode: z.string().max(20).default('hits'), challenge: z.string().max(20).optional() }).parse(req.body ?? {});
    let rounds: Round[] | null = null; let mode = b.mode; let challengeOf: string | null = null;
    if (b.challenge) {
      const src = await one<{ id: string; rounds: Round[]; user_id: number }>('SELECT id, rounds, user_id FROM game_sessions WHERE id=$1 AND finished_at IS NOT NULL', [b.challenge]);
      if (!src) throw notFound('Вызов не найден или игра ещё не закончена');
      // same tracks and snippets, but the options in a new order
      rounds = src.rounds.map((r) => { const options = shuffle(r.options); return { ...r, options, correct: options.indexOf(r.track_id) }; });
      mode = 'challenge'; challengeOf = src.id;
    } else {
      if (!['hits', 'mine', ...MOOD_IDS].includes(mode)) throw badRequest('Неизвестный режим');
      const main = await pool(me, mode);
      const extra = mode === 'hits' ? [] : await pool(me, 'hits');
      rounds = buildRounds(main, extra);
      if (!rounds) {
        if (mode === 'mine') throw new HttpError(400, 'Мало треков в вашей музыке для игры — нужно хотя бы 10 разных исполнителей. Попробуйте режим «Хиты».', 'game_pool_small');
        throw new HttpError(400, 'Пока мало музыки для этого режима — попробуйте «Хиты».', 'game_pool_small');
      }
    }
    const id = newId();
    await q('INSERT INTO game_sessions(id, user_id, mode, challenge_of, rounds) VALUES ($1,$2,$3,$4,$5)', [id, me, mode, challengeOf, JSON.stringify(rounds)]);
    const g = await one('SELECT * FROM game_sessions WHERE id=$1', [id]);
    return sessionView(g, me);
  });

  app.post('/api/game/:id/answer', { preHandler: requireUser }, async (req) => {
    const me = uid(req);
    const { id } = req.params as { id: string };
    const b = z.object({ round: z.number().int().min(0).max(ROUNDS - 1), choice: z.number().int().min(-1).max(3), ms: z.number().int().min(0).max(120_000) }).parse(req.body);
    const g = await one<any>('SELECT * FROM game_sessions WHERE id=$1 AND user_id=$2', [id, me]);
    if (!g) throw notFound('Игра не найдена');
    const answers: Answer[] = g.answers;
    if (g.finished_at || b.round !== answers.length) throw new HttpError(400, 'Этот раунд уже сыгран', 'game_round_done');
    const r: Round = g.rounds[b.round];
    const ms = Math.max(600, Math.min(ROUND_MS, b.ms));
    const correct = b.choice === r.correct && b.ms <= ROUND_MS + 1500;
    let combo = 0; for (let i = answers.length - 1; i >= 0 && answers[i].correct; i--) combo++;
    const points = pointsFor(correct, ms, combo);
    answers.push({ choice: b.choice, ms, correct, points });
    const newCombo = correct ? combo + 1 : 0;
    const score = g.score + points;
    const done = answers.length >= g.rounds.length;
    await q(`UPDATE game_sessions SET answers=$2, score=$3, correct=correct + $4, best_combo=GREATEST(best_combo, $5), finished_at=CASE WHEN $6 THEN now() ELSE NULL END WHERE id=$1`,
      [id, JSON.stringify(answers), score, correct ? 1 : 0, newCombo, done]);
    const t = await one(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.id=$2`, [me, r.track_id]);
    const res: any = { correct, correct_choice: r.correct, points, score, combo: newCombo, track: t ? serializeTrack(t, me) : null, done };
    if (done) {
      const fin = await one<any>('SELECT * FROM game_sessions WHERE id=$1', [id]);
      const prevBest = await one<{ s: number }>('SELECT max(score)::int s FROM game_sessions WHERE user_id=$1 AND finished_at IS NOT NULL AND id<>$2', [me, id]);
      res.summary = {
        score, correct: fin.correct, best_combo: fin.best_combo, rounds: g.rounds.length, rank_week: await rankOf(score),
        personal_best: !prevBest?.s || score > prevBest.s, share: shareLinks('game', id),
      };
    }
    return res;
  });

  app.get('/api/game/leaderboard', { preHandler: requireUser }, async (req) => {
    const me = uid(req);
    const period = (req.query as any).period === 'all' ? 'all' : 'week';
    const since = period === 'week' ? `AND g.finished_at > now() - interval '7 days'` : '';
    const rows = await q(`SELECT DISTINCT ON (g.user_id) g.user_id, g.score, g.correct, g.finished_at, u.first_name, u.last_name, u.username, u.avatar_key, u.photo_url
      FROM game_sessions g JOIN users u ON u.id=g.user_id WHERE g.finished_at IS NOT NULL AND NOT u.is_banned ${since}
      ORDER BY g.user_id, g.score DESC, g.finished_at`);
    rows.sort((a, b) => b.score - a.score || +new Date(a.finished_at) - +new Date(b.finished_at));
    const list = rows.map((r, i) => ({ place: i + 1, user_id: Number(r.user_id), name: displayName(r), avatar_url: avatarUrl(r), score: r.score, correct: r.correct, me: Number(r.user_id) === me }));
    const mine = list.find((r) => r.me) ?? null;
    const games = await one<{ n: number; best: number }>('SELECT count(*)::int n, coalesce(max(score),0)::int best FROM game_sessions WHERE user_id=$1 AND finished_at IS NOT NULL', [me]);
    return { period, top: list.slice(0, 20), me: mine, my_games: games?.n ?? 0, my_best: games?.best ?? 0 };
  });

  // a challenge preview (who sent it and their score) before starting
  app.get('/api/game/challenge/:id', { preHandler: requireUser }, async (req) => {
    const c = await one(`SELECT u.*, g.user_id AS game_user, g.score, g.correct, jsonb_array_length(g.rounds) n FROM game_sessions g JOIN users u ON u.id=g.user_id
      WHERE g.id=$1 AND g.finished_at IS NOT NULL`, [(req.params as any).id]);
    if (!c) throw notFound('Вызов не найден');
    return { id: (req.params as any).id, name: displayName(c), avatar_url: avatarUrl(c), score: c.score, correct: c.correct, rounds: c.n, own: Number(c.game_user) === uid(req) };
  });
}

'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from '@/components/VLink';
import { AnimatePresence, motion } from 'framer-motion';
import { clsx } from 'clsx';
import { ArrowRight, Crown, Heart, Play, RotateCcw, Swords, Trophy, Volume2, X, Zap } from 'lucide-react';
import { api, useApi, ApiError } from '@/lib/api';
import { usePlayer } from '@/store/player';
import { toast, toastError } from '@/store/ui';
import { useAuth } from '@/store/auth';
import { haptic, shareToTelegram } from '@/lib/telegram';
import { toggleFavorite } from '@/lib/actions';
import { canvas, brandBackground, fit, loadImage, sharePicture, storySupported, FONT_BODY, FONT_DISPLAY, W } from '@/lib/story';
import { Cover, Segmented, Spinner } from '@/components/ui';
import { checkAchievements } from '@/components/AchievementToasts';
import { Confetti, Counter } from '@/components/fx';
import type { Mood, Track } from '@/lib/types';

interface Round { index: number; start_ms: number; track: Track; options: { title: string; artist: string }[] }
interface Session { id: string; mode: string; round_ms: number; rounds: Round[]; challenge: { id: string; name: string; avatar_url: string | null; score: number; correct: number } | null }
interface AnswerRes { correct: boolean; correct_choice: number; points: number; score: number; combo: number; track: Track | null; done: boolean; summary?: Summary }
interface Summary { score: number; correct: number; best_combo: number; rounds: number; rank_week: number; personal_best: boolean; share: { telegram: string; web: string } }
interface Board { period: string; top: { place: number; user_id: number; name: string; avatar_url: string | null; score: number; correct: number; me: boolean }[]; me: Board['top'][number] | null; my_games: number; my_best: number }

type Phase = 'lobby' | 'loading' | 'play' | 'reveal' | 'done';
const LETTERS = ['A', 'B', 'C', 'D'];

export default function GamePage() {
  const [phase, setPhase] = useState<Phase>('lobby');
  const [mode, setMode] = useState('hits');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [s, setS] = useState<Session | null>(null);
  const [i, setI] = useState(0);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [results, setResults] = useState<(AnswerRes & { choice: number })[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const saved = useRef<ReturnType<typeof snapshot> | null>(null);

  useEffect(() => { const c = new URLSearchParams(location.search).get('challenge'); if (c && /^[A-Za-z0-9]{6,20}$/.test(c)) setChallengeId(c); }, []);
  // leaving the page: stop the snippet and give the listener their previous queue back (paused)
  useEffect(() => () => { restore(saved.current); saved.current = null; }, []);

  const start = async (challenge?: string | null) => {
    setPhase('loading');
    try {
      const sess = await api<Session>('/api/game/start', { body: challenge ? { challenge } : { mode } });
      if (!saved.current) saved.current = snapshot();
      setS(sess); setI(0); setScore(0); setCombo(0); setResults([]); setSummary(null);
      setPhase('play'); haptic('medium');
    } catch (e) { toastError(e); setPhase('lobby'); }
  };

  const onAnswered = (r: AnswerRes, choice: number) => {
    setResults((x) => [...x, { ...r, choice }]);
    setScore(r.score); setCombo(r.combo);
    if (r.summary) setSummary(r.summary);
    setPhase('reveal');
  };
  const nextRound = () => {
    if (!s) return;
    if (summary || i + 1 >= s.rounds.length) {
      usePlayer.getState().setPlaying(false);
      setPhase('done'); haptic('success');
      checkAchievements();
      return;
    }
    setI(i + 1); setPhase('play');
  };
  const quit = () => { restore(saved.current); saved.current = null; setPhase('lobby'); setS(null); };

  return (
    <div className="mx-auto max-w-2xl">
      <AnimatePresence mode="wait">
        {phase === 'lobby' || phase === 'loading' ? (
          <motion.div key="lobby" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -14 }}>
            <Lobby mode={mode} setMode={setMode} challengeId={challengeId} loading={phase === 'loading'} onStart={() => start(null)} onChallenge={() => start(challengeId)} dropChallenge={() => setChallengeId(null)} />
          </motion.div>
        ) : phase === 'done' && s ? (
          <motion.div key="done" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
            <Done session={s} results={results} summary={summary} onAgain={() => { setChallengeId(null); start(null); }} onLobby={quit} />
          </motion.div>
        ) : s ? (
          <motion.div key="play" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Play_ key={i} session={s} i={i} phase={phase} score={score} combo={combo} results={results} onAnswered={onAnswered} onNext={nextRound} onQuit={quit} />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

// ---------- player hand-off ----------
function snapshot() {
  const p = usePlayer.getState();
  return { queue: p.queue, index: p.index, context: p.context, position: p.position, original: p.original };
}
function restore(snap: ReturnType<typeof snapshot> | null) {
  const p = usePlayer.getState();
  if (p.context?.type !== 'game') return;           // the user already started something else
  p.setPlaying(false);
  if (snap && snap.index >= 0 && snap.queue.length) {
    usePlayer.setState((x) => ({ queue: snap.queue, original: snap.original, index: snap.index, context: snap.context, position: snap.position, startAt: snap.position, playing: false, loadNonce: x.loadNonce + 1, error: null }));
  } else usePlayer.setState({ queue: [], index: -1, context: null, playing: false, position: 0 });
}

// ---------- lobby ----------
function Lobby({ mode, setMode, challengeId, loading, onStart, onChallenge, dropChallenge }: { mode: string; setMode: (m: string) => void; challengeId: string | null; loading: boolean; onStart: () => void; onChallenge: () => void; dropChallenge: () => void }) {
  const { data: moods } = useApi<Mood[]>('/api/moods');
  const { data: ch, error: chErr } = useApi<{ name: string; avatar_url: string | null; score: number; correct: number; rounds: number; own: boolean }>(challengeId ? `/api/game/challenge/${challengeId}` : null);
  const modes = [{ id: 'hits', title: '🔥 Хиты' }, { id: 'mine', title: '💜 Моя музыка' }, ...(moods ?? []).map((m) => ({ id: m.id, title: m.title }))];
  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-[32px] bg-[radial-gradient(120%_120%_at_100%_0%,#5a0f24_0%,#2a0711_45%,#12060a_100%)] p-6 ring-1 ring-white/[0.06] sm:p-9">
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-72 w-72 sm:right-6 sm:top-6 sm:h-64 sm:w-64">
          <div className="game-disc absolute inset-0 rounded-full bg-[repeating-radial-gradient(circle_at_center,#1a0a0f_0_3px,#241016_3px_6px)] shadow-[0_0_80px_rgba(255,77,109,.35)]">
            <div className="absolute left-1/2 top-1/2 h-20 w-20 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-ember-200 via-ember to-wine-500" />
            <div className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink" />
          </div>
        </div>
        <div className="relative max-w-sm">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/[0.07] px-3 py-1 text-xs font-bold uppercase tracking-wider text-ember-200"><Zap className="h-3.5 w-3.5" />Игра</div>
          <h1 className="mt-4 font-display text-4xl font-bold leading-[0.95] tracking-tight sm:text-5xl">Угадай<br />мелодию</h1>
          <p className="mt-3 text-fog-300">10 отрывков по 15 секунд. Выберите трек из четырёх — чем быстрее, тем больше очков, а серия правильных ответов умножает счёт.</p>
        </div>
        {challengeId && (ch || chErr) ? (
          <div className="relative mt-6 rounded-[24px] bg-white/[0.07] p-4 ring-1 ring-ember/30">
            {ch ? (
              <div className="flex items-center gap-3">
                <Cover src={ch.avatar_url} seed={ch.name} className="h-12 w-12" rounded="rounded-full" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ember-200"><Swords className="h-3.5 w-3.5" />{ch.own ? 'Ваш результат' : 'Вам бросили вызов'}</div>
                  <div className="truncate font-semibold">{ch.own ? 'Отправьте эту ссылку друзьям' : `${ch.name}: ${ch.score} очков · ${ch.correct}/${ch.rounds}`}</div>
                </div>
                <button onClick={dropChallenge} className="btn-icon h-9 w-9" aria-label="Обычная игра"><X className="h-4 w-4" /></button>
              </div>
            ) : <div className="text-sm text-fog">Вызов не найден — сыграйте обычную игру.</div>}
            {ch && !ch.own && (
              <motion.button whileTap={{ scale: 0.96 }} disabled={loading} onClick={onChallenge} className="btn-primary mt-4 h-12 w-full text-base">
                {loading ? <Spinner className="h-5 w-5 text-ink" /> : <><Swords className="h-5 w-5" />Принять вызов — те же треки</>}
              </motion.button>
            )}
          </div>
        ) : null}
        <div className="relative mt-6 flex gap-2 overflow-x-auto no-scrollbar">
          {modes.map((m) => <button key={m.id} onClick={() => { setMode(m.id); haptic('select'); }} className={clsx('chip shrink-0', mode === m.id && 'chip-active')}>{m.title}</button>)}
        </div>
        <motion.button whileTap={{ scale: 0.96 }} whileHover={{ scale: 1.02 }} disabled={loading} onClick={onStart}
          className="relative mt-5 flex h-14 w-full items-center justify-center gap-2 rounded-full bg-white font-display text-lg font-bold text-ink shadow-[0_10px_40px_rgba(255,77,109,.45)] sm:w-auto sm:px-10">
          {loading ? <Spinner className="h-6 w-6 text-ink" /> : <><Play className="h-5 w-5 fill-current" />Играть</>}
        </motion.button>
        <p className="relative mt-3 flex items-center gap-1.5 text-xs text-fog"><Volume2 className="h-3.5 w-3.5" />Включите звук</p>
      </section>
      <Leaderboard />
    </div>
  );
}

function Leaderboard() {
  const [period, setPeriod] = useState<'week' | 'all'>('week');
  const { data } = useApi<Board>(`/api/game/leaderboard?period=${period}`);
  return (
    <section className="glass rounded-[28px] p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="h-section flex items-center gap-2"><Trophy className="h-5 w-5 text-ember" />Рейтинг</h2>
        <Segmented value={period} onChange={setPeriod} options={[{ value: 'week', label: 'Неделя' }, { value: 'all', label: 'Всё время' }]} />
      </div>
      {!data ? <div className="grid place-items-center py-8"><Spinner /></div> : !data.top.length ? (
        <p className="py-6 text-center text-sm text-fog">Пока никто не играл — станьте первым 🏆</p>
      ) : (
        <ol className="space-y-1.5">
          {data.top.map((r) => (
            <li key={r.user_id} className={clsx('flex items-center gap-3 rounded-2xl px-3 py-2', r.me ? 'bg-ember/15 ring-1 ring-ember/40' : 'bg-white/[0.03]')}>
              <span className={clsx('w-7 text-center font-display font-bold', r.place === 1 ? 'text-amber-300' : r.place === 2 ? 'text-zinc-300' : r.place === 3 ? 'text-orange-400' : 'text-fog')}>{r.place <= 3 ? ['🥇', '🥈', '🥉'][r.place - 1] : r.place}</span>
              <Cover src={r.avatar_url} seed={r.name} className="h-9 w-9" rounded="rounded-full" />
              <span className="min-w-0 flex-1 truncate font-semibold">{r.name}{r.me && <span className="text-fog"> · вы</span>}</span>
              <span className="text-xs text-fog">{r.correct}/10</span>
              <span className="w-16 text-right font-display font-bold tabular-nums">{r.score}</span>
            </li>
          ))}
        </ol>
      )}
      {data && data.my_games > 0 && <p className="mt-4 text-center text-xs text-fog">Ваш рекорд: <b className="text-white">{data.my_best}</b> · сыграно игр: {data.my_games}{data.me ? '' : ' · в этом рейтинге вас пока нет'}</p>}
    </section>
  );
}

// ---------- a round ----------
function Play_({ session, i, phase, score, combo, results, onAnswered, onNext, onQuit }: {
  session: Session; i: number; phase: Phase; score: number; combo: number; results: (AnswerRes & { choice: number })[];
  onAnswered: (r: AnswerRes, choice: number) => void; onNext: () => void; onQuit: () => void;
}) {
  const round = session.rounds[i];
  const total = session.round_ms;
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [choice, setChoice] = useState<number | null>(null);
  const [stuck, setStuck] = useState(false);
  const sending = useRef(false);
  const nextRef = useRef(onNext); nextRef.current = onNext;
  const res = phase === 'reveal' ? results[results.length - 1] : null;

  // start the snippet; the clock runs only once the music is actually audible
  useEffect(() => {
    const p = usePlayer.getState();
    if (p.shuffle) usePlayer.setState({ shuffle: false });
    p.playTracks([round.track], 0, { type: 'game', title: 'Угадай мелодию' }, round.start_ms);
    let moves = 0; let last = -1;
    const unsub = usePlayer.subscribe((st) => {
      if (st.context?.type !== 'game' || !st.playing || st.buffering) return;
      if (st.position !== last) { if (last >= 0) moves++; last = st.position; }
      if (moves >= 2) { setStartedAt((x) => x ?? performance.now()); unsub(); }
    });
    const t = setTimeout(() => setStuck(true), 9000);
    return () => { unsub(); clearTimeout(t); };
  }, [round]);

  useEffect(() => {
    if (startedAt === null || phase !== 'play') return;
    let raf = 0; const tick = () => { setNow(performance.now()); raf = requestAnimationFrame(tick); }; tick();
    return () => cancelAnimationFrame(raf);
  }, [startedAt, phase]);

  const elapsed = startedAt === null ? 0 : Math.min(total, now - startedAt);
  const answer = useCallback(async (c: number) => {
    if (sending.current || phase !== 'play') return;
    sending.current = true; setChoice(c);
    const ms = startedAt === null ? total : Math.round(performance.now() - startedAt);
    try {
      const r = await api<AnswerRes>(`/api/game/${session.id}/answer`, { body: { round: i, choice: c, ms } });
      haptic(r.correct ? 'success' : 'error');
      onAnswered(r, c);
    } catch (e) {
      const err = e as ApiError;
      if (err.code === 'game_round_done') { toast('Раунд уже засчитан', 'info'); nextRef.current(); return; }
      sending.current = false; setChoice(null); toastError(e);
    }
  }, [phase, startedAt, total, session.id, i, onAnswered]);

  // time is up → counts as "no answer"
  useEffect(() => { if (phase === 'play' && startedAt !== null && elapsed >= total) answer(-1); }, [elapsed, total, startedAt, phase, answer]);
  // reveal → next round by itself after a moment
  useEffect(() => { if (phase !== 'reveal') return; const t = setTimeout(() => nextRef.current(), res?.done ? 2600 : 3200); return () => clearTimeout(t); }, [phase, res?.done]);

  const left = Math.max(0, Math.ceil((total - elapsed) / 1000));
  const frac = startedAt === null ? 1 : 1 - elapsed / total;
  const R = 84, C = 2 * Math.PI * R;
  const playing = usePlayer((st) => st.playing && !st.buffering);

  return (
    <div className="space-y-5">
      <header className="flex items-center gap-3">
        <button onClick={onQuit} className="btn-icon glass h-10 w-10" aria-label="Выйти из игры"><X className="h-5 w-5" /></button>
        <div className="flex flex-1 gap-1">
          {session.rounds.map((_, k) => {
            const r = results[k];
            return <span key={k} className={clsx('h-1.5 flex-1 rounded-full transition-colors duration-300', r ? (r.correct ? 'bg-emerald-400' : 'bg-ember-700') : k === i ? 'bg-white/60' : 'bg-white/[0.12]')} />;
          })}
        </div>
        <div className="text-right">
          <div className="text-[10px] font-bold uppercase tracking-wider text-fog">Очки</div>
          <Counter value={score} className="font-display text-xl font-bold tabular-nums" />
        </div>
      </header>

      <div className="relative mx-auto grid h-[230px] w-[230px] place-items-center">
        <svg viewBox="0 0 200 200" className="absolute inset-0 -rotate-90">
          <circle cx="100" cy="100" r={R} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="10" />
          <circle cx="100" cy="100" r={R} fill="none" stroke={frac < 0.25 ? '#ff4d6d' : '#ffb3c1'} strokeWidth="10" strokeLinecap="round"
            strokeDasharray={C} strokeDashoffset={C * (1 - (phase === 'reveal' ? 0 : frac))} style={{ transition: phase === 'reveal' ? 'stroke-dashoffset .4s' : undefined }} />
        </svg>
        <AnimatePresence mode="wait">
          {phase === 'reveal' && res ? (
            <motion.div key="rev" initial={{ rotateY: 90, opacity: 0 }} animate={{ rotateY: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 20 }} className="relative">
              <Cover src={res.track?.cover_url} seed={res.track?.id ?? 'x'} className={clsx('h-[150px] w-[150px]', res.correct ? 'shadow-[0_0_60px_rgba(52,211,153,.55)]' : 'shadow-[0_0_60px_rgba(255,77,109,.5)]')} rounded="rounded-[30px]" />
              <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.15, type: 'spring' }}
                className={clsx('absolute -right-3 -top-3 grid h-11 w-11 place-items-center rounded-full text-xl font-bold shadow-lg', res.correct ? 'bg-emerald-400 text-ink' : 'bg-ember text-white')}>{res.correct ? '✓' : '✕'}</motion.div>
            </motion.div>
          ) : (
            <motion.div key="clock" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.8, opacity: 0 }} className="flex flex-col items-center">
              {startedAt === null ? (
                <><Spinner className="h-9 w-9" /><span className="mt-3 text-sm text-fog">{stuck ? 'Долго грузится…' : 'Включаем отрывок…'}</span></>
              ) : (
                <>
                  <div className="flex h-10 items-end gap-1">{[0, 1, 2, 3, 4].map((k) => <span key={k} className={clsx('w-2 rounded-full bg-ember', playing && 'game-bar')} style={{ height: playing ? undefined : 8, animationDelay: `${k * 0.12}s` }} />)}</div>
                  <div className={clsx('mt-2 font-display text-5xl font-bold tabular-nums', left <= 3 && 'text-ember')}>{left}</div>
                  <div className="text-xs text-fog">Раунд {i + 1} из {session.rounds.length}</div>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence>
          {phase === 'reveal' && res && res.points > 0 && (
            <motion.div key={`pts${i}`} initial={{ y: 10, opacity: 0, scale: 0.6 }} animate={{ y: -110, opacity: [0, 1, 1, 0], scale: 1.15 }} transition={{ duration: 1.5 }}
              className="pointer-events-none absolute font-display text-4xl font-bold text-emerald-300 drop-shadow-[0_4px_20px_rgba(52,211,153,.6)]">+{res.points}</motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="h-6 text-center">
        <AnimatePresence mode="wait">
          {phase === 'reveal' && res?.track ? (
            <motion.div key="t" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="truncate text-sm"><b>{res.track.title}</b> <span className="text-fog">— {res.track.artist}</span></motion.div>
          ) : combo >= 2 ? (
            <motion.div key={`c${combo}`} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="inline-flex items-center gap-1 rounded-full bg-ember/20 px-3 py-0.5 text-sm font-bold text-ember-200">
              🔥 Серия {combo}{combo + 1 >= 5 ? ' · следующий ×2' : combo + 1 >= 3 ? ' · следующий ×1.5' : ''}
            </motion.div>
          ) : stuck && startedAt === null ? (
            <motion.button key="skip" initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={() => answer(-1)} className="text-sm font-semibold text-ember-200 underline underline-offset-4">Пропустить раунд</motion.button>
          ) : null}
        </AnimatePresence>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        {round.options.map((o, k) => {
          const isRight = res && k === res.correct_choice; const isWrongPick = res && choice === k && !res.correct;
          return (
            <motion.button key={`${i}-${k}`} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0, scale: isRight ? [1, 1.04, 1] : 1, x: isWrongPick ? [0, -8, 8, -5, 5, 0] : 0 }}
              transition={{ delay: phase === 'play' ? k * 0.05 : 0, duration: isWrongPick ? 0.4 : 0.3 }}
              whileTap={phase === 'play' ? { scale: 0.97 } : undefined}
              disabled={phase !== 'play' || choice !== null}
              onClick={() => answer(k)}
              className={clsx('flex min-h-[64px] items-center gap-3 rounded-[20px] px-4 py-3 text-left ring-1 transition-colors',
                isRight ? 'bg-emerald-400/20 ring-emerald-400/70' : isWrongPick ? 'bg-ember/20 ring-ember/70' : choice === k ? 'bg-white/[0.12] ring-white/30' : 'bg-white/[0.05] ring-white/[0.08] hover:bg-white/[0.09]',
                res && !isRight && !isWrongPick && 'opacity-50')}>
              <span className={clsx('grid h-8 w-8 shrink-0 place-items-center rounded-xl font-display text-sm font-bold', isRight ? 'bg-emerald-400 text-ink' : isWrongPick ? 'bg-ember text-white' : 'bg-white/10')}>{LETTERS[k]}</span>
              <span className="min-w-0 flex-1"><span className="line-clamp-1 font-semibold">{o.title}</span><span className="line-clamp-1 text-sm text-fog">{o.artist}</span></span>
            </motion.button>
          );
        })}
      </div>

      {phase === 'reveal' && res && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center justify-center gap-3">
          {res.track && <RevealLike track={res.track} />}
          <button onClick={onNext} className="btn-primary h-11 px-6">{res.done ? 'Итоги' : 'Дальше'}<ArrowRight className="h-4 w-4" /></button>
        </motion.div>
      )}
    </div>
  );
}

function RevealLike({ track }: { track: Track }) {
  const [fav, setFav] = useState(!!track.is_favorite);
  return (
    <button onClick={() => toggleFavorite({ ...track, is_favorite: fav }, setFav)} className={clsx('btn-ghost h-11', fav && 'text-ember')} aria-label="В любимые">
      <Heart className={clsx('h-4 w-4', fav && 'fill-current')} />{fav ? 'В любимых' : 'Понравился'}
    </button>
  );
}

// ---------- results ----------
function Done({ session, results, summary, onAgain, onLobby }: { session: Session; results: (AnswerRes & { choice: number })[]; summary: Summary | null; onAgain: () => void; onLobby: () => void }) {
  const me = useAuth((s) => s.me);
  const sm = summary ?? { score: results.at(-1)?.score ?? 0, correct: results.filter((r) => r.correct).length, best_combo: 0, rounds: session.rounds.length, rank_week: 0, personal_best: false, share: { telegram: '', web: '' } };
  const ch = session.challenge;
  const won = ch ? sm.score > ch.score : null;
  const tracks = useMemo(() => results.map((r) => r.track).filter(Boolean) as Track[], [results]);
  const verdict = sm.correct >= 10 ? 'Абсолютный слух! 🏆' : sm.correct >= 8 ? 'Меломан высшей пробы 🔥' : sm.correct >= 6 ? 'Отличный результат ⚡' : sm.correct >= 4 ? 'Неплохо — ещё раунд? 🎧' : 'Разогрев окончен 😅';
  const [busy, setBusy] = useState(false);
  const challenge = () => shareToTelegram(sm.share.telegram, `🎮 Я набрал ${sm.score} очков в «Угадай мелодию» (${sm.correct}/10). Те же треки — сможешь больше?`);
  const story = async () => {
    setBusy(true);
    try { const c = await gameStory({ score: sm.score, correct: sm.correct, rounds: sm.rounds, verdict, name: me?.name ?? '', covers: tracks.slice(0, 6).map((t) => t.cover_url) }); await sharePicture(c, { mode: storySupported() ? 'story' : 'file', filename: 'rubato-game.png', title: 'Угадай мелодию', text: `🎮 ${sm.score} очков в «Угадай мелодию» — побьёшь? @RubatoSy_bot`, link: { url: sm.share.telegram, name: 'Принять вызов' } }); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-6">
      {(sm.personal_best || won) && <Confetti />}
      <section className="relative overflow-hidden rounded-[32px] bg-[radial-gradient(120%_120%_at_50%_0%,#6a1029_0%,#2a0711_50%,#12060a_100%)] p-7 text-center ring-1 ring-white/[0.06]">
        <div className="text-xs font-bold uppercase tracking-[0.2em] text-ember-200">{sm.personal_best ? 'Новый рекорд!' : 'Игра окончена'}</div>
        <Counter value={sm.score} from={0} duration={1.4} className="mt-3 block font-display text-7xl font-bold tabular-nums sm:text-8xl" />
        <div className="text-fog-300">очков</div>
        <div className="mt-3 font-display text-xl font-bold">{verdict}</div>
        <div className="mt-6 grid grid-cols-3 gap-2">
          <Stat label="Угадано" value={`${sm.correct}/${sm.rounds}`} />
          <Stat label="Лучшая серия" value={`🔥 ${sm.best_combo}`} />
          <Stat label="В рейтинге недели" value={sm.rank_week ? `#${sm.rank_week}` : '—'} />
        </div>
        {ch && (
          <div className={clsx('mt-5 flex items-center gap-3 rounded-2xl p-3 text-left ring-1', won ? 'bg-emerald-400/10 ring-emerald-400/40' : 'bg-white/[0.05] ring-white/10')}>
            <Cover src={ch.avatar_url} seed={ch.name} className="h-10 w-10" rounded="rounded-full" />
            <div className="min-w-0 flex-1 text-sm"><b>{won ? 'Победа!' : sm.score === ch.score ? 'Ничья!' : 'Почти!'}</b> <span className="text-fog">{ch.name}: {ch.score} · вы: {sm.score}</span></div>
            {won ? <Crown className="h-6 w-6 text-amber-300" /> : <Swords className="h-5 w-5 text-fog" />}
          </div>
        )}
        <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
          {sm.share.telegram && <button onClick={challenge} className="btn-primary h-12"><Swords className="h-5 w-5" />Вызвать друга</button>}
          <button disabled={busy} onClick={story} className="btn-ghost h-12">{busy ? <Spinner className="h-5 w-5" /> : '📸'} {storySupported() ? 'В историю' : 'Картинка результата'}</button>
          <button onClick={onAgain} className="btn-ghost h-12"><RotateCcw className="h-5 w-5" />Ещё раз</button>
          <button onClick={onLobby} className="btn-ghost h-12"><Trophy className="h-5 w-5" />Рейтинг</button>
        </div>
      </section>
      {tracks.length > 0 && (
        <section className="glass rounded-[28px] p-5">
          <div className="mb-3 flex items-center justify-between"><h2 className="h-section">Треки из игры</h2>
            <button onClick={() => usePlayer.getState().playTracks(tracks, 0, { type: 'home', title: 'Треки из игры' })} className="btn-ghost h-9 text-sm"><Play className="h-4 w-4 fill-current" />Слушать все</button></div>
          <div className="space-y-1">
            {results.map((r, k) => r.track && (
              <button key={k} onClick={() => usePlayer.getState().playTracks(tracks, tracks.indexOf(r.track!), { type: 'home', title: 'Треки из игры' })} className="flex w-full items-center gap-3 rounded-2xl p-2 text-left hover:bg-white/[0.05]">
                <span className={clsx('grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold', r.correct ? 'bg-emerald-400 text-ink' : 'bg-ember/80')}>{r.correct ? '✓' : '✕'}</span>
                <Cover src={r.track.cover_url} seed={r.track.id} className="h-11 w-11" rounded="rounded-xl" />
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{r.track.title}</span><span className="block truncate text-sm text-fog">{r.track.artist}</span></span>
                <span className="text-sm font-bold tabular-nums text-fog">{r.points ? `+${r.points}` : '0'}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <p className="text-center text-sm text-fog"><Link href="/achievements" className="underline underline-offset-4">Мои достижения</Link></p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl bg-white/[0.06] px-2 py-3"><div className="font-display text-xl font-bold">{value}</div><div className="mt-0.5 text-[11px] leading-tight text-fog">{label}</div></div>;
}

async function gameStory(d: { score: number; correct: number; rounds: number; verdict: string; name: string; covers: (string | null)[] }) {
  const { c, g } = canvas();
  await document.fonts.ready;
  brandBackground(g);
  const imgs = (await Promise.all(d.covers.map(loadImage))).filter(Boolean) as HTMLImageElement[];
  // a fan of covers from the game
  imgs.slice(0, 5).forEach((im, k, arr) => {
    const n = arr.length; const ang = (k - (n - 1) / 2) * 0.16; const s = 330;
    g.save(); g.translate(W / 2 + (k - (n - 1) / 2) * 120, 560); g.rotate(ang);
    g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 50; g.beginPath(); g.roundRect(-s / 2, -s / 2, s, s, 36); g.clip(); g.drawImage(im, -s / 2, -s / 2, s, s); g.restore();
  });
  g.textAlign = 'center';
  g.fillStyle = '#ffb3c3'; g.font = `800 38px ${FONT_BODY}`; g.fillText('🎮 УГАДАЙ МЕЛОДИЮ', W / 2, 200);
  g.fillStyle = '#fff'; g.font = `800 250px ${FONT_DISPLAY}`; g.fillText(d.score.toLocaleString('ru-RU'), W / 2, 1060);
  g.fillStyle = '#ff4d6d'; g.font = `800 64px ${FONT_DISPLAY}`; g.fillText('очков', W / 2, 1160);
  g.fillStyle = '#fff'; g.font = `700 54px ${FONT_BODY}`; g.fillText(fit(g, d.verdict, W - 160), W / 2, 1290);
  // 10 dots
  for (let k = 0; k < d.rounds; k++) { g.beginPath(); g.arc(W / 2 + (k - (d.rounds - 1) / 2) * 70, 1410, 22, 0, Math.PI * 2); g.fillStyle = k < d.correct ? '#34d399' : 'rgba(255,255,255,.18)'; g.fill(); }
  g.fillStyle = '#d9c3ca'; g.font = `600 44px ${FONT_BODY}`; g.fillText(`Угадано ${d.correct} из ${d.rounds}`, W / 2, 1510);
  g.fillStyle = '#fff'; g.font = `800 60px ${FONT_DISPLAY}`; g.fillText('Побьёшь?', W / 2, 1690);
  g.fillStyle = '#ffb3c3'; g.font = `700 38px ${FONT_BODY}`; g.fillText('@RubatoSy_bot', W / 2, 1800);
  g.textAlign = 'left';
  return c;
}

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Bot, InlineKeyboard, type Context } from 'grammy';
import type { InlineQueryResultArticle } from 'grammy/types';
import { config, shareLinks, setMainAppDetected, appLink } from '../config.js';
import { achievementsOf } from '../lib/achievements.js';
import { MOODS } from '../lib/moods.js';
import { hasSpotifyLink } from '../lib/spotify.js';
import { onImportProgress, startImport, type ImportInput, type ImportRow } from '../lib/music-import.js';
import { inputFrom } from '../routes/spotify.js';
import { q, one } from '../db/index.js';
import { upsertTgUser, createLoginToken, loginCheckCode } from '../routes/auth.js';
import { resolveStartParam } from '../routes/social.js';
import { createUploadedTrack, checkQuota, saveSoundCloudTrack, saveSoundCloudFromApi } from '../routes/upload.js';
import { getTrackFor, canSave, linkVisibility, type TrackRow, type UserRow } from '../lib/access.js';
import { extractTikTokUrl, fetchTikTokMeta, tiktokSoundQuery } from '../lib/tiktok.js';
import { soundCloudSearchEnabled, searchSoundCloud } from '../lib/soundcloud-api.js';
import { extractSoundCloudUrl, fetchSoundCloudMeta } from '../lib/soundcloud.js';
import { newId, newToken } from '../lib/ids.js';
import { openAppKeyboard, webAppUrl, canUseWebAppButtons } from '../lib/notify.js';
import { displayName, coverUrl } from '../lib/serialize.js';
import { addTracks } from '../routes/playlists.js';
import { logError } from '../lib/log.js';
import { HttpError } from '../lib/errors.js';
import { isSubscribed, requiredChannel, channelUrl } from '../lib/subscription.js';
import { saveImage } from '../lib/images.js';

const BOT_API_FILE_LIMIT = 20 * 1024 * 1024; // cloud Bot API getFile limit; use a local Bot API server for up to 2 GB
const fmtDur = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));

interface Pending { kind: 'file'; fileId: string; fileName: string; size: number; source: 'telegram_audio' | 'telegram_video'; title?: string; artist?: string; at: number }
interface PendingTT { kind: 'tiktok'; url: string; at: number }
interface PendingSC { kind: 'soundcloud'; url: string; at: number }
const pending = new Map<string, Pending | PendingTT | PendingSC>();
setInterval(() => { for (const [k, v] of pending) if (Date.now() - v.at > 30 * 60_000) pending.delete(k); }, 60_000).unref();

async function userOf(ctx: Context): Promise<UserRow | null> {
  if (!ctx.from || ctx.from.is_bot) return null;
  const u = await upsertTgUser({ id: ctx.from.id, first_name: ctx.from.first_name, last_name: ctx.from.last_name, username: ctx.from.username, language_code: ctx.from.language_code });
  if (u.is_banned) { await ctx.reply(`⛔ Аккаунт заблокирован${u.ban_reason ? `: ${u.ban_reason}` : ''}.`); return null; }
  return u;
}

const appBtn = (label: string, p: string) => openAppKeyboard(label, p);

/** Music search for the bot (chat + inline): public tracks in Rubato first, then the wider catalogue. */
interface Found { kind: 'track' | 'sc'; id: string; title: string; artist: string; duration_ms: number; thumb: string | null; preview?: boolean }
async function findMusic(query: string, limit = 8): Promise<Found[]> {
  const term = `%${query.trim().toLowerCase()}%`;
  const local = await q<TrackRow>(`SELECT t.* FROM tracks t JOIN users u ON u.id=t.owner_id WHERE t.status='ready' AND t.visibility='public' AND NOT u.is_banned
    AND (t.kind='audio' OR t.source='soundcloud_embed') AND (lower(t.title) LIKE $1 OR lower(t.artist) LIKE $1)
    ORDER BY t.play_count DESC, coalesce((t.embed->>'sc_plays')::bigint,0) DESC LIMIT $2`, [term, limit]);
  const out: Found[] = local.map((t) => ({ kind: 'track', id: t.id, title: t.title, artist: t.artist, duration_ms: t.duration_ms, thumb: t.cover_key ? coverUrl(t.cover_key) : null }));
  if (out.length < limit && soundCloudSearchEnabled()) {
    const seen = new Set(out.map((f) => f.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')));
    for (const r of await searchSoundCloud(query, 15).catch(() => [])) {
      const k = r.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
      if (seen.has(k) || r.preview_only) continue; seen.add(k);
      out.push({ kind: 'sc', id: r.sc_id, title: r.title, artist: r.artist, duration_ms: r.duration_ms, thumb: r.artwork });
      if (out.length >= limit) break;
    }
  }
  return out;
}
const foundButton = (f: Found) => ({ text: `▶️ ${f.title} — ${f.artist}`.slice(0, 60), callback_data: f.kind === 'track' ? `tc:${f.id}` : `scc:${f.id}` });

/** Spotify link / pasted list / exported file → the same songs from Rubato's sources; progress lives in one message. */
const importLists = new Map<string, { text: string; filename: string; at: number }>();
async function runImportChat(ctx: Context, u: UserRow, input: ImportInput) {
  const msg = await ctx.reply('🟢 Начинаю перенос…');
  const edit = (t: string, kb?: InlineKeyboard) => ctx.api.editMessageText(msg.chat.id, msg.message_id, t, { parse_mode: 'HTML', reply_markup: kb, link_preview_options: { is_disabled: true } }).catch(() => {});
  const bar = (d: number, n: number) => { const k = n ? Math.round((d / n) * 10) : 0; return '▰'.repeat(k) + '▱'.repeat(10 - k); };
  let last = 0;
  const show = (r: ImportRow, force = false) => {
    if (!force && Date.now() - last < 2500 && r.status !== 'done' && r.status !== 'error') return;
    last = Date.now();
    const found = r.items.filter((i) => i.state === 'found').length; const miss = r.items.filter((i) => i.state === 'missing');
    const name = esc(r.name || 'Spotify');
    if (r.status === 'reading') return edit('🟢 Читаю Spotify…');
    if (r.status === 'error') {
      const kb = r.error_code === 'spotify_locked' ? appBtn('📋 Перенести списком или файлом', '/import') : undefined;
      return edit(`😕 ${esc(r.error ?? 'Не получилось')}${r.error_code === 'spotify_locked' ? '\n\nИли пришлите сюда файл: CSV из exportify.net или Playlist1.json из данных аккаунта Spotify.' : ''}`, kb);
    }
    if (r.status === 'matching') return edit(`🔎 <b>${name}</b>\n\nИщу треки: ${bar(found + miss.length, r.items.length)} ${found + miss.length}/${r.items.length}\nНайдено: ${found}`);
    if (!found) return edit(`😕 <b>${name}</b>: не нашёл ни одной песни. Откройте импорт — там можно поискать вручную.`, appBtn('🔎 Открыть импорт', `/import?id=${r.id}`));
    if (r.kind === 'track') { const t = r.items.find((i) => i.track_id); return edit(`✅ <b>${esc(t?.title ?? name)}</b> — нашёл и добавил в медиатеку.`, appBtn('▶️ Слушать', `/track/${t!.track_id}`)); }
    const list = miss.slice(0, 6).map((m) => `• ${esc(m.artists.length ? `${m.artists.join(', ')} — ${m.title}` : m.title)}`).join('\n');
    const kb = (r.playlist_id ? appBtn('▶️ Плей-лист', `/playlist/${r.playlist_id}`) : new InlineKeyboard()).row();
    kb.add(...appBtn(miss.length ? `🔎 Найти остальные (${miss.length})` : '📋 Подробнее', `/import?id=${r.id}`).inline_keyboard[0]);
    return edit(`✅ <b>${name}</b>\n\nНайдено: <b>${found} из ${r.items.length}</b>${r.to_library ? `\nДобавлено в медиатеку: ${found}` : ''}${miss.length ? `\nНе найдено: ${miss.length}\n${list}${miss.length > 6 ? `\n…и ещё ${miss.length - 6}` : ''}` : ''}`, kb);
  };
  try {
    const r = await startImport(u.id, input);
    onImportProgress(r.id, (x) => show(x));
    show(r, true);
  } catch (e: any) { await edit(`😕 ${esc(e.message ?? 'Не получилось')}`); }
}
async function spotifyImport(ctx: Context, u: UserRow, text: string) {
  try {
    const r = await inputFrom({ text });
    if (r.input) return runImportChat(ctx, u, r.input);
  } catch (e: any) { return ctx.reply(`😕 ${e.message}`); }
}

async function sendTrackCard(ctx: Context, u: UserRow, id: string) {
  let t: TrackRow;
  try { t = await getTrackFor(id, u.id); } catch (e) {
    return ctx.reply(e instanceof HttpError && e.status === 403 ? '🔒 Это приватная композиция — доступ есть только у владельца.' : '😕 Композиция не найдена или удалена.');
  }
  const owner = await one<UserRow>('SELECT * FROM users WHERE id=$1', [t.owner_id]);
  const kb = appBtn('▶️ Слушать', `/track/${t.id}`);
  if (t.owner_id !== u.id && canSave(t, u.id)) kb.row().text('➕ В мою библиотеку', `lib:${t.id}`);
  if (canSave(t, u.id)) kb.row().text('📁 В плей-лист', `addpl:${t.id}`);
  const text = `🎵 <b>${esc(t.title)}</b>\n${esc(t.artist)}${t.duration_ms ? ` · ${fmtDur(t.duration_ms)}` : ''}\n\nДобавил(а): ${esc(owner ? displayName(owner) : '—')}`;
  return ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
}

async function sendTop(ctx: Context) {
  const rows = await q<TrackRow>(`SELECT t.* FROM tracks t WHERE t.status='ready' AND t.visibility='public' AND t.source='soundcloud_embed' AND t.embed->'curated' ? 'hits'
    ORDER BY (t.embed->>'sc_plays')::bigint DESC NULLS LAST LIMIT 10`);
  if (!rows.length) return ctx.reply('🔥 Чарт ещё собирается — загляните чуть позже.');
  const kb = new InlineKeyboard();
  rows.forEach((t, i) => kb.text(`${i + 1}. ${t.title} — ${t.artist}`.slice(0, 60), `tc:${t.id}`).row());
  kb.add(...(appBtn('🎧 Слушать всё в приложении', '/').inline_keyboard[0]));
  return ctx.reply('🔥 <b>Популярное сейчас</b>\nНажмите на трек:', { parse_mode: 'HTML', reply_markup: kb });
}
function sendWaveInfo(ctx: Context) {
  return ctx.reply('🌊 <b>Моя волна</b> — бесконечный поток музыки под ваш вкус.\nЛайки и пропуски делают его точнее. Откройте приложение и нажмите ▶ на карточке «Моя волна».',
    { parse_mode: 'HTML', reply_markup: appBtn('🌊 Включить волну', '/') });
}

async function replySearch(ctx: Context, query: string) {
  await ctx.replyWithChatAction('typing').catch(() => {});
  const found = await findMusic(query, 7);
  if (!found.length) return ctx.reply(`🔎 По запросу «${esc(query.slice(0, 60))}» ничего не нашлось. Попробуйте иначе — например, «исполнитель название».`, { parse_mode: 'HTML' });
  const kb = new InlineKeyboard();
  for (const f of found) kb.add(foundButton(f) as any).row();
  kb.add(...(appBtn('🔎 Ещё в приложении', `/search?q=${encodeURIComponent(query.slice(0, 60))}`).inline_keyboard[0]));
  return ctx.reply(`🔎 <b>${esc(query.slice(0, 60))}</b> — нашёл ${found.length}:`, { parse_mode: 'HTML', reply_markup: kb });
}

async function sendPlaylistCard(ctx: Context, u: UserRow, id: string) {
  const p = await one('SELECT p.*, (SELECT count(*)::int FROM playlist_tracks WHERE playlist_id=p.id) n FROM playlists p WHERE p.id=$1', [id]);
  if (!p || (p.visibility === 'private' && p.owner_id !== u.id)) return ctx.reply('🔒 Плей-лист не найден или приватный.');
  return ctx.reply(`💿 <b>${esc(p.title)}</b>\n${p.n} треков${p.description ? `\n\n${esc(p.description)}` : ''}`, { parse_mode: 'HTML', reply_markup: appBtn('▶️ Открыть плей-лист', `/playlist/${p.id}`) });
}

async function handleStartParam(ctx: Context, u: UserRow, param: string) {
  // sign-in request from the desktop app / a browser
  const dl = /^dl_([A-Za-z0-9_-]{16,40})$/.exec(param);
  if (dl) {
    // never sign in on /start alone (someone could send you their link): ask for an explicit confirmation with a code to compare
    const ok = await one(`SELECT 1 FROM login_requests WHERE code=$1 AND user_id IS NULL AND used_at IS NULL AND expires_at > now()`, [dl[1]]);
    if (!ok) { await ctx.reply('⌛ Этот запрос на вход устарел. Нажмите «Войти через Telegram» в приложении ещё раз.'); return true; }
    await ctx.reply(`💻 <b>Вход в Rubato на компьютере</b>\n\nКод в приложении должен быть: <b>${loginCheckCode(dl[1])}</b>\n\nЕсли вы сейчас ничего не открывали — не нажимайте кнопку.`,
      { parse_mode: 'HTML', reply_markup: new InlineKeyboard().text('✅ Это я — войти', `dlok:${dl[1]}`) });
    return true;
  }
  const r = resolveStartParam(param);
  if (!r) return false;
  if (r.type === 'sc') {
    try { const t = await saveSoundCloudFromApi(u.id, r.id, false); await sendTrackCard(ctx, u, t.id); }
    catch { await ctx.reply('😕 Этот трек сейчас недоступен.'); }
    return true;
  }
  if (r.type === 'track') await sendTrackCard(ctx, u, r.id);
  else if (r.type === 'playlist') await sendPlaylistCard(ctx, u, r.id);
  else if (r.type === 'profile') await ctx.reply('👤 Музыкальный профиль', { reply_markup: appBtn('Открыть профиль', r.path) });
  else if (r.type === 'game') {
    const c = r.id ? await one(`SELECT g.score, u.first_name FROM game_sessions g JOIN users u ON u.id=g.user_id WHERE g.id=$1 AND g.finished_at IS NOT NULL`, [r.id]) : null;
    await ctx.reply(c ? `⚔️ <b>${esc(c.first_name || 'Друг')}</b> бросает вам вызов в «Угадай мелодию»: <b>${c.score}</b> очков. Сможете больше?` : '🎮 Угадай мелодию',
      { parse_mode: 'HTML', reply_markup: appBtn(c ? '⚔️ Принять вызов' : '🎮 Играть', r.path) });
  }
  else if (r.type === 'room') await ctx.reply('🎧 Вас пригласили слушать музыку вместе!', { reply_markup: appBtn('Присоединиться', r.path) });
  else if (r.type === 'upload') await ctx.reply('Загрузка музыки', { reply_markup: appBtn('⬆️ Открыть загрузку', '/upload') });
  return true;
}

/** Finds links to our own platform inside arbitrary text. */
function findPlatformParam(text: string): string | null {
  const bot = config.BOT_USERNAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m1 = new RegExp(`t\\.me/${bot}(?:/\\w+)?\\?start(?:app)?=([A-Za-z0-9_-]+)`, 'i').exec(text);
  if (m1) return m1[1];
  const host = config.WEBAPP_URL.replace(/^https?:\/\//, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m2 = new RegExp(`${host}/(track|playlist|u|room)/([A-Za-z0-9-]+)`, 'i').exec(text);
  if (m2) return `${m2[1] === 'u' ? 'profile' : m2[1]}_${m2[2]}`;
  return null;
}

async function downloadTelegramFile(bot: Bot, fileId: string, dest: string) {
  const f = await bot.api.getFile(fileId);
  if (!f.file_path) throw new Error('Telegram не вернул путь к файлу');
  if (path.isAbsolute(f.file_path) && fs.existsSync(f.file_path)) { await fsp.copyFile(f.file_path, dest); return; } // local Bot API server
  const res = await fetch(`${config.TELEGRAM_API_ROOT}/file/bot${config.BOT_TOKEN}/${f.file_path}`);
  if (!res.ok || !res.body) throw new Error(`Не удалось скачать файл из Telegram (${res.status})`);
  await pipeline(Readable.fromWeb(res.body as any), fs.createWriteStream(dest));
}

const HELP = `🎧 <b>${config.APP_NAME}</b> — ваша музыкальная платформа в Telegram.

<b>Что я умею</b>
• Пришлите аудиофайл (MP3, M4A, AAC, WAV, FLAC, OGG) — добавлю в библиотеку
• Пришлите своё видео — извлеку звуковую дорожку
• Пришлите ссылку на трек — он появится в медиатеке и будет играть прямо в приложении
• Пришлите ссылку TikTok — найду этот звук и добавлю его в плеер
• Spotify: ссылка на трек, список треков или файл (CSV из Exportify, данные аккаунта Spotify) — перенесу плейлист к вам
• Пришлите ссылку на трек или плей-лист платформы — открою его
• Напишите название песни — найду и добавлю в один тап
• В любом чате: @${config.BOT_USERNAME} название — поделиться треком
• 🎮 «Угадай мелодию» — 10 раундов, рейтинг недели и вызовы друзьям

<b>Команды</b>
/music — открыть платформу
/wave — моя волна
/top — популярное сейчас
/vibe — музыка под вайб: депрессия, КС2, качалка…
/game — угадай мелодию
/achievements — мои достижения
/search — найти песню
/library — моя библиотека
/playlists — мои плей-листы
/favorites — избранное
/history — история прослушивания
/upload — добавить музыку
/profile — профиль
/login — вход с компьютера в браузере
/help — помощь`;

async function sendLoginLink(ctx: Context, u: UserRow) {
  if (ctx.chat?.type !== 'private') return ctx.reply('Команда работает только в личном чате с ботом.');
  const token = newToken();
  await createLoginToken(u.id, token);
  await ctx.reply('🔐 Ссылка для входа с компьютера (действует 10 минут, одноразовая). Никому её не пересылайте.',
    { reply_markup: new InlineKeyboard().url('Войти в браузере', webAppUrl(`/auth?token=${token}`)) });
}

export function createBot() {
  const bot = new Bot(config.BOT_TOKEN, { client: { apiRoot: config.TELEGRAM_API_ROOT } });

  bot.catch(async (err) => { await logError('bot', err.error, { update: err.ctx.update.update_id }); });

  // ---- Mandatory channel subscription: nothing works until the user joins the channel ----
  const gateKb = (ch: string, param = '') => new InlineKeyboard().url(`📢 Подписаться на ${ch}`, channelUrl(ch)).row().text('✅ Я подписался', `subchk:${param}`.slice(0, 64));
  const gateText = (ch: string) => `🎧 <b>${config.APP_NAME}</b> — полностью бесплатный.\n\nЕдинственное условие — подписка на наш канал ${ch}. Подпишитесь и нажмите «Я подписался» 👇`;
  bot.callbackQuery(/^subchk:(.*)$/, async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const ch = await requiredChannel();
    if (ch && !(await isSubscribed(u, true))) return ctx.answerCallbackQuery({ text: `Пока не видим подписку на ${ch}. Подпишитесь и нажмите ещё раз.`, show_alert: true });
    await ctx.answerCallbackQuery('Спасибо за подписку! 🎉');
    await ctx.editMessageText('✅ Подписка подтверждена — добро пожаловать в Rubato!', { reply_markup: appBtn('🎧 Открыть музыку', '/') }).catch(() => {});
    const param = ctx.match[1];
    if (param) await handleStartParam(ctx, u, param).catch(() => {});
  });
  bot.use(async (ctx, next) => {
    if (!ctx.from || ctx.from.is_bot) return next();
    const ch = await requiredChannel();
    if (!ch) return next();
    const u = await upsertTgUser({ id: ctx.from.id, first_name: ctx.from.first_name, last_name: ctx.from.last_name, username: ctx.from.username, language_code: ctx.from.language_code });
    if (await isSubscribed(u)) return next();
    if (ctx.inlineQuery) return ctx.answerInlineQuery([], { cache_time: 5, is_personal: true, button: { text: `Подпишитесь на ${ch}, чтобы пользоваться`, start_parameter: 'sub' } }).catch(() => {});
    if (ctx.callbackQuery) return ctx.answerCallbackQuery({ text: `Сначала подпишитесь на ${ch}`, show_alert: true }).catch(() => {});
    if (ctx.chat?.type !== 'private') return;
    const param = ctx.message?.text?.match(/^\/start\s+(\S+)/)?.[1] ?? '';
    return ctx.reply(gateText(ch), { parse_mode: 'HTML', reply_markup: gateKb(ch, param === 'sub' ? '' : param) });
  });

  bot.command('start', async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const param = ctx.match?.trim();
    if (param === 'login') return sendLoginLink(ctx, u);
    if (param && (await handleStartParam(ctx, u, param))) return;
    const text = `Привет, ${esc(u.first_name || 'друг')}! 👋\n\n<b>${config.APP_NAME}</b> — вся музыка прямо в Telegram.\n\n🔎 Напишите название песни — найду\n🌊 «Моя волна» — бесконечный поток под ваш вкус\n💿 Плейлисты, подборки, живые фоны\n👥 Слушайте вместе с друзьями`;
    const kb = appBtn('🎧 Открыть Rubato', '/').row().text('🥀 Вайбы', 'vibe').text('🌊 Моя волна', 'wave').row().text('🔥 Популярное', 'top').text('🎮 Угадай мелодию', 'game').row().text('❓ Что я умею', 'help');
    // banner is optional: if Telegram can't fetch it (e.g. local dev), fall back to text
    try { if (!canUseWebAppButtons()) throw 0; await ctx.replyWithPhoto(webAppUrl('/bot-banner.jpg'), { caption: text, parse_mode: 'HTML', reply_markup: kb }); }
    catch { await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb }); }
  });
  bot.command('help', (ctx) => ctx.reply(HELP, { parse_mode: 'HTML' }));
  bot.callbackQuery('top', async (ctx) => { await ctx.answerCallbackQuery(); if (await userOf(ctx)) await sendTop(ctx); });
  bot.callbackQuery('wave', async (ctx) => { await ctx.answerCallbackQuery(); if (await userOf(ctx)) await sendWaveInfo(ctx); });
  bot.callbackQuery('help', async (ctx) => { await ctx.answerCallbackQuery(); await ctx.reply(HELP, { parse_mode: 'HTML' }); });
  bot.command('music', async (ctx) => { if (await userOf(ctx)) await ctx.reply('🎧 Ваша музыка ждёт', { reply_markup: appBtn('Открыть платформу', '/') }); });
  bot.command('upload', async (ctx) => {
    if (!(await userOf(ctx))) return;
    await ctx.reply('⬆️ Чтобы добавить музыку:\n• пришлите аудиофайл или видео прямо сюда (до 20 МБ),\n• или откройте загрузку в приложении — там можно указать название, исполнителя и обложку.',
      { reply_markup: appBtn('Открыть загрузку', '/upload') });
  });

  bot.command('library', async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const rows = await q<TrackRow>(`SELECT t.* FROM library_items li JOIN tracks t ON t.id=li.track_id WHERE li.user_id=$1 AND t.status <> 'removed' ORDER BY li.added_at DESC LIMIT 10`, [u.id]);
    const total = await one<{ n: number }>('SELECT count(*)::int n FROM library_items WHERE user_id=$1', [u.id]);
    const list = rows.map((t, i) => `${i + 1}. ${esc(t.title)} — ${esc(t.artist)}${t.status === 'processing' ? ' ⏳' : t.status === 'failed' ? ' ⚠️' : ''}`).join('\n');
    await ctx.reply(rows.length ? `📚 <b>Моя библиотека</b> (${total?.n})\n\n${list}` : '📚 Библиотека пока пуста. Пришлите аудиофайл, чтобы начать!',
      { parse_mode: 'HTML', reply_markup: appBtn('Открыть библиотеку', '/library') });
  });
  bot.command('favorites', async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const rows = await q<TrackRow>(`SELECT t.* FROM favorites f JOIN tracks t ON t.id=f.track_id WHERE f.user_id=$1 AND t.status <> 'removed' ORDER BY f.created_at DESC LIMIT 10`, [u.id]);
    await ctx.reply(rows.length ? `❤️ <b>Избранное</b>\n\n${rows.map((t, i) => `${i + 1}. ${esc(t.title)} — ${esc(t.artist)}`).join('\n')}` : '❤️ В избранном пока пусто.',
      { parse_mode: 'HTML', reply_markup: appBtn('Открыть избранное', '/favorites') });
  });
  bot.command('history', async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const rows = await q(`SELECT t.title, t.artist, p.started_at FROM plays p JOIN tracks t ON t.id=p.track_id WHERE p.user_id=$1 AND t.status <> 'removed' ORDER BY p.started_at DESC LIMIT 10`, [u.id]);
    await ctx.reply(rows.length ? `🕘 <b>Недавно прослушано</b>\n\n${rows.map((t, i) => `${i + 1}. ${esc(t.title)} — ${esc(t.artist)}`).join('\n')}` : '🕘 История пока пуста.',
      { parse_mode: 'HTML', reply_markup: appBtn('Открыть историю', '/history') });
  });
  bot.command('playlists', async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const rows = await q(`SELECT p.id, p.title, p.visibility, (SELECT count(*)::int FROM playlist_tracks WHERE playlist_id=p.id) n FROM playlists p WHERE owner_id=$1 ORDER BY updated_at DESC LIMIT 8`, [u.id]);
    const kb = new InlineKeyboard();
    for (const p of rows) (canUseWebAppButtons() ? kb.webApp(`💿 ${p.title} · ${p.n}`, webAppUrl(`/playlist/${p.id}`)) : kb.url(`💿 ${p.title} · ${p.n}`, webAppUrl(`/playlist/${p.id}`))).row();
    (canUseWebAppButtons() ? kb.webApp('＋ Создать плей-лист', webAppUrl('/playlists?new=1')) : kb.url('＋ Создать плей-лист', webAppUrl('/playlists?new=1')));
    await ctx.reply(rows.length ? '💿 <b>Мои плей-листы</b>' : '💿 У вас пока нет плей-листов.', { parse_mode: 'HTML', reply_markup: kb });
  });
  bot.command('profile', async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const c = await one(`SELECT (SELECT count(*)::int FROM library_items WHERE user_id=$1) lib, (SELECT count(*)::int FROM playlists WHERE owner_id=$1) pls,
      (SELECT count(*)::int FROM favorites WHERE user_id=$1) fav, (SELECT coalesce(sum(listened_ms),0)::bigint FROM plays WHERE user_id=$1) ms`, [u.id]);
    const hours = Math.round(Number(c.ms) / 360000) / 10;
    await ctx.reply(`👤 <b>${esc(displayName(u))}</b>\n\n🎵 Треков: ${c.lib}\n💿 Плей-листов: ${c.pls}\n❤️ Избранное: ${c.fav}\n⏱ Прослушано: ${hours} ч\n\nСсылка на профиль: ${shareLinks('profile', String(u.id)).telegram}`,
      { parse_mode: 'HTML', reply_markup: appBtn('Открыть профиль', '/profile').row().url('📊 Статистика', webAppUrl('/stats')) });
  });
  bot.command('login', async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    await sendLoginLink(ctx, u);
  });

  // ---- incoming media ----
  const askRights = async (ctx: Context, p: Pending) => {
    if (p.size > BOT_API_FILE_LIMIT && config.TELEGRAM_API_ROOT.includes('api.telegram.org')) {
      return ctx.reply(`📦 Файл больше 20 МБ — Telegram не позволяет ботам скачивать такие файлы. Загрузите его через приложение (до ${config.MAX_UPLOAD_MB} МБ).`, { reply_markup: appBtn('⬆️ Загрузить в приложении', '/upload') });
    }
    const key = newId();
    pending.set(key, p);
    await ctx.reply(`🎵 <b>${esc(p.title || p.fileName)}</b>\n\nДобавить в библиотеку? Подтвердите, что у вас есть права на этот файл (ваша запись, купленный трек, свободная лицензия и т.п.).`, {
      parse_mode: 'HTML', reply_to_message_id: ctx.msg?.message_id,
      reply_markup: new InlineKeyboard().text('✅ Права есть — добавить', `imp:${key}`).row().text('Отмена', `cancel:${key}`),
    });
  };

  bot.on('message:audio', async (ctx) => {
    if (!(await userOf(ctx))) return;
    const a = ctx.message.audio;
    await askRights(ctx, { kind: 'file', fileId: a.file_id, fileName: a.file_name || `${a.performer ?? ''} - ${a.title ?? 'audio'}.mp3`, size: a.file_size ?? 0, source: 'telegram_audio', title: a.title, artist: a.performer, at: Date.now() });
  });
  bot.on('message:voice', async (ctx) => {
    if (!(await userOf(ctx))) return;
    const v = ctx.message.voice;
    await askRights(ctx, { kind: 'file', fileId: v.file_id, fileName: `Голосовое ${new Date().toLocaleDateString('ru-RU')}.ogg`, size: v.file_size ?? 0, source: 'telegram_audio', title: `Голосовое ${new Date().toLocaleString('ru-RU')}`, at: Date.now() });
  });
  bot.on(['message:video', 'message:video_note', 'message:animation'], async (ctx) => {
    if (!(await userOf(ctx))) return;
    const v = ctx.message.video ?? ctx.message.video_note ?? ctx.message.animation!;
    await askRights(ctx, { kind: 'file', fileId: v.file_id, fileName: (v as any).file_name || 'video.mp4', size: v.file_size ?? 0, source: 'telegram_video', title: ctx.message.caption?.slice(0, 200), at: Date.now() });
  });
  bot.on('message:document', async (ctx) => {
    if (!(await userOf(ctx))) return;
    const d = ctx.message.document;
    const mime = d.mime_type ?? '';
    const isAudio = mime.startsWith('audio/') || /\.(mp3|m4a|aac|wav|flac|ogg|opus|aiff?)$/i.test(d.file_name ?? '');
    const isVideo = mime.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v)$/i.test(d.file_name ?? '');
    if (/\.(csv|tsv|json|txt)$/i.test(d.file_name ?? '')) {
      // a track list (Exportify CSV, Spotify account data, a text list) → import
      const u = await userOf(ctx); if (!u) return;
      if ((d.file_size ?? 0) > 8 * 1024 * 1024) return ctx.reply('Файл больше 8 МБ — откройте «Импорт» в приложении или пришлите один плейлист.');
      const tmp = path.join(config.TMP_DIR, `list-${newId()}`);
      try {
        await fsp.mkdir(config.TMP_DIR, { recursive: true });
        await downloadTelegramFile(bot, d.file_id, tmp);
        const text = await fsp.readFile(tmp, 'utf8');
        const r = await inputFrom({ text, filename: d.file_name ?? 'list.txt' });
        if (r.input) return runImportChat(ctx, u, r.input);
        const key = newId(); importLists.set(key, { text, filename: d.file_name ?? '', at: Date.now() });
        const kb = new InlineKeyboard();
        for (const c of r.choose!.slice(0, 30)) kb.text(`${c.name} · ${c.total}`.slice(0, 60), `impl:${key}:${c.index}`).row();
        return ctx.reply(`В файле ${r.choose!.length} плейлистов — какой перенести?${r.choose!.length > 30 ? ' (показаны первые 30, остальные — в приложении)' : ''}`, { reply_markup: kb });
      } catch (e: any) { return ctx.reply(`😕 ${esc(e.message ?? 'Не удалось прочитать файл')}`, { parse_mode: 'HTML' }); }
      finally { await fsp.rm(tmp, { force: true }).catch(() => {}); }
    }
    if (!isAudio && !isVideo) return ctx.reply('Этот тип файла не поддерживается. Пришлите аудио (MP3, M4A, AAC, WAV, FLAC, OGG) или видео.');
    await askRights(ctx, { kind: 'file', fileId: d.file_id, fileName: d.file_name || 'file', size: d.file_size ?? 0, source: isVideo ? 'telegram_video' : 'telegram_audio', at: Date.now() });
  });

  bot.callbackQuery(/^impl:([A-Za-z0-9]+):(\d+)$/, async (ctx) => {
    const p = importLists.get(ctx.match[1]);
    if (!p) return ctx.answerCallbackQuery({ text: 'Файл устарел — пришлите его ещё раз', show_alert: true });
    const u = await userOf(ctx); if (!u) return;
    await ctx.answerCallbackQuery();
    const r = await inputFrom({ text: p.text, filename: p.filename, pick: Number(ctx.match[2]) }).catch(() => null);
    if (r?.input) await runImportChat(ctx, u, r.input);
  });

  bot.callbackQuery(/^cancel:(.+)$/, async (ctx) => {
    pending.delete(ctx.match[1]);
    await ctx.answerCallbackQuery('Отменено');
    await ctx.editMessageText('Отменено.').catch(() => {});
  });

  bot.callbackQuery(/^imp:(.+)$/, async (ctx) => {
    const p = pending.get(ctx.match[1]);
    if (!p || p.kind !== 'file') return ctx.answerCallbackQuery({ text: 'Запрос устарел, пришлите файл ещё раз', show_alert: true });
    const u = await userOf(ctx); if (!u) return;
    pending.delete(ctx.match[1]);
    await ctx.answerCallbackQuery('Обрабатываю…');
    await ctx.editMessageText('⏳ Загружаю и обрабатываю файл…').catch(() => {});
    const tmp = path.join(config.TMP_DIR, `tg-${u.id}-${Date.now()}`);
    await fsp.mkdir(config.TMP_DIR, { recursive: true });
    try {
      await checkQuota(u.id, p.size);
      await downloadTelegramFile(bot, p.fileId, tmp);
      await createUploadedTrack({
        ownerId: u.id, filePath: tmp, originalName: p.fileName, source: p.source, title: p.title, artist: p.artist,
        rightsConfirmed: true, notifyChatId: ctx.chat!.id, tgFileId: p.fileId,
      });
    } catch (e: any) {
      if (!(e instanceof HttpError)) await logError('bot.import', e, { file: p.fileName }, u.id);
      await ctx.editMessageText(`⚠️ ${e instanceof HttpError ? e.message : 'Не удалось загрузить файл. Попробуйте ещё раз или загрузите через приложение.'}`).catch(() => {});
    } finally { await fsp.rm(tmp, { force: true }).catch(() => {}); }
  });

  // add to library
  bot.callbackQuery(/^lib:(.+)$/, async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    try {
      const t = await getTrackFor(ctx.match[1], u.id);
      if (!canSave(t, u.id)) return ctx.answerCallbackQuery({ text: 'Владелец запретил сохранять этот трек', show_alert: true });
      await q('INSERT INTO library_items(user_id, track_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [u.id, t.id]);
      await ctx.answerCallbackQuery('Добавлено в библиотеку ✅');
    } catch (e: any) { await ctx.answerCallbackQuery({ text: e.message ?? 'Ошибка', show_alert: true }); }
  });

  // choose a playlist
  bot.callbackQuery(/^addpl:(.+)$/, async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const tid = ctx.match[1];
    const rows = await q('SELECT id, title FROM playlists WHERE owner_id=$1 ORDER BY updated_at DESC LIMIT 8', [u.id]);
    const kb = new InlineKeyboard();
    for (const p of rows) kb.text(`💿 ${p.title}`, `pl:${p.id}:${tid}`).row();
    kb.text('＋ Новый плей-лист', `newpl:${tid}`);
    await ctx.answerCallbackQuery();
    await ctx.reply(rows.length ? 'В какой плей-лист добавить?' : 'У вас пока нет плей-листов — создадим?', { reply_markup: kb });
  });
  bot.callbackQuery(/^pl:([^:]+):(.+)$/, async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const [, pid, tid] = ctx.match;
    const p = await one('SELECT id, title FROM playlists WHERE id=$1 AND owner_id=$2', [pid, u.id]);
    if (!p) return ctx.answerCallbackQuery({ text: 'Плей-лист не найден', show_alert: true });
    try {
      const n = await addTracks(pid, u.id, [tid]);
      await ctx.answerCallbackQuery(n ? `Добавлено в «${p.title}»` : 'Уже есть в этом плей-листе');
      await ctx.editMessageText(n ? `✅ Добавлено в «${p.title}»` : `Трек уже есть в «${p.title}»`, { reply_markup: appBtn('Открыть плей-лист', `/playlist/${pid}`) }).catch(() => {});
    } catch (e: any) { await ctx.answerCallbackQuery({ text: e.message, show_alert: true }); }
  });
  bot.callbackQuery(/^newpl:(.+)$/, async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const n = await one<{ n: number }>('SELECT count(*)::int n FROM playlists WHERE owner_id=$1', [u.id]);
    const id = newId();
    await q('INSERT INTO playlists(id, owner_id, title) VALUES ($1,$2,$3)', [id, u.id, `Мой плей-лист №${(n?.n ?? 0) + 1}`]);
    try { await addTracks(id, u.id, [ctx.match[1]]); } catch { /* track may be unavailable */ }
    await ctx.answerCallbackQuery('Плей-лист создан');
    await ctx.editMessageText('✅ Создан новый плей-лист. Переименуйте его в приложении.', { reply_markup: appBtn('Открыть плей-лист', `/playlist/${id}`) }).catch(() => {});
  });

  // TikTok: save link as embedded bookmark
  bot.callbackQuery(/^tt:(.+)$/, async (ctx) => {
    const p = pending.get(ctx.match[1]);
    if (!p || p.kind !== 'tiktok') return ctx.answerCallbackQuery({ text: 'Запрос устарел, пришлите ссылку ещё раз', show_alert: true });
    const u = await userOf(ctx); if (!u) return;
    try {
      const meta = await fetchTikTokMeta(p.url);
      if (!meta.embedUrl) throw new Error('встроенный плеер недоступен');
      const id = newId();
      let coverKey: string | null = null;
      if (meta.thumbnail) {
        try { const r = await fetch(meta.thumbnail, { signal: AbortSignal.timeout(8000) }); if (r.ok) coverKey = (await saveImage(`covers/${id}.webp`, Buffer.from(await r.arrayBuffer()))).key; } catch { /* optional */ }
      }
      await q(`INSERT INTO tracks(id, owner_id, title, artist, cover_key, kind, source, source_url, embed, visibility, allow_save, status)
        VALUES ($1,$2,$3,$4,$5,'embed','tiktok_embed',$6,$7,$8,false,'ready')`,
        [id, u.id, (meta.musicTitle || meta.title).slice(0, 200), meta.author.slice(0, 200), coverKey, p.url, { provider: 'tiktok', embed_url: meta.embedUrl, video_id: meta.videoId, author_url: meta.authorUrl }, await linkVisibility(u.id)]);
      await q('INSERT INTO library_items(user_id, track_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [u.id, id]);
      pending.delete(ctx.match[1]);
      await ctx.answerCallbackQuery('Сохранено');
      await ctx.editMessageText('🔖 Ссылка сохранена в библиотеке (раздел «TikTok»), воспроизводится через официальный плеер TikTok.', { reply_markup: appBtn('Открыть', `/track/${id}`) }).catch(() => {});
    } catch (e: any) { await ctx.answerCallbackQuery({ text: `Не удалось: ${e.message}`, show_alert: true }); }
  });

  // a search result tapped: show the track card (▶️ Слушать, в библиотеку, в плей-лист)
  bot.callbackQuery(/^tc:([A-Za-z0-9_-]{4,20})$/, async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    await ctx.answerCallbackQuery();
    await sendTrackCard(ctx, u, ctx.match[1]);
  });
  bot.callbackQuery(/^scc:(\d{1,20})$/, async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    try { const t = await saveSoundCloudFromApi(u.id, ctx.match[1], false); await ctx.answerCallbackQuery(); await sendTrackCard(ctx, u, t.id); }
    catch (e: any) { await ctx.answerCallbackQuery({ text: e.message ?? 'Трек недоступен', show_alert: true }); }
  });
  bot.command('top', async (ctx) => { if (await userOf(ctx)) await sendTop(ctx); });
  bot.command('wave', async (ctx) => { if (await userOf(ctx)) await sendWaveInfo(ctx); });
  const sendVibes = async (ctx: Context) => {
    const kb = new InlineKeyboard();
    MOODS.forEach((m, i) => {
      const label = `${m.emoji} ${m.title}`; const url = webAppUrl(`/mood/${m.id}?play=1`);
      if (canUseWebAppButtons()) kb.webApp(label, url); else kb.url(label, url);
      if (i % 2 === 1) kb.row();
    });
    await ctx.reply('🎧 <b>Выбери вайб</b>\n\nДепрессия, КС2, качалка или ночной дрифт — нажми, и музыка под настроение заиграет сразу, без конца.', { parse_mode: 'HTML', reply_markup: kb });
  };
  bot.command('vibe', async (ctx) => { if (await userOf(ctx)) await sendVibes(ctx); });
  bot.callbackQuery('vibe', async (ctx) => { await ctx.answerCallbackQuery(); if (await userOf(ctx)) await sendVibes(ctx); });
  bot.command('game', async (ctx) => {
    if (!(await userOf(ctx))) return;
    await ctx.reply('🎮 <b>Угадай мелодию</b>\n\n10 отрывков по 15 секунд — выберите правильный трек из четырёх. Чем быстрее ответ, тем больше очков, серия правильных ответов умножает счёт.\n\nЛучший результат недели попадает в рейтинг 🏆',
      { parse_mode: 'HTML', reply_markup: appBtn('🎮 Играть', '/game') });
  });
  bot.callbackQuery('game', async (ctx) => { await ctx.answerCallbackQuery(); await ctx.reply('🎮 Угадай мелодию', { reply_markup: appBtn('🎮 Играть', '/game') }); });
  bot.command('achievements', async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const a = await achievementsOf(u.id);
    const got = a.items.filter((i) => i.unlocked).map((i) => i.emoji).join(' ');
    await ctx.reply(`🏅 <b>Достижения: ${a.unlocked} из ${a.total}</b>\n${got || 'Пока ни одного — включите музыку!'}\n\n🔥 Серия: ${a.streak.current} дн. подряд (рекорд ${a.streak.best})`,
      { parse_mode: 'HTML', reply_markup: appBtn('🏅 Все достижения', '/achievements') });
  });
  bot.command('search', async (ctx) => {
    if (!(await userOf(ctx))) return;
    const query = (ctx.match ?? '').toString().trim();
    if (!query) return ctx.reply('🔎 Напишите название песни или исполнителя — просто сообщением, без команды.');
    return replySearch(ctx, query);
  });

  bot.callbackQuery(/^dlok:([A-Za-z0-9_-]{16,40})$/, async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const r = await one(`UPDATE login_requests SET user_id=$2 WHERE code=$1 AND user_id IS NULL AND used_at IS NULL AND expires_at > now() RETURNING code`, [ctx.match[1], u.id]);
    await ctx.answerCallbackQuery(r ? 'Готово' : 'Запрос устарел');
    await ctx.editMessageText(r ? '✅ Вход подтверждён — вернитесь в приложение Rubato, оно откроется само.' : '⌛ Запрос на вход устарел. Нажмите «Войти через Telegram» в приложении ещё раз.').catch(() => {});
  });

  bot.callbackQuery(/^scp:(\d{1,20})$/, async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    try {
      const t = await saveSoundCloudFromApi(u.id, ctx.match[1], true);
      await ctx.answerCallbackQuery('Добавлено 🎧');
      await ctx.editMessageText(`✅ «${esc(t.title)}» — ${esc(t.artist)}\nв вашей медиатеке.`, { parse_mode: 'HTML', reply_markup: appBtn('▶️ Слушать', `/track/${t.id}`).row().text('📁 В плей-лист', `addpl:${t.id}`) }).catch(() => {});
    } catch (e: any) { await ctx.answerCallbackQuery({ text: e.message ?? 'Не удалось добавить', show_alert: true }); }
  });

  bot.callbackQuery(/^sc:(.+)$/, async (ctx) => {
    const p = pending.get(ctx.match[1]);
    if (!p || p.kind !== 'soundcloud') return ctx.answerCallbackQuery({ text: 'Запрос устарел, пришлите ссылку ещё раз', show_alert: true });
    const u = await userOf(ctx); if (!u) return;
    try {
      const t = await saveSoundCloudTrack(u.id, p.url);
      pending.delete(ctx.match[1]);
      await ctx.answerCallbackQuery('Сохранено');
      await ctx.editMessageText(`✅ «${t!.title}» — ${t!.artist}\nв вашей библиотеке${t!.visibility === 'public' ? ' и в общем каталоге' : ''}.`, { reply_markup: appBtn('▶️ Слушать', `/track/${t!.id}`).row().text('📁 В плей-лист', `addpl:${t!.id}`) }).catch(() => {});
    } catch (e: any) { await ctx.answerCallbackQuery({ text: e.message ?? 'Ошибка', show_alert: true }); }
  });

  bot.on('message:text', async (ctx) => {
    const u = await userOf(ctx); if (!u) return;
    const text = ctx.message.text;
    const param = findPlatformParam(text);
    if (param && (await handleStartParam(ctx, u, param))) return;
    if (hasSpotifyLink(text) || (text.split('\n').filter((l) => /\s[-–—]\s/.test(l)).length >= 3)) return spotifyImport(ctx, u, text);
    const sc = extractSoundCloudUrl(text);
    if (sc) {
      try {
        const m = await fetchSoundCloudMeta(sc);
        const key = newId(); pending.set(key, { kind: 'soundcloud', url: sc, at: Date.now() });
        return ctx.reply(`🎵 <b>${esc(m.title)}</b>\n${esc(m.artist)}${m.isPlaylist ? '\n(плей-лист)' : ''}\n\nСохраню в вашу медиатеку — слушать можно прямо в приложении.`,
          { parse_mode: 'HTML', reply_markup: new InlineKeyboard().text('🎧 Сохранить и слушать', `sc:${key}`) });
      } catch (e: any) {
        return ctx.reply(`🎵 Не удалось открыть ссылку: ${esc(e.message)}. Проверьте, что трек публичный.`, { parse_mode: 'HTML' });
      }
    }
    const tt = extractTikTokUrl(text);
    if (tt) {
      // TikTok → the same sound on SoundCloud, added as a normal audio track (no video)
      let m;
      try { m = await fetchTikTokMeta(tt); } catch (e: any) { return ctx.reply(`🎬 Не удалось открыть ссылку TikTok (${esc(e.message)}). Возможно, видео приватное или удалено.`, { parse_mode: 'HTML' }); }
      const query = tiktokSoundQuery(m);
      const found = query && soundCloudSearchEnabled() ? await searchSoundCloud(query, 8).catch(() => []) : [];
      const head = `🎵 Звук из TikTok${m.musicTitle ? `: <b>${esc(m.musicTitle.slice(0, 120))}</b>` : ''}`;
      if (!found.length) {
        return ctx.reply(`${head}

Не нашёл этот звук 😕
Попробуйте поиск в приложении по названию песни. Если это ваше собственное видео — пришлите сам файл, я достану из него звук.`,
          { parse_mode: 'HTML', reply_markup: appBtn('🔎 Искать в приложении', `/search?q=${encodeURIComponent(query ?? '')}`) });
      }
      const kb = new InlineKeyboard();
      for (const r of found.slice(0, 5)) kb.text(`${r.preview_only ? '⏱ ' : '▶️ '}${r.title} — ${r.artist}`.slice(0, 60), `scp:${r.sc_id}`).row();
      kb.add(...(appBtn('🔎 Другие варианты', `/search?q=${encodeURIComponent(query!)}`).inline_keyboard[0]));
      return ctx.reply(`${head}

Нашёл — выберите трек, и он появится у вас в медиатеке и в плеере:`, { parse_mode: 'HTML', reply_markup: kb });
    }
    if (text.startsWith('/')) return ctx.reply('Неизвестная команда. /help — список команд.');
    // any other text = "find me this song"
    if (text.trim().length >= 2 && text.length <= 100 && !/https?:\/\//.test(text)) return replySearch(ctx, text.trim());
    await ctx.reply('Пришлите название песни, аудиофайл, видео или ссылку на трек — или откройте приложение.', { reply_markup: appBtn('🎧 Открыть', '/') });
  });

  // Inline mode: @bot <query> — share your tracks into any chat
  // Inline mode: @bot <song> in ANY chat → share a track with a "▶️ Слушать" button (enable it in BotFather: /setinline)
  bot.on('inline_query', async (ctx) => {
    const u = await upsertTgUser({ id: ctx.from.id, first_name: ctx.from.first_name, last_name: ctx.from.last_name, username: ctx.from.username });
    if (u.is_banned) return ctx.answerInlineQuery([], { cache_time: 60 });
    const query = ctx.inlineQuery.query.trim();
    let found: Found[];
    if (query.length < 2) {
      const rows = await q<TrackRow>(`SELECT t.* FROM tracks t WHERE t.status='ready' AND t.visibility='public' AND t.source='soundcloud_embed' AND t.embed->'curated' ? 'hits'
        ORDER BY (t.embed->>'sc_plays')::bigint DESC NULLS LAST LIMIT 15`);
      found = rows.map((t) => ({ kind: 'track' as const, id: t.id, title: t.title, artist: t.artist, duration_ms: t.duration_ms, thumb: t.cover_key ? coverUrl(t.cover_key) : null }));
    } else found = await findMusic(query, 15);
    const results: InlineQueryResultArticle[] = [];
    if (/^(игра|игру|game|угадай)/i.test(query) || query.length < 2) {
      results.push({ type: 'article', id: 'game', title: '🎮 Угадай мелодию — сыграем?', description: '10 отрывков, 4 варианта, кто быстрее угадает',
        input_message_content: { message_text: '🎮 <b>Угадай мелодию в Rubato</b>\n\n10 отрывков по 15 секунд. Угадаешь больше меня?', parse_mode: 'HTML' },
        reply_markup: new InlineKeyboard().url('🎮 Играть', appLink('game')) });
    }
    results.push(...found.map((f): InlineQueryResultArticle => {
      const links = shareLinks(f.kind === 'track' ? 'track' : 'sc', f.id);
      const thumb = f.thumb && /^https:\/\//.test(f.thumb) ? f.thumb : config.PUBLIC_API_URL && f.thumb ? `${config.PUBLIC_API_URL}${f.thumb}` : null;
      return {
        type: 'article', id: `${f.kind}:${f.id}`.slice(0, 64), title: f.title, description: `${f.artist}${f.duration_ms ? ` · ${fmtDur(f.duration_ms)}` : ''}`,
        ...(thumb ? { thumbnail_url: thumb } : {}),
        input_message_content: { message_text: `🎵 <b>${esc(f.title)}</b> — ${esc(f.artist)}`, parse_mode: 'HTML' },
        reply_markup: new InlineKeyboard().url('▶️ Слушать в Rubato', links.telegram),
      };
    }));
    await ctx.answerInlineQuery(results, { cache_time: 30, is_personal: false, button: canUseWebAppButtons()
      ? { text: query.length < 2 ? '🔥 Популярное — или начните вводить название' : '🎧 Открыть Rubato', web_app: { url: webAppUrl('/') } }
      : { text: '🎧 Открыть Rubato', start_parameter: 'inline' } });
  });

  return bot;
}

/** Watches whether a Main Mini App is configured (BotFather → Bot Settings → Configure Mini App). */
export function watchMainApp(bot: Bot) {
  const check = () => bot.api.getMe().then((me) => setMainAppDetected(!!(me as any).has_main_web_app)).catch(() => {});
  check();
  const t = setInterval(check, 5 * 60_000); t.unref?.();
  return () => clearInterval(t);
}

export async function setupBotProfile(bot: Bot) {
  await bot.api.setMyCommands([
    { command: 'music', description: '🎧 Открыть Rubato' },
    { command: 'wave', description: '🌊 Моя волна' },
    { command: 'top', description: '🔥 Популярное сейчас' },
    { command: 'vibe', description: '🥀 Вайбы: депрессия, КС2, качалка…' },
    { command: 'game', description: '🎮 Угадай мелодию' },
    { command: 'achievements', description: '🏅 Мои достижения' },
    { command: 'search', description: '🔎 Найти песню' },
    { command: 'library', description: 'Моя библиотека' },
    { command: 'playlists', description: 'Мои плей-листы' },
    { command: 'favorites', description: 'Избранное' },
    { command: 'history', description: 'История прослушивания' },
    { command: 'upload', description: 'Добавить музыку' },
    { command: 'profile', description: 'Профиль' },
    { command: 'login', description: 'Вход с компьютера' },
    { command: 'help', description: 'Помощь' },
  ]);
  if (canUseWebAppButtons()) await bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: '🎧 Rubato', web_app: { url: webAppUrl('/') } } });
  // what people see in an empty chat / in the bot's profile
  await bot.api.setMyDescription('🎧 Rubato — вся музыка прямо в Telegram.\n\n🔎 Напишите название песни — найду\n🌊 «Моя волна» — бесконечный поток под ваш вкус\n💿 Плейлисты, подборки под настроение, живые фоны\n👥 Слушайте вместе с друзьями\n\nБесплатно. Нажмите «Старт» 👇').catch(() => {});
  await bot.api.setMyShortDescription('Музыка прямо в Telegram: поиск, «Моя волна», плейлисты и совместное прослушивание. Бесплатно.').catch(() => {});
}

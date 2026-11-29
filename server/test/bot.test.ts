/**
 * Bot tests: real handlers + real DB/FFmpeg; Telegram API calls are intercepted.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rubato-bot-'));
Object.assign(process.env, {
  NODE_ENV: 'test', BOT_TOKEN: '42:BOT-test', BOT_USERNAME: 'rubato_test_bot', STORAGE_DRIVER: 'local',
  STORAGE_DIR: path.join(tmp, 'storage'), TMP_DIR: path.join(tmp, 'work'), WEBAPP_URL: 'https://music.example.com',
  DATABASE_URL: process.env.TEST_DATABASE_URL || 'postgres://rubato:rubato@localhost:5432/rubato_test',
});

let bot: any, pool: any, worker: any, q: any;
const calls: { method: string; payload: any }[] = [];
const audioFile = path.join(tmp, 'song.mp3');
let upd = 1;

before(async () => {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=3', '-c:a', 'libmp3lame', audioFile]);
  ({ pool, q } = await import('../src/db/index.js'));
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await (await import('../src/db/migrate.js')).migrate(() => {});
  const { createBot } = await import('../src/bot/index.js');
  bot = createBot();
  bot.botInfo = { id: 42, is_bot: true, first_name: 'Rubato', username: 'rubato_test_bot', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: true };
  bot.api.config.use(async (_prev: any, method: string, payload: any) => {
    calls.push({ method, payload });
    if (method === 'getFile') return { ok: true, result: { file_id: payload.file_id, file_unique_id: 'u', file_path: String(payload.file_id).startsWith('local:') ? String(payload.file_id).slice(6) : audioFile } };
    return { ok: true, result: method.startsWith('send') || method === 'editMessageText' ? { message_id: 1, date: 0, chat: { id: 7, type: 'private' } } : true };
  });
  // the worker notifies through its own Api instance; intercept that too
  const notify = await import('../src/lib/notify.js');
  notify.botApi()!.config.use(async (_p: any, method: string, payload: any) => { calls.push({ method, payload }); return { ok: true, result: { message_id: 2, date: 0, chat: { id: 7, type: 'private' } } }; });
  worker = (await import('../src/jobs/worker.js')).startWorker(1, () => {});
});
after(async () => { worker.stop(); await new Promise((r) => setTimeout(r, 200)); await pool.end(); fs.rmSync(tmp, { recursive: true, force: true }); });

const from = { id: 7, is_bot: false, first_name: 'Маша', username: 'masha' };
const chat = { id: 7, type: 'private' as const, first_name: 'Маша' };
const msg = (extra: any) => bot.handleUpdate({ update_id: upd++, message: { message_id: upd, date: Math.floor(Date.now() / 1000), chat, from, ...extra } });
const cb = (data: string) => bot.handleUpdate({ update_id: upd++, callback_query: { id: String(upd), from, chat_instance: 'x', data, message: { message_id: 5, date: 0, chat, from } } });
const last = (m: string) => [...calls].reverse().find((c) => c.method === m)?.payload;

test('/start greets and offers to open the Mini App', async () => {
  await msg({ text: '/start', entities: [{ type: 'bot_command', offset: 0, length: 6 }] });
  const p = last('sendPhoto') ?? last('sendMessage');
  assert.match(p.caption ?? p.text, /Привет, Маша/);
  assert.equal(p.photo, 'https://music.example.com/bot-banner.jpg', 'welcome banner');
  assert.equal(p.reply_markup.inline_keyboard[0][0].web_app.url, 'https://music.example.com/');
  const [u] = await q('SELECT * FROM users WHERE tg_id=7');
  assert.ok(u, 'user registered in the shared DB');
});

test('audio file → rights confirmation → library → processed → notification', async () => {
  await msg({ audio: { file_id: 'FILE1', file_unique_id: 'u1', duration: 3, title: 'Летняя', performer: 'Маша', file_size: 50000 } });
  const ask = last('sendMessage');
  assert.match(ask.text, /Подтвердите, что у вас есть права/);
  const confirm = ask.reply_markup.inline_keyboard[0][0].callback_data;
  await cb(confirm);
  const [t] = await q(`SELECT * FROM tracks WHERE source='telegram_audio'`);
  assert.equal(t.title, 'Летняя');
  for (let i = 0; i < 60; i++) { const [r] = await q('SELECT status FROM tracks WHERE id=$1', [t.id]); if (r.status !== 'processing') break; await new Promise((r) => setTimeout(r, 200)); }
  const [done] = await q('SELECT * FROM tracks WHERE id=$1', [t.id]);
  assert.equal(done.status, 'ready');
  const n = calls.find((c) => c.method === 'sendMessage' && /добавлено в вашу библиотеку/.test(c.payload.text));
  assert.ok(n, 'user notified when processing finished');
  assert.equal(n!.payload.reply_markup.inline_keyboard[0][0].web_app.url, `https://music.example.com/track/${t.id}`);
  // add to a new playlist from the chat
  await cb(`newpl:${t.id}`);
  const [pl] = await q('SELECT p.*, (SELECT count(*)::int FROM playlist_tracks WHERE playlist_id=p.id) n FROM playlists p');
  assert.equal(pl.n, 1);
  await cb(`pl:${pl.id}:${t.id}`);
  assert.match(last('editMessageText').text, /уже есть/);
});

test('platform link in chat opens the right track; private tracks are protected', async () => {
  const [t] = await q('SELECT id FROM tracks LIMIT 1');
  await msg({ text: `глянь https://t.me/rubato_test_bot?start=track_${t.id}` });
  assert.match(last('sendMessage').text, /Летняя/);
  // another user cannot see a private track
  const other = { id: 8, is_bot: false, first_name: 'Петя' };
  await bot.handleUpdate({ update_id: upd++, message: { message_id: 99, date: 0, chat: { id: 8, type: 'private' }, from: other, text: `/start track_${t.id}`, entities: [{ type: 'bot_command', offset: 0, length: 6 }] } });
  assert.match(last('sendMessage').text, /приватная/);
});

test('TikTok link: never downloads anything from TikTok — looks the sound up on SoundCloud instead', async () => {
  const before = calls.length;
  await msg({ text: 'https://www.tiktok.com/@someone/video/7234567890123456789' });
  const p = last('sendMessage');
  assert.match(p.text, /TikTok/);
  assert.ok(!calls.slice(before).some((c) => c.method === 'getFile'), 'no file is fetched');
});

test('commands: /library /playlists /favorites /history /profile /login /help', async () => {
  for (const c of ['library', 'playlists', 'favorites', 'history', 'profile', 'login', 'help']) {
    const before = calls.length;
    await msg({ text: `/${c}`, entities: [{ type: 'bot_command', offset: 0, length: c.length + 1 }] });
    assert.ok(calls.slice(before).some((x) => x.method === 'sendMessage'), `/${c} replied`);
  }
  assert.match(last('sendMessage').text, /\/upload/);
  const [tok] = await q('SELECT * FROM login_tokens');
  assert.ok(tok, '/login issued a one-time token');
});

test('unsupported document is refused', async () => {
  await msg({ document: { file_id: 'D', file_unique_id: 'd', file_name: 'setup.exe', mime_type: 'application/x-msdownload' } });
  assert.match(last('sendMessage').text, /не поддерживается/);
});

test('SoundCloud link in chat: card with "save and listen" (or a clear error when SoundCloud is unreachable)', async () => {
  await msg({ text: 'https://soundcloud.com/some-artist/night-song' });
  const p = last('sendMessage');
  assert.match(p.text, /ссылк|медиатек/i);
  assert.doesNotMatch(p.text, /SoundCloud/, 'the source is not advertised in chat');
});

test('desktop sign-in in the bot: /start shows a check code and needs an explicit tap (anti-phishing)', async () => {
  const code = 'AbCdEfGhIjKlMnOpQrStUv';
  await q(`INSERT INTO login_requests(code, expires_at) VALUES ($1, now() + interval '5 minutes')`, [code]);
  await msg({ text: `/start dl_${code}`, entities: [{ type: 'bot_command', offset: 0, length: 6 }] });
  const p = last('sendMessage');
  const { loginCheckCode } = await import('../src/routes/auth.js');
  assert.match(p.text, new RegExp(loginCheckCode(code)));
  assert.equal(p.reply_markup.inline_keyboard[0][0].callback_data, `dlok:${code}`);
  const [before] = await q('SELECT user_id FROM login_requests WHERE code=$1', [code]);
  assert.equal(before.user_id, null, 'not signed in by /start alone');
  await cb(`dlok:${code}`);
  const [after] = await q('SELECT user_id FROM login_requests WHERE code=$1', [code]);
  assert.ok(after.user_id, 'confirmed by the button');
});

test('plain text = song search; /top; inline mode shares tracks with a «Слушать» button', async () => {
  const [t] = await q(`SELECT id, title FROM tracks WHERE status='ready' AND visibility='public' LIMIT 1`);
  const word = t ? (t.title.split(/\s+/).find((w: string) => w.length > 3) ?? t.title) : 'night drive';
  await msg({ text: word });
  const p = last('sendMessage');
  assert.match(p.text, /нашёл|ничего не нашлось/);
  if (/нашёл/.test(p.text)) assert.ok(p.reply_markup.inline_keyboard.flat().some((b: any) => /^(tc|scc):/.test(b.callback_data ?? '')));
  await msg({ text: '/top', entities: [{ type: 'bot_command', offset: 0, length: 4 }] });
  assert.match(last('sendMessage').text, /Популярное|Чарт/);
  await bot.handleUpdate({ update_id: upd++, inline_query: { id: 'iq1', from, query: word, offset: '' } } as any);
  const iq = last('answerInlineQuery');
  assert.ok(Array.isArray(iq.results));
  if (iq.results.length) assert.match(iq.results[0].reply_markup.inline_keyboard[0][0].url, /^https:\/\/t\.me\/rubato_test_bot\?start(app)?=(track|sc)_/);
});

test('Spotify transfer in the bot: a pasted list starts an import; an account-data file asks which playlist', async () => {
  await msg({ text: 'Скриптонит — Положение\nБаста — Сансара\nMiyagi & Andy Panda — Kosandra' });
  assert.match(last('sendMessage').text, /Начинаю перенос/);
  for (let k = 0; k < 200; k++) { const [r] = await q(`SELECT status FROM music_imports ORDER BY created_at DESC LIMIT 1`); if (r?.status === 'done' || r?.status === 'error') break; await new Promise((x) => setTimeout(x, 50)); }
  const file = path.join(tmp, 'Playlist1.json');
  fs.writeFileSync(file, JSON.stringify({ playlists: [
    { name: 'Gym', items: [{ track: { trackName: 'Till I Collapse', artistName: 'Eminem' } }] },
    { name: 'Chill', items: [{ track: { trackName: 'Положение', artistName: 'Скриптонит' } }] }] }));
  await msg({ document: { file_id: `local:${file}`, file_unique_id: 'pl1', file_name: 'Playlist1.json', mime_type: 'application/json', file_size: 300 } });
  const ask = last('sendMessage');
  assert.match(ask.text, /2 плейлист/);
  const btn = ask.reply_markup.inline_keyboard.flat().find((b: any) => /Chill/.test(b.text));
  assert.match(btn.callback_data, /^impl:/);
  await cb(btn.callback_data);
  assert.match(last('sendMessage').text, /Начинаю перенос/);
  const [imp] = await q(`SELECT name, jsonb_array_length(items) n FROM music_imports ORDER BY created_at DESC LIMIT 1`);
  assert.deepEqual([imp.name, imp.n], ['Chill', 1]);
});

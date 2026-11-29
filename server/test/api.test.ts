/**
 * End-to-end API tests against a real PostgreSQL + FFmpeg + local storage.
 * Run: DATABASE_URL=postgres://.../rubato_test npm test
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BOT_TOKEN = '123456:TEST-token-for-signature-checks';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rubato-test-'));
Object.assign(process.env, {
  NODE_ENV: 'test', BOT_TOKEN, BOT_USERNAME: 'rubato_test_bot', STORAGE_DRIVER: 'local',
  STORAGE_DIR: path.join(tmp, 'storage'), TMP_DIR: path.join(tmp, 'work'),
  DATABASE_URL: process.env.TEST_DATABASE_URL || 'postgres://rubato:rubato@localhost:5432/rubato_test',
  ADMIN_USERNAME: 'admin', RATE_LIMIT_PER_MIN: '100000', WEBAPP_URL: 'https://music.example.com',
  SOUNDCLOUD_CLIENT_ID: 'test-sc-id', SOUNDCLOUD_CLIENT_SECRET: 'test-sc-secret',
});

let app: any, pool: any, worker: any, signInitData: any, bcrypt: any;
const files: Record<string, string> = {};

function ff(args: string[]) { execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args]); }

before(async () => {
  bcrypt = (await import('bcryptjs')).default;
  process.env.ADMIN_PASSWORD_HASH = bcrypt.hashSync('super-secret-admin', 4);
  ({ pool } = await import('../src/db/index.js'));
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const { migrate } = await import('../src/db/migrate.js');
  await migrate(() => {});
  ({ signInitData } = await import('../src/lib/telegram-auth.js'));
  const { buildApp } = await import('../src/app.js');
  app = await buildApp({ logger: false });
  const { startWorker } = await import('../src/jobs/worker.js');
  worker = startWorker(2, () => {});

  const d = path.join(tmp, 'fixtures'); fs.mkdirSync(d);
  files.cover = path.join(d, 'cover.png');
  ff(['-f', 'lavfi', '-i', 'color=c=0x8a1530:s=300x300', '-frames:v', '1', files.cover]);
  files.mp3 = path.join(d, 'Some Artist - Night Drive.mp3');
  ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-i', files.cover, '-map', '0:a', '-map', '1:v', '-c:a', 'libmp3lame', '-b:a', '128k',
    '-c:v', 'mjpeg', '-disposition:v', 'attached_pic', '-id3v2_version', '3', '-metadata', 'title=Tagged Title', '-metadata', 'artist=Tagged Artist', files.mp3]);
  files.wav = path.join(d, 'field recording.wav');
  ff(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', files.wav]);
  files.mp4 = path.join(d, 'my video.mp4');
  ff(['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', files.mp4]);
  files.silentVideo = path.join(d, 'silent.mp4');
  ff(['-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', files.silentVideo]);
  files.fake = path.join(d, 'virus.mp3');
  fs.writeFileSync(files.fake, Buffer.concat([Buffer.from('MZ\x90\x00'), Buffer.alloc(4096, 7)]));
});

after(async () => {
  worker?.stop();
  await app?.close();
  await new Promise((r) => setTimeout(r, 300));
  await pool?.end();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ---------- helpers ----------
async function login(id: number, name: string) {
  const initData = signInitData({ id, first_name: name, username: name.toLowerCase() }, BOT_TOKEN);
  const r = await app.inject({ method: 'POST', url: '/api/auth/telegram', payload: { initData } });
  assert.equal(r.statusCode, 200, r.body);
  return r.json().token as string;
}
const api = (token: string | null) => async (method: string, url: string, payload?: unknown) => {
  const r = await app.inject({ method, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  let body: any = null; try { body = r.json(); } catch { body = r.body; }
  return { status: r.statusCode, body, headers: r.headers, raw: r.rawPayload };
};

function multipart(fields: Record<string, string>, fileList: { field: string; path: string; type: string }[]) {
  const boundary = '----rubato' + Math.random().toString(16).slice(2);
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  for (const f of fileList) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${path.basename(f.path)}"\r\nContent-Type: ${f.type}\r\n\r\n`));
    chunks.push(fs.readFileSync(f.path)); chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
async function upload(token: string, file: string, type: string, fields: Record<string, string> = {}, cover?: string) {
  const fl = [{ field: 'file', path: file, type }]; if (cover) fl.push({ field: 'cover', path: cover, type: 'image/png' });
  const m = multipart({ rights_confirmed: 'true', ...fields }, fl);
  const r = await app.inject({ method: 'POST', url: '/api/upload', payload: m.payload, headers: { ...m.headers, authorization: `Bearer ${token}` } });
  return { status: r.statusCode, body: r.json() };
}
async function waitTrack(token: string, id: string, timeout = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const r = await api(token)('GET', `/api/tracks/${id}`);
    if (r.body.status !== 'processing') return r.body;
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error('timeout waiting for processing');
}

let A: string, B: string;
const ids: Record<string, string> = {};

// ---------- tests ----------
test('auth: initData signature is verified on the server', async () => {
  A = await login(111, 'Alice');
  B = await login(222, 'Bob');
  const forged = signInitData({ id: 111, first_name: 'Alice' }, '999:WRONG');
  const r = await app.inject({ method: 'POST', url: '/api/auth/telegram', payload: { initData: forged } });
  assert.equal(r.statusCode, 401);
  const tampered = signInitData({ id: 111, first_name: 'Alice' }, BOT_TOKEN).replace('111', '112');
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/telegram', payload: { initData: tampered } })).statusCode, 401);
  const old = new URLSearchParams(signInitData({ id: 1, first_name: 'x' }, BOT_TOKEN)); // expired
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000) - 3 * 86400), user: old.get('user')! });
  const { validateInitData } = await import('../src/lib/telegram-auth.js');
  assert.throws(() => validateInitData(p.toString() + '&hash=00', BOT_TOKEN));
  assert.equal((await api(null)('GET', '/api/me')).status, 401);
  assert.equal((await api('garbage')('GET', '/api/me')).status, 401);
  const me = await api(A)('GET', '/api/me');
  assert.equal(me.body.name, 'Alice');
  // start_param is returned for deep links
  const withParam = signInitData({ id: 111, first_name: 'Alice' }, BOT_TOKEN, { start_param: 'track_abc' });
  const r2 = await app.inject({ method: 'POST', url: '/api/auth/telegram', payload: { initData: withParam } });
  assert.equal(r2.json().start_param, 'track_abc');
  assert.equal(r2.json().user_id, me.body.id, 'same account on every device');
});

test('upload: MP3 with tags + embedded cover is processed, playable and seekable', async () => {
  const r = await upload(A, files.mp3, 'audio/mpeg', { visibility: 'private' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.status, 'processing');
  const t = await waitTrack(A, r.body.id);
  assert.equal(t.status, 'ready', t.error);
  assert.equal(t.title, 'Tagged Title');
  assert.equal(t.artist, 'Tagged Artist');
  assert.equal(t.format, 'mp3');
  assert.ok(t.duration_ms > 5500 && t.duration_ms < 6600, `duration ${t.duration_ms}`);
  assert.equal(t.peaks.length, 120);
  assert.ok(t.cover_url, 'embedded artwork extracted');
  assert.ok(t.in_library);
  ids.mp3 = t.id;
  // streaming with HTTP Range
  const s = await app.inject({ method: 'GET', url: t.stream_url, headers: { range: 'bytes=0-1023' } });
  assert.equal(s.statusCode, 206);
  assert.equal(s.headers['content-type'], 'audio/mpeg');
  assert.equal(s.rawPayload.length, 1024);
  assert.match(String(s.headers['content-range']), /^bytes 0-1023\/\d+$/);
  const c = await app.inject({ method: 'GET', url: t.cover_url });
  assert.equal(c.statusCode, 200);
  assert.equal(c.headers['content-type'], 'image/webp');
  // tampered signature
  const bad = await app.inject({ method: 'GET', url: t.stream_url.replace(/sig=[^&]+/, 'sig=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA') });
  assert.equal(bad.statusCode, 403);
});

test('upload: user-entered title wins, WAV is transcoded to AAC/M4A, custom cover saved', async () => {
  const r = await upload(A, files.wav, 'audio/wav', { title: 'Мой трек', artist: 'Алиса', mood: 'calm', visibility: 'public' }, files.cover);
  assert.equal(r.status, 201);
  const t = await waitTrack(A, r.body.id);
  assert.equal(t.status, 'ready', t.error);
  assert.equal(t.title, 'Мой трек');
  assert.equal(t.format, 'm4a');
  assert.equal(t.mood, 'sleep', 'old «calm» → vibe «Перед сном»');
  assert.ok(t.cover_url);
  ids.wav = t.id;
});

test('upload: audio is extracted from a user video, frame becomes the cover', async () => {
  const r = await upload(A, files.mp4, 'video/mp4', { visibility: 'unlisted' });
  const t = await waitTrack(A, r.body.id);
  assert.equal(t.status, 'ready', t.error);
  assert.equal(t.source, 'video_upload');
  assert.equal(t.format, 'm4a');
  assert.ok(t.cover_url);
  assert.equal(t.title, 'my video');
  ids.video = t.id;
});

test('upload: malicious / invalid files are rejected safely', async () => {
  const fake = await upload(A, files.fake, 'audio/mpeg');
  const t1 = await waitTrack(A, fake.body.id);
  assert.equal(t1.status, 'failed');
  assert.match(t1.error, /Неподдерживаемый тип/);
  const silent = await upload(A, files.silentVideo, 'video/mp4');
  const t2 = await waitTrack(A, silent.body.id);
  assert.equal(t2.status, 'failed');
  assert.match(t2.error, /нет звуковой дорожки/);
  const noRights = multipart({}, [{ field: 'file', path: files.wav, type: 'audio/wav' }]);
  const r = await app.inject({ method: 'POST', url: '/api/upload', payload: noRights.payload, headers: { ...noRights.headers, authorization: `Bearer ${A}` } });
  assert.equal(r.statusCode, 400, 'rights confirmation required');
  const { q } = await import('../src/db/index.js');
  const errs = await q(`SELECT * FROM jobs WHERE status='failed'`);
  assert.ok(errs.length >= 2, 'failed jobs visible for admin');
});

test('access control: private / unlisted / public, saving permissions', async () => {
  const b = api(B);
  assert.equal((await b('GET', `/api/tracks/${ids.mp3}`)).status, 403, 'private track hidden');
  assert.equal((await b('POST', `/api/tracks/${ids.mp3}/library`)).status, 403);
  assert.equal((await b('GET', `/api/tracks/${ids.video}`)).status, 200, 'unlisted reachable by link');
  const pub = await b('GET', `/api/tracks/${ids.wav}`);
  assert.equal(pub.status, 200);
  assert.ok(pub.body.stream_url);
  assert.equal(pub.body.share.telegram, `https://t.me/rubato_test_bot?start=track_${ids.wav}`);
  assert.equal((await b('POST', `/api/tracks/${ids.wav}/library`)).status, 200);
  const lib = await b('GET', '/api/library?filter=saved');
  assert.deepEqual(lib.body.items.map((t: any) => t.id), [ids.wav]);
  // owner forbids saving
  await api(A)('PATCH', `/api/tracks/${ids.video}`, { allow_save: false });
  assert.equal((await b('POST', `/api/tracks/${ids.video}/library`)).status, 403);
  // only owner edits
  assert.equal((await b('PATCH', `/api/tracks/${ids.wav}`, { title: 'hack' })).status, 403);
  assert.equal((await b('DELETE', `/api/tracks/${ids.wav}`)).status, 403);
  // unauthenticated viewer can open public track (web link)
  assert.equal((await api(null)('GET', `/api/tracks/${ids.wav}`)).status, 200);
  assert.equal((await api(null)('GET', `/api/tracks/${ids.mp3}`)).status, 403);
});

test('lyrics: owner adds LRC, synced lines parsed; others read only', async () => {
  const lrc = '[00:00.50] Первая строка\n[00:02.00] Вторая строка\n[00:03.25][00:04.00] Припев';
  const r = await api(A)('PUT', `/api/tracks/${ids.wav}/lyrics`, { text: lrc });
  assert.equal(r.status, 200);
  assert.equal(r.body.synced.length, 4);
  assert.deepEqual(r.body.synced[0], { t: 500, text: 'Первая строка' });
  const rb = await api(B)('GET', `/api/tracks/${ids.wav}/lyrics`);
  assert.equal(rb.body.can_edit, false);
  assert.match(rb.body.plain, /Вторая строка/);
  assert.equal((await api(B)('PUT', `/api/tracks/${ids.wav}/lyrics`, { text: 'x' })).status, 403);
  const plain = await api(A)('PUT', `/api/tracks/${ids.mp3}/lyrics`, { text: 'Просто текст\nбез меток' });
  assert.equal(plain.body.synced, null);
});

test('playlists: create, add, reorder, collage, privacy, copy, delete', async () => {
  const a = api(A);
  const c = await a('POST', '/api/playlists', { title: 'Ночные', description: 'Для поездок', visibility: 'private' });
  assert.equal(c.status, 201);
  const pid = c.body.id; ids.pl = pid;
  const add = await a('POST', `/api/playlists/${pid}/tracks`, { track_ids: [ids.mp3, ids.wav, ids.video, ids.mp3] });
  assert.equal(add.body.added, 3, 'duplicates ignored');
  const entries = add.body.playlist.tracks.map((t: any) => t.entry_id);
  const re = await a('PUT', `/api/playlists/${pid}/order`, { entry_ids: [...entries].reverse() });
  assert.deepEqual(re.body.tracks.map((t: any) => t.id), [ids.video, ids.wav, ids.mp3]);
  assert.equal((await a('PUT', `/api/playlists/${pid}/order`, { entry_ids: [entries[0]] })).status, 400);
  // collage built by the worker
  let pl: any;
  for (let i = 0; i < 40; i++) { pl = (await a('GET', `/api/playlists/${pid}`)).body; if (pl.cover_url) break; await new Promise((r) => setTimeout(r, 200)); }
  assert.ok(pl.cover_url, 'collage generated');
  assert.equal(pl.has_custom_cover, false);
  assert.equal((await app.inject({ method: 'GET', url: pl.cover_url })).statusCode, 200);
  // privacy
  assert.equal((await api(B)('GET', `/api/playlists/${pid}`)).status, 403);
  await a('PATCH', `/api/playlists/${pid}`, { visibility: 'public', title: 'Ночные поездки' });
  const seen = await api(B)('GET', `/api/playlists/${pid}`);
  assert.equal(seen.status, 200);
  assert.equal(seen.body.title, 'Ночные поездки');
  assert.ok(!seen.body.tracks.some((t: any) => t.id === ids.mp3), "owner's private track hidden from others");
  assert.equal((await api(B)('POST', `/api/playlists/${pid}/tracks`, { track_ids: [ids.wav] })).status, 403);
  const copy = await api(B)('POST', `/api/playlists/${pid}/copy`);
  assert.equal(copy.status, 201);
  assert.deepEqual(copy.body.tracks.map((t: any) => t.id), [ids.wav], 'only saveable tracks copied');
  // custom cover
  const m = multipart({}, [{ field: 'file', path: files.cover, type: 'image/png' }]);
  const cov = await app.inject({ method: 'POST', url: `/api/playlists/${pid}/cover`, payload: m.payload, headers: { ...m.headers, authorization: `Bearer ${A}` } });
  assert.equal(cov.json().has_custom_cover, true);
  // remove entry
  const first = re.body.tracks[0].entry_id;
  const del = await a('DELETE', `/api/playlists/${pid}/tracks/${first}`);
  assert.equal(del.body.tracks.length, 2);
  // delete playlist (copy)
  assert.equal((await api(B)('DELETE', `/api/playlists/${copy.body.id}`)).status, 200);
  assert.equal((await api(B)('GET', `/api/playlists/${copy.body.id}`)).status, 404);
});

test('favorites, plays, history, continue listening, stats, home', async () => {
  const a = api(A);
  await a('POST', `/api/tracks/${ids.wav}/favorite`);
  assert.equal((await a('GET', '/api/favorites')).body.items[0].id, ids.wav);
  const p = await a('POST', '/api/plays', { track_id: ids.mp3, context_type: 'playlist', context_id: ids.pl });
  await a('PATCH', `/api/plays/${p.body.play_id}`, { listened_ms: 3000, position_ms: 3000 });
  const p2 = await a('POST', '/api/plays', { track_id: ids.wav });
  await a('PATCH', `/api/plays/${p2.body.play_id}`, { listened_ms: 4000, position_ms: 4000, completed: true });
  assert.equal((await api(B)('PATCH', `/api/plays/${p.body.play_id}`, { listened_ms: 1, position_ms: 1 })).status, 404, 'cannot touch other users plays');
  const h = await a('GET', '/api/history');
  assert.equal(h.body.items.length, 2);
  const s = await a('GET', '/api/stats?days=30');
  assert.equal(s.body.totals.plays, 2);
  assert.equal(s.body.totals.listened_ms, 7000);
  assert.equal(s.body.top_playlist.id, ids.pl);
  assert.equal(s.body.daily.length, 30);
  const home = await a('GET', '/api/home');
  assert.equal(home.body.recent.length, 2);
  assert.ok(home.body.playlists.length >= 1);
  assert.ok(home.body.moods.length >= 6);
  assert.ok(Array.isArray(home.body.recommendations));
  const homeB = await api(B)('GET', '/api/home');
  assert.ok(homeB.body.fresh.some((t: any) => t.id === ids.wav), 'public track appears in new additions');
  assert.ok(!homeB.body.fresh.some((t: any) => t.id === ids.mp3));
});

test('search, artists, moods, radio, search history', async () => {
  const r = await api(B)('GET', `/api/search?q=${encodeURIComponent('мой')}`);
  assert.ok(r.body.tracks.some((t: any) => t.id === ids.wav));
  const r2 = await api(B)('GET', '/api/search?q=Tagged');
  assert.equal(r2.body.tracks.length, 0, 'private tracks of others never appear in search');
  const r3 = await api(A)('GET', '/api/search?q=Tagged');
  assert.equal(r3.body.tracks[0].id, ids.mp3);
  assert.ok(r3.body.artists.some((x: any) => x.name === 'Tagged Artist'));
  const pls = await api(B)('GET', `/api/search?q=${encodeURIComponent('ночные')}`);
  assert.equal(pls.body.playlists[0].id, ids.pl);
  const users = await api(B)('GET', '/api/search?q=alice');
  assert.equal(users.body.users[0].name, 'Alice');
  const hist = await api(B)('GET', '/api/search/history');
  assert.ok(hist.body.items.length >= 3);
  await api(B)('DELETE', '/api/search/history');
  assert.equal((await api(B)('GET', '/api/search/history')).body.items.length, 0);
  const mood = await api(B)('GET', '/api/moods/calm');
  assert.ok(mood.body.tracks.some((t: any) => t.id === ids.wav));
  const radio = await api(A)('GET', `/api/radio?seed=${ids.mp3}`);
  assert.ok(radio.body.length >= 1);
  assert.ok(!radio.body.some((t: any) => t.id === ids.mp3), 'seed excluded');
  const art = await api(A)('GET', `/api/artists/${encodeURIComponent('Tagged Artist')}`);
  assert.equal(art.body.tracks.length, 1);
});

test('profile, privacy settings, music activity, share links', async () => {
  const a = api(A);
  const me = (await a('GET', '/api/me')).body;
  await a('POST', '/api/me/now-playing', { track_id: ids.wav });
  let prof = await api(B)('GET', `/api/users/${me.id}`);
  assert.equal(prof.status, 200);
  assert.equal(prof.body.now_playing.track.id, ids.wav);
  assert.equal(prof.body.recent, null, 'history hidden by default');
  assert.ok(prof.body.tracks.every((t: any) => t.visibility === 'public'));
  await a('PATCH', '/api/me', { privacy: { show_activity: false, show_history: true }, bio: 'Люблю ночную музыку', prefs: { crossfade_sec: 6 } });
  prof = await api(B)('GET', `/api/users/${me.id}`);
  assert.equal(prof.body.now_playing, null);
  assert.ok(Array.isArray(prof.body.recent));
  assert.equal(prof.body.bio, 'Люблю ночную музыку');
  assert.equal((await a('GET', '/api/me')).body.prefs.crossfade_sec, 6, 'player prefs synced across devices');
  await a('PATCH', '/api/me', { privacy: { profile_public: false } });
  assert.equal((await api(B)('GET', `/api/users/${me.id}`)).status, 403);
  await a('PATCH', '/api/me', { privacy: { profile_public: true } });
  const res = await api(null)('GET', `/api/resolve/track_${ids.wav}`);
  assert.deepEqual(res.body, { type: 'track', id: ids.wav, path: `/track/${ids.wav}` });
  assert.equal((await api(null)('GET', '/api/resolve/profile_5')).body.path, '/u/5');
});

test('listening together: host controls, guests follow, private tracks refused', async () => {
  const room = await api(A)('POST', '/api/rooms');
  assert.ok(room.body.id);
  const j = await api(B)('POST', `/api/rooms/${room.body.id}/join`);
  assert.equal(j.body.members.length, 2);
  assert.equal((await api(A)('POST', `/api/rooms/${room.body.id}/state`, { track_id: ids.mp3, position_ms: 0, is_playing: true })).status, 400);
  assert.equal((await api(A)('POST', `/api/rooms/${room.body.id}/state`, { track_id: ids.wav, position_ms: 1000, is_playing: true })).status, 200);
  assert.equal((await api(B)('POST', `/api/rooms/${room.body.id}/state`, { track_id: ids.wav, position_ms: 0, is_playing: false })).status, 403);
  const st = await api(B)('GET', `/api/rooms/${room.body.id}`);
  assert.equal(st.body.track.id, ids.wav);
  assert.ok(st.body.position_ms >= 1000);
  await api(A)('POST', `/api/rooms/${room.body.id}/leave`);
  assert.equal((await api(B)('GET', `/api/rooms/${room.body.id}`)).status, 404, 'room closes when host leaves');
});

test('reports + admin panel with separate auth: overview, ban, remove content, settings', async () => {
  assert.equal((await api(B)('POST', `/api/tracks/${ids.wav}/report`, { reason: 'Нарушение авторских прав' })).status, 200);
  assert.equal((await api(A)('GET', '/api/admin/overview')).status, 401, 'user token is not an admin token');
  assert.equal((await api(null)('POST', '/api/admin/login', { username: 'admin', password: 'wrong' })).status, 401);
  const lg = await api(null)('POST', '/api/admin/login', { username: 'admin', password: 'super-secret-admin' });
  assert.equal(lg.status, 200);
  const ad = api(lg.body.token);
  assert.equal((await api(lg.body.token)('GET', '/api/me')).status, 401, 'admin token is not a user token');
  const ov = await ad('GET', '/api/admin/overview');
  assert.ok(ov.body.counts.users >= 2);
  assert.equal(ov.body.counts.open_reports, 1);
  assert.ok(ov.body.storage.bytes > 0);
  const rep = await ad('GET', '/api/admin/reports');
  assert.equal(rep.body.items[0].target_id, ids.wav);
  assert.ok((await ad('GET', '/api/admin/jobs?status=failed')).body.items.length >= 2);
  assert.ok((await ad('GET', '/api/admin/errors')).body.items.length >= 2);
  // remove content
  assert.equal((await ad('DELETE', `/api/admin/tracks/${ids.wav}`, { reason: 'Жалоба правообладателя' })).status, 200);
  assert.equal((await api(B)('GET', `/api/tracks/${ids.wav}`)).status, 404);
  assert.equal((await ad('GET', '/api/admin/overview')).body.counts.open_reports, 0);
  // ban
  const users = await ad('GET', '/api/admin/users?q=bob');
  const bob = users.body.items[0];
  await ad('POST', `/api/admin/users/${bob.id}/ban`, { reason: 'спам', notify: false });
  assert.equal((await api(B)('GET', '/api/me')).status, 403);
  await ad('POST', `/api/admin/users/${bob.id}/unban`);
  assert.equal((await api(B)('GET', '/api/me')).status, 200);
  // settings: disable uploads
  await ad('PUT', '/api/admin/settings', { uploads_enabled: false });
  const up = await upload(A, files.wav, 'audio/wav');
  assert.equal(up.status, 403);
  await ad('PUT', '/api/admin/settings', { uploads_enabled: true, user_quota_mb: 10 });
  assert.ok((await ad('GET', '/api/admin/audit')).body.items.length >= 5);
});

test('owner deletes a track: files removed, storage usage decreases', async () => {
  const before = (await api(A)('GET', '/api/me')).body.storage_bytes;
  const t = (await api(A)('GET', `/api/tracks/${ids.video}`)).body;
  assert.equal((await api(A)('DELETE', `/api/tracks/${ids.video}`)).status, 200);
  const after = (await api(A)('GET', '/api/me')).body.storage_bytes;
  assert.equal(before - after, t.size_bytes);
  assert.equal((await app.inject({ method: 'GET', url: t.stream_url })).statusCode, 404);
});

test('tiktok: non-TikTok URLs rejected; no audio extraction offered', async () => {
  assert.equal((await api(A)('POST', '/api/tiktok/resolve', { url: 'https://youtube.com/watch?v=1' })).status, 400);
  const { isTikTokUrl, videoIdFromUrl, extractTikTokUrl, fetchTikTokMeta } = await import('../src/lib/tiktok.js');
  assert.ok(isTikTokUrl('https://www.tiktok.com/@user/video/7234567890123456789'));
  assert.ok(isTikTokUrl('https://vm.tiktok.com/ZMabc123/'));
  assert.equal(videoIdFromUrl('https://www.tiktok.com/@u/video/7234567890123456789?lang=ru'), '7234567890123456789');
  assert.equal(extractTikTokUrl('смотри https://vt.tiktok.com/ZS123/ круто'), 'https://vt.tiktok.com/ZS123/');
  const fakeFetch = (async () => new Response(JSON.stringify({ title: 'dance #fyp ♬ original sound - artist', author_name: 'Some Creator',
    thumbnail_url: 'https://x/y.jpg', embed_product_id: '7234567890123456789' }), { status: 200 })) as typeof fetch;
  const meta = await fetchTikTokMeta('https://www.tiktok.com/@u/video/7234567890123456789', fakeFetch);
  assert.equal(meta.musicTitle, 'original sound - artist');
  assert.equal(meta.embedUrl, 'https://www.tiktok.com/player/v1/7234567890123456789?music_info=1&description=1');
  const r = await api(A)('POST', '/api/tiktok/resolve', { url: 'https://www.tiktok.com/@u/video/7234567890123456789' });
  assert.equal(r.status, 200);
  assert.equal(r.body.can_extract_audio, false);
  assert.match(r.body.explanation, /собственн|своё|права/i);
});

test('quota: uploads blocked over the per-user limit', async () => {
  const { q } = await import('../src/db/index.js');
  await q(`UPDATE users SET storage_bytes = 11 * 1024 * 1024 WHERE tg_id = 111`);
  const r = await upload(A, files.wav, 'audio/wav');
  assert.equal(r.status, 403);
  assert.match(r.body.message, /лимит/);
});

test('catalog: Jamendo track imported with license, mood from tags, dedup, visible to everyone', async () => {
  const { importJamendoTrack, moodFromTags, licenseName } = await import('../src/lib/catalog.js');
  assert.equal(moodFromTags(['electronic', 'dance']), 'party');
  assert.equal(moodFromTags(['ambient', 'relaxing']), 'sleep');
  assert.equal(licenseName('http://creativecommons.org/licenses/by-nc-sa/3.0/'), 'CC BY-NC-SA 3.0');
  const mp3 = fs.readFileSync(files.mp3); const png = fs.readFileSync(files.cover);
  const fakeFetch = (async (url: string) => new Response(String(url).includes('.png') ? png : mp3, { status: 200 })) as unknown as typeof fetch;
  const jt = { id: '999001', name: 'Free Song', artist_name: 'Indie Artist', duration: 6, image: 'https://usercontent.jamendo.com/x.png',
    audio: 'https://prod-1.storage.jamendo.com/?trackid=999001', audiodownload: 'https://prod-1.storage.jamendo.com/download/999001',
    audiodownload_allowed: true, license_ccurl: 'http://creativecommons.org/licenses/by/3.0/', musicinfo: { tags: { genres: ['electronic'], vartags: ['dance'] } } };
  const r1 = await importJamendoTrack(jt as any, fakeFetch);
  assert.equal(r1.skipped, false);
  const r2 = await importJamendoTrack(jt as any, fakeFetch);
  assert.equal(r2.skipped, true, 'no duplicates');
  const { q } = await import('../src/db/index.js');
  for (let i = 0; i < 120; i++) { const [row] = await q('SELECT status FROM tracks WHERE id=$1', [r1.id]); if (row.status !== 'processing') break; await new Promise((r) => setTimeout(r, 250)); }
  const t = (await api(B)('GET', `/api/tracks/${r1.id}`)).body;
  assert.equal(t.status, 'ready', t.error);
  assert.equal(t.title, 'Free Song', 'catalog metadata wins over file tags');
  assert.equal(t.is_catalog, true);
  assert.equal(t.mood, 'party');
  assert.equal(t.license.name, 'CC BY 3.0');
  assert.match(t.license.attribution, /Indie Artist/);
  assert.ok(t.can_save);
  const cat = await api(B)('GET', '/api/catalog?genre=electronic');
  assert.deepEqual(cat.body.items.map((x: any) => x.id), [r1.id]);
  const genres = await api(B)('GET', '/api/catalog/genres');
  assert.equal(genres.body[0].title, 'Электроника');
  const home = await api(B)('GET', '/api/home');
  assert.ok(home.body.catalog.some((x: any) => x.id === r1.id));
  await assert.rejects(importJamendoTrack({ ...jt, id: '2', audiodownload_allowed: false, audiodownload: '' } as any, fakeFetch));
});

test('backgrounds: admin uploads video + image, users list them, video is served as mp4', async () => {
  const lg = await api(null)('POST', '/api/admin/login', { username: 'admin', password: 'super-secret-admin' });
  const up = async (file: string, type: string, title: string) => {
    const m = multipart({ title }, [{ field: 'file', path: file, type }]);
    return app.inject({ method: 'POST', url: '/api/admin/backgrounds', payload: m.payload, headers: { ...m.headers, authorization: `Bearer ${lg.body.token}` } });
  };
  assert.equal((await up(files.mp4, 'video/mp4', 'Неон')).statusCode, 200);
  assert.equal((await up(files.cover, 'image/png', 'Бордо')).statusCode, 200);
  assert.equal((await up(files.fake, 'video/mp4', 'bad')).statusCode, 400);
  const list = await api(B)('GET', '/api/backgrounds');
  assert.equal(list.body.length, 2);
  const v = list.body.find((b: any) => b.kind === 'video');
  assert.match(v.id, /^custom:/);
  const res = await app.inject({ method: 'GET', url: v.url, headers: { range: 'bytes=0-99' } });
  assert.equal(res.statusCode, 206);
  assert.equal(res.headers['content-type'], 'video/mp4');
  assert.equal((await api(B)('PATCH', '/api/me', { prefs: { background: v.id, bg_dim: 0.4 } })).body.prefs.background, v.id);
  const id = v.id.slice(7);
  await api(lg.body.token)('DELETE', `/api/admin/backgrounds/${id}`);
  assert.equal((await api(B)('GET', '/api/backgrounds')).body.length, 1);
});

test('robustness: a job whose source file vanished fails cleanly and the worker keeps running', async () => {
  const { q } = await import('../src/db/index.js');
  const { enqueue } = await import('../src/jobs/queue.js');
  const [u] = await q(`SELECT id FROM users WHERE tg_id = 222`);
  await q(`INSERT INTO tracks(id, owner_id, title, source, status) VALUES ('ghost00001', $1, 'Ghost', 'upload', 'processing')`, [u.id]);
  await enqueue('process_audio', { trackId: 'ghost00001', incomingKey: 'incoming/does-not-exist' });
  let row: any;
  for (let i = 0; i < 60; i++) { [row] = await q(`SELECT status, error FROM tracks WHERE id='ghost00001'`); if (row.status !== 'processing') break; await new Promise((r) => setTimeout(r, 200)); }
  assert.equal(row.status, 'failed');
  assert.match(row.error, /не найден/);
  // worker still alive: a normal upload is processed afterwards
  const r = await upload(B, files.wav, 'audio/wav', { title: 'После сбоя' });
  assert.equal((await waitTrack(B, r.body.id)).status, 'ready');
});

test('soundcloud: link saved via official oEmbed, plays through embedded widget, dedup, shareable, playlist-able', async () => {
  const { extractSoundCloudUrl, fetchSoundCloudMeta } = await import('../src/lib/soundcloud.js');
  const { saveSoundCloudTrack } = await import('../src/routes/upload.js');
  assert.equal(extractSoundCloudUrl('слушай https://soundcloud.com/artist/night-song!'), 'https://soundcloud.com/artist/night-song');
  assert.equal(extractSoundCloudUrl('https://on.soundcloud.com/AbC123'), 'https://on.soundcloud.com/AbC123');
  assert.equal(extractSoundCloudUrl('https://youtube.com/x'), undefined);
  const png = fs.readFileSync(files.cover);
  const fakeFetch = (async (url: string) => String(url).includes('oembed')
    ? new Response(JSON.stringify({ title: 'Night Song by Some Artist', author_name: 'Some Artist', thumbnail_url: 'https://i1.sndcdn.com/artworks-abc-large.jpg',
        html: '<iframe width="100%" height="400" src="https://w.soundcloud.com/player/?visual=true&amp;url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F42&amp;show_artwork=true"></iframe>' }), { status: 200 })
    : new Response(png, { status: 200 })) as unknown as typeof fetch;
  const m = await fetchSoundCloudMeta('https://soundcloud.com/some-artist/night-song', fakeFetch);
  assert.equal(m.title, 'Night Song');
  assert.equal(m.artist, 'Some Artist');
  assert.match(m.widgetUrl, /^https:\/\/w\.soundcloud\.com\/player\/\?url=https%3A%2F%2Fapi\.soundcloud\.com%2Ftracks%2F42/);
  const { q } = await import('../src/db/index.js');
  const [bob] = await q(`SELECT id FROM users WHERE tg_id = 222`);
  const t1 = await saveSoundCloudTrack(bob.id, 'https://soundcloud.com/some-artist/night-song', fakeFetch);
  const t2 = await saveSoundCloudTrack(bob.id, 'https://soundcloud.com/some-artist/night-song', fakeFetch);
  assert.equal(t1!.id, t2!.id, 'no duplicates');
  const t = (await api(B)('GET', `/api/tracks/${t1!.id}`)).body;
  assert.equal(t.kind, 'embed');
  assert.equal(t.embed.provider, 'soundcloud');
  assert.ok(t.cover_url, 'artwork saved');
  assert.equal(t.stream_url, null, 'audio is never stored or served by us');
  assert.ok(t.in_library);
  // owner can share it and put it in playlists
  assert.equal((await api(B)('PATCH', `/api/tracks/${t.id}`, { visibility: 'unlisted' })).status, 200);
  const pl = await api(B)('POST', '/api/playlists', { title: 'SC микс', track_ids: [t.id] });
  assert.equal(pl.body.tracks[0].id, t.id);
  assert.equal((await api(A)('GET', `/api/tracks/${t.id}`)).body.embed.widget_url, t.embed.widget_url);
  assert.equal((await api(A)('POST', '/api/soundcloud/save', { url: 'https://example.com/x' })).status, 400);
});

test('shared links are public by default, show up once in the catalog, and can be made private in settings', async () => {
  const { saveSoundCloudTrack } = await import('../src/routes/upload.js');
  const { q } = await import('../src/db/index.js');
  const fakeFetch = (async (url: any) => String(url).includes('oembed')
    ? new Response(JSON.stringify({ title: 'Dawn Echo by Some Artist', author_name: 'Some Artist',
        html: '<iframe src="https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F77"></iframe>' }), { status: 200 })
    : new Response('', { status: 404 })) as typeof fetch;
  const [alice] = await q(`SELECT id FROM users WHERE tg_id = 111`);
  const [bob] = await q(`SELECT id FROM users WHERE tg_id = 222`);
  const ta = await saveSoundCloudTrack(alice.id, 'https://soundcloud.com/some-artist/dawn-echo', fakeFetch);
  const tb = await saveSoundCloudTrack(bob.id, 'https://soundcloud.com/some-artist/dawn-echo', fakeFetch);
  assert.equal(ta!.visibility, 'public');
  const cat = (await api(B)('GET', '/api/catalog?source=shared&sort=new')).body.items.filter((x: any) => x.title === 'Dawn Echo');
  assert.equal(cat.length, 1, 'same link from two people appears once');
  // Bob opts out: his links (old and new) become private
  assert.equal((await api(B)('PATCH', '/api/me', { privacy: { links_public: false } })).status, 200);
  assert.equal((await api(B)('GET', `/api/tracks/${tb!.id}`)).body.visibility, 'private');
  const later = await saveSoundCloudTrack(bob.id, 'https://soundcloud.com/some-artist/another', fakeFetch);
  assert.equal(later!.visibility, 'private');
  assert.ok([403, 404].includes((await api(A)('GET', `/api/tracks/${later!.id}`)).status), 'others cannot see it');
  await api(B)('PATCH', '/api/me', { privacy: { links_public: true } });
});

test('soundcloud search (official API): token cached, blocked tracks hidden, picked track stored once and shared', async () => {
  const sc = await import('../src/lib/soundcloud-api.js');
  const { saveSoundCloudFromApi } = await import('../src/routes/upload.js');
  const { q } = await import('../src/db/index.js');
  sc._resetTokenForTests();
  let tokenCalls = 0; const auths: string[] = [];
  const tracks: any = {
    '501': { id: 501, title: 'Ночной трек', duration: 180000, permalink_url: 'https://soundcloud.com/rapper/night', artwork_url: null, access: 'playable', user: { username: 'Rapper' } },
    '502': { id: 502, title: 'Только превью', duration: 200000, permalink_url: 'https://soundcloud.com/label/preview', artwork_url: null, access: 'preview', user: { username: 'Label' } },
    '503': { id: 503, title: 'Заблокирован', duration: 1, permalink_url: 'https://soundcloud.com/x/y', artwork_url: null, access: 'blocked', user: { username: 'X' } },
  };
  const fake = (async (url: any, init: any) => {
    const u = String(url);
    if (u.startsWith('https://secure.soundcloud.com/oauth/token')) {
      tokenCalls++; auths.push(init.headers.authorization);
      return new Response(JSON.stringify({ access_token: 'tok', refresh_token: 'ref', expires_in: 3600 }), { status: 200 });
    }
    assert.equal(init.headers.authorization, 'OAuth tok');
    const m = u.match(/api\.soundcloud\.com\/tracks\/(\d+)/);
    if (m) return new Response(JSON.stringify(tracks[m[1]]), { status: 200 });
    if (u.startsWith('https://api.soundcloud.com/tracks?')) return new Response(JSON.stringify({ collection: Object.values(tracks) }), { status: 200 });
    return new Response('', { status: 404 });
  }) as typeof fetch;
  const res = await sc.searchSoundCloud('rapper', 20, 0, fake);
  await sc.searchSoundCloud('rapper again', 20, 0, fake);
  assert.equal(tokenCalls, 1, 'token is cached');
  assert.equal(auths[0], 'Basic ' + Buffer.from('test-sc-id:test-sc-secret').toString('base64'));
  assert.deepEqual(res.map((r) => r.sc_id), ['501', '502']);
  assert.equal(res[1].preview_only, true);
  assert.match(res[0].widget_url, /url=https%3A%2F%2Fapi\.soundcloud\.com%2Ftracks%2F501/);

  const [alice] = await q(`SELECT id FROM users WHERE tg_id = 111`);
  const [bob] = await q(`SELECT id FROM users WHERE tg_id = 222`);
  const a = await saveSoundCloudFromApi(alice.id, '501', false, fake);
  const b = await saveSoundCloudFromApi(bob.id, '501', true, fake);
  assert.equal(a.id, b.id, 'one shared entry per SoundCloud track');
  assert.equal(a.visibility, 'public');
  assert.equal(b.duration_ms, 180000);
  assert.ok((await q('SELECT 1 FROM library_items WHERE user_id=$1 AND track_id=$2', [bob.id, b.id])).length);
  assert.equal((await q('SELECT 1 FROM library_items WHERE user_id=$1 AND track_id=$2', [alice.id, a.id])).length, 0, 'playing does not add to library');
  await assert.rejects(saveSoundCloudFromApi(alice.id, '503', false, fake));
  await assert.rejects(saveSoundCloudFromApi(alice.id, '../etc', false, fake));
  assert.equal((await api(A)('GET', '/api/soundcloud/search?q=')).status, 400);
});

test('mandatory channel subscription: API closed until subscribed, /api/me tells the app, re-check opens it', async () => {
  const { Api } = await import('grammy');
  const orig = (Api.prototype as any).getChatMember;
  let status = 'left';
  (Api.prototype as any).getChatMember = async (chat: string) => { assert.equal(chat, '@RubatoSy'); return { status }; };
  process.env.FORCE_SUBSCRIPTION = '1';
  try {
    const me = (await api(A)('GET', '/api/me')).body;
    assert.deepEqual(me.subscription, { required: true, subscribed: false, channel: '@RubatoSy', url: 'https://t.me/RubatoSy' });
    const blocked = await api(A)('GET', '/api/library');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error, 'subscribe_required');
    status = 'member';
    assert.equal((await api(A)('POST', '/api/subscription', {})).body.subscribed, true);
    assert.equal((await api(A)('GET', '/api/library')).status, 200);
  } finally {
    delete process.env.FORCE_SUBSCRIPTION;
    (Api.prototype as any).getChatMember = orig;
  }
});

test('tiktok: sound name → SoundCloud query (no video is ever stored)', async () => {
  const { tiktokSoundQuery } = await import('../src/lib/tiktok.js');
  const base = { url: 'https://www.tiktok.com/@a/video/1', author: 'a' };
  assert.equal(tiktokSoundQuery({ ...base, title: 'вайб 🔥 #edit #fyp ♬ Тюльпан - Rem Digga', musicTitle: 'Тюльпан - Rem Digga' }), 'Тюльпан - Rem Digga');
  assert.equal(tiktokSoundQuery({ ...base, title: 'x ♬ original sound - Bodya', musicTitle: 'original sound - Bodya' }), 'Bodya');
  assert.equal(tiktokSoundQuery({ ...base, title: 'Night drive 🌙 #phonk @user', musicTitle: undefined }), 'Night drive');
  assert.equal(tiktokSoundQuery({ ...base, title: '#fyp 🔥', musicTitle: undefined }), null);
  assert.equal((await api(A)('POST', '/api/tiktok/sound', { url: 'https://example.com/x' })).status, 400);
});

test('listening together: catalogue/link tracks are shareable; a private upload pauses the room once with a clear code', async () => {
  const { q } = await import('../src/db/index.js');
  const [alice] = await q(`SELECT id FROM users WHERE tg_id = 111`);
  const room = (await api(A)('POST', '/api/rooms')).body;
  await api(B)('POST', `/api/rooms/${room.id}/join`);
  const [sc] = await q(`SELECT id FROM tracks WHERE source='soundcloud_embed' AND status='ready' AND (visibility='public' OR owner_id=$1) LIMIT 1`, [alice.id]);
  assert.ok(sc, 'a SoundCloud-backed track exists from earlier tests');
  assert.equal((await api(A)('POST', `/api/rooms/${room.id}/state`, { track_id: sc.id, position_ms: 30000, is_playing: true })).status, 200);
  const guest = (await api(B)('GET', `/api/rooms/${room.id}`)).body;
  assert.equal(guest.track.id, sc.id, 'guest receives the catalogue track');
  assert.ok(guest.track.embed.widget_url);
  assert.ok(guest.position_ms >= 30000);
  // a private upload of the host
  const [priv] = await q(`SELECT id FROM tracks WHERE owner_id=$1 AND kind='audio' AND status='ready' AND visibility='private' LIMIT 1`, [alice.id]);
  if (priv) {
    const r = await api(A)('POST', `/api/rooms/${room.id}/state`, { track_id: priv.id, position_ms: 0, is_playing: true });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'room_track_private');
    const g2 = (await api(B)('GET', `/api/rooms/${room.id}`)).body;
    assert.equal(g2.track, null, 'guests are paused instead of playing the previous track out of sync');
    assert.equal(g2.is_playing, false);
  }
  await api(A)('POST', `/api/rooms/${room.id}/leave`);
});

test('desktop sign-in request: pending → approved in the bot → session issued exactly once', async () => {
  const { q } = await import('../src/db/index.js');
  const r = (await api(null)('POST', '/api/auth/request', {})).body;
  assert.match(r.code, /^[A-Za-z0-9_-]{22}$/);
  assert.match(r.check, /^\d{4}$/);
  assert.equal(r.bot_url, `https://t.me/rubato_test_bot?start=dl_${r.code}`);
  assert.deepEqual((await api(null)('GET', `/api/auth/request/${r.code}`)).body, { pending: true });
  const [bob] = await q(`SELECT id FROM users WHERE tg_id = 222`);
  await q('UPDATE login_requests SET user_id=$2 WHERE code=$1', [r.code, bob.id]);
  const ok = await api(null)('GET', `/api/auth/request/${r.code}`);
  assert.equal(ok.status, 200); assert.ok(ok.body.token);
  assert.equal((await api(null)('GET', `/api/auth/request/${r.code}`)).status, 404, 'cannot be used twice');
  assert.equal((await api(null)('GET', '/api/auth/request/bad')).status, 400);
});

test('«Моя волна»: personal batch, dislike removes the track for good, skip never overrides a like', async () => {
  const { q } = await import('../src/db/index.js');
  const w1 = await api(A)('GET', '/api/wave?limit=10');
  assert.equal(w1.status, 200);
  assert.ok(w1.body.items.length > 0, 'something to play');
  assert.ok(w1.body.items.every((t: any) => t.status === 'ready'));
  const titles = w1.body.items.map((t: any) => t.title.toLowerCase());
  assert.equal(new Set(titles).size, titles.length, 'no repeats inside a batch');
  const victim = w1.body.items[0];
  assert.equal((await api(A)('POST', '/api/wave/feedback', { track_id: victim.id, value: 'dislike' })).status, 200);
  for (let i = 0; i < 5; i++) {
    const w = await api(A)('GET', '/api/wave?limit=25');
    assert.ok(!w.body.items.some((t: any) => t.id === victim.id), 'disliked track never comes back');
  }
  const liked = w1.body.items[1] ?? w1.body.items[0];
  await api(A)('POST', '/api/wave/feedback', { track_id: liked.id, value: 'like' });
  await api(A)('POST', '/api/wave/feedback', { track_id: liked.id, value: 'skip' });
  const [fb] = await q(`SELECT value FROM track_feedback tf JOIN users u ON u.id=tf.user_id WHERE u.tg_id=111 AND tf.track_id=$1`, [liked.id]);
  assert.equal(fb.value, 2, 'a quick skip after a like keeps the like');
  const ex = w1.body.items.map((t: any) => t.id).join(',');
  const w2 = await api(A)('GET', `/api/wave?limit=10&exclude=${ex}`);
  assert.ok(!w2.body.items.some((t: any) => ex.split(',').includes(t.id)), 'exclude works (endless stream without repeats)');
});

test('«Угадай мелодию»: anonymous rounds, server-side scoring, leaderboard, challenge with the same tracks', async () => {
  const { q } = await import('../src/db/index.js');
  const [alice] = await q(`SELECT id FROM users WHERE tg_id = 111`);
  for (let i = 0; i < 14; i++) {
    await q(`INSERT INTO tracks(id, owner_id, title, artist, duration_ms, kind, source, embed, visibility, status, play_count)
      VALUES ($1,$2,$3,$4,200000,'embed','soundcloud_embed',$5,'public','ready',$6) ON CONFLICT DO NOTHING`,
      [`gm${i}xxxxxxx`.slice(0, 10), alice.id, `Game Song ${i}`, `Game Artist ${i}`,
        JSON.stringify({ provider: 'soundcloud', widget_url: `https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/tracks/${900 + i}` }), 1000 + i]);
  }
  const g = await api(B)('POST', '/api/game/start', { mode: 'hits' });
  assert.equal(g.status, 200, JSON.stringify(g.body));
  assert.equal(g.body.rounds.length, 10);
  const r0 = g.body.rounds[0];
  assert.equal(r0.options.length, 4);
  assert.equal(r0.track.title, 'Угадай мелодию', 'the playing track is anonymous');
  assert.match(r0.track.id, /^game-/);
  assert.equal(r0.track.cover_url, null);
  assert.ok(!('correct' in r0) && r0.options.every((o: any) => !('id' in o)), 'no hint which option is right');
  const artists = new Set(g.body.rounds.map((r: any) => r.track.embed.widget_url));
  assert.equal(artists.size, 10, 'ten different tracks');
  // answer: right one fast, then wrong, then ... — using the stored truth
  const [row] = await q(`SELECT rounds FROM game_sessions WHERE id=$1`, [g.body.id]);
  const a0 = await api(B)('POST', `/api/game/${g.body.id}/answer`, { round: 0, choice: row.rounds[0].correct, ms: 1500 });
  assert.equal(a0.body.correct, true);
  assert.ok(a0.body.points > 150 && a0.body.points <= 200, `fast answer bonus: ${a0.body.points}`);
  assert.equal(a0.body.track.id, row.rounds[0].track_id, 'the real track is revealed after answering');
  assert.equal((await api(B)('POST', `/api/game/${g.body.id}/answer`, { round: 0, choice: 0, ms: 1000 })).status, 400, 'no second try');
  const a1 = await api(B)('POST', `/api/game/${g.body.id}/answer`, { round: 1, choice: (row.rounds[1].correct + 1) % 4, ms: 3000 });
  assert.equal(a1.body.correct, false); assert.equal(a1.body.points, 0); assert.equal(a1.body.combo, 0);
  let last: any;
  for (let i = 2; i < 10; i++) last = (await api(B)('POST', `/api/game/${g.body.id}/answer`, { round: i, choice: row.rounds[i].correct, ms: 5000 })).body;
  assert.equal(last.done, true);
  assert.equal(last.summary.correct, 9);
  assert.equal(last.summary.best_combo, 8);
  assert.ok(last.summary.score > 9 * 100, 'combo multiplier applied');
  assert.equal(last.summary.rank_week, 1);
  assert.match(last.summary.share.telegram, /game_/);
  const lb = (await api(A)('GET', '/api/game/leaderboard')).body;
  assert.equal(lb.top[0].score, last.summary.score);
  assert.equal(lb.me, null, 'Alice has not played yet');
  // challenge: Alice gets the same tracks and snippets
  const prev = (await api(A)('GET', `/api/game/challenge/${g.body.id}`)).body;
  assert.equal(prev.score, last.summary.score); assert.equal(prev.own, false);
  const c = (await api(A)('POST', '/api/game/start', { challenge: g.body.id })).body;
  assert.equal(c.challenge.score, last.summary.score);
  const [crow] = await q(`SELECT rounds, mode FROM game_sessions WHERE id=$1`, [c.id]);
  assert.equal(crow.mode, 'challenge');
  assert.deepEqual(crow.rounds.map((r: any) => [r.track_id, r.start_ms]), row.rounds.map((r: any) => [r.track_id, r.start_ms]));
  // "my music" mode with an empty library → a clear error
  const m = await api(A)('POST', '/api/game/start', { mode: 'mine' });
  assert.ok(m.status === 200 || m.body.error === 'game_pool_small');
});

test('achievements + streak: computed from activity, new badges announced once, visible on a profile', async () => {
  const { q } = await import('../src/db/index.js');
  const [bob] = await q(`SELECT id FROM users WHERE tg_id = 222`);
  const [t] = await q(`SELECT id FROM tracks WHERE status='ready' LIMIT 1`);
  await q(`INSERT INTO plays(user_id, track_id, listened_ms, started_at) VALUES ($1,$2,60000,now()), ($1,$2,60000,now() - interval '1 day'), ($1,$2,60000,now() - interval '2 days')`, [bob.id, t.id]);
  const a = (await api(B)('GET', '/api/me/achievements')).body;
  assert.ok(a.streak.current >= 3, `streak ${a.streak.current}`);
  assert.equal(a.streak.today, true);
  assert.equal(a.streak.week.length, 7);
  const byCode = Object.fromEntries(a.items.map((i: any) => [i.code, i]));
  for (const code of ['first_play', 'streak_3', 'gamer']) { assert.equal(byCode[code].unlocked, true, code); assert.equal(byCode[code].new, true); }
  assert.equal(byCode.streak_7.unlocked, false); assert.equal(byCode.streak_7.goal, 7);
  await api(B)('POST', '/api/me/achievements/seen');
  const a2 = (await api(B)('GET', '/api/me/achievements')).body;
  assert.ok(a2.items.every((i: any) => !i.new), 'announced once');
  const pub = (await api(A)('GET', `/api/users/${bob.id}/achievements`)).body;
  assert.ok(pub.items.length >= 3 && pub.items.every((i: any) => i.unlocked));
});

test('listening together extras: chat, emoji reactions, a guest suggests a track to the host', async () => {
  const { q } = await import('../src/db/index.js');
  const room = (await api(A)('POST', '/api/rooms')).body;
  assert.equal((await api(B)('POST', `/api/rooms/${room.id}/chat`, { text: 'hi' })).status, 403, 'only members');
  await api(B)('POST', `/api/rooms/${room.id}/join`);
  const msg = await api(B)('POST', `/api/rooms/${room.id}/chat`, { text: '  привет   всем ' });
  assert.equal(msg.status, 200); assert.equal(msg.body.text, 'привет всем'); assert.equal(msg.body.name, 'Bob');
  assert.equal((await api(B)('POST', `/api/rooms/${room.id}/react`, { emoji: '🔥' })).status, 200);
  assert.equal((await api(B)('POST', `/api/rooms/${room.id}/react`, { emoji: '💩' })).status, 400);
  const [sc] = await q(`SELECT id FROM tracks WHERE source='soundcloud_embed' AND status='ready' AND visibility='public' LIMIT 1`);
  assert.equal((await api(B)('POST', `/api/rooms/${room.id}/suggest`, { track_id: sc.id })).status, 200);
  assert.equal((await api(B)('DELETE', `/api/rooms/${room.id}/suggest/1`)).status, 403, 'only the host dismisses');
  await api(A)('POST', `/api/rooms/${room.id}/leave`);
});

test('story picture: the image is normalised to 1080×1920 JPEG and served by an absolute signed link', async () => {
  const png = fs.readFileSync(files.cover).toString('base64');
  const r = await api(A)('POST', '/api/share/image', { data: `data:image/png;base64,${png}` });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.url, /^https:\/\/music\.example\.com\/api\/media\/c\/shares%2F/);
  const img = await app.inject({ method: 'GET', url: r.body.url.replace('https://music.example.com', '') });
  assert.equal(img.statusCode, 200); assert.equal(img.headers['content-type'], 'image/jpeg');
  const sharp = (await import('sharp')).default;
  const meta = await sharp(img.rawPayload).metadata();
  assert.equal(meta.width, 1080); assert.equal(meta.height, 1920);
  assert.equal((await api(A)('POST', '/api/share/image', { data: 'data:text/html;base64,PGgxPg==' })).status, 400);
});

test('«Слушать в Rubato» opens the Mini App directly once a Main Mini App is detected', async () => {
  const { shareLinks, setMainAppDetected } = await import('../src/config.js');
  assert.equal(shareLinks('track', 'abc').telegram, 'https://t.me/rubato_test_bot?start=track_abc', 'fallback: bot chat');
  setMainAppDetected(true);
  assert.equal(shareLinks('track', 'abc').telegram, 'https://t.me/rubato_test_bot?startapp=track_abc');
  assert.equal(shareLinks('game', 'g1').web, 'https://music.example.com/game?challenge=g1');
  setMainAppDetected(false);
});

test('import formats: Exportify CSV, Spotify account data, plain text, links', async () => {
  const { parseListFile, parseCsv } = await import('../src/lib/import-formats.js');
  const { parseSpotify } = await import('../src/lib/spotify.js');
  assert.deepEqual(parseSpotify('глянь https://open.spotify.com/intl-de/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc'), { kind: 'playlist', id: '37i9dQZF1DXcBWIGoYBM5M' });
  assert.deepEqual(parseSpotify('spotify:album:4aawyAB9vmqN3uQ7FjRGTy'), { kind: 'album', id: '4aawyAB9vmqN3uQ7FjRGTy' });
  assert.equal(parseSpotify('https://soundcloud.com/x/y'), null);
  assert.deepEqual(parseCsv('a,"b, c","d ""q"""\n1,2,3'), [['a', 'b, c', 'd "q"'], ['1', '2', '3']]);
  const exportify = '﻿"Track URI","Track Name","Artist URI(s)","Artist Name(s)","Album URI","Album Name","Album Artist URI(s)","Album Artist Name(s)","Album Release Date","Album Image URL","Disc Number","Track Number","Track Duration (ms)"\n' +
    '"spotify:track:4u7EnebtmKWzUH433cf5Qv","Bohemian Rhapsody - Remastered 2011","spotify:artist:1dfeR4HaWDbWqFHLkxsg1d","Queen","x","A Night At The Opera","","","","","1","11","354320"\n' +
    '"spotify:track:0VjIjW4GlUZAMYd2vXMi3b","Blinding Lights","a","The Weeknd","b","After Hours","","","","","1","9","200040"\n' +
    '"spotify:track:7qiZfU4dY1lWllzX7mPBI3","Kosandra","a","Miyagi, Andy Panda","b","Kosandra","","","","","1","1","215000"\n';
  const [e] = parseListFile(exportify, 'My_Mix.csv');
  assert.equal(e.name, 'My Mix'); assert.equal(e.items.length, 3);
  assert.deepEqual(e.items[2], { title: 'Kosandra', artists: ['Miyagi', 'Andy Panda'], album: 'Kosandra', duration_ms: 215000, spotify_id: '7qiZfU4dY1lWllzX7mPBI3' });
  const account = JSON.stringify({ playlists: [
    { name: 'Gym', items: [{ track: { trackName: 'Till I Collapse', artistName: 'Eminem', albumName: 'The Eminem Show', trackUri: 'spotify:track:4xkOaSrkexMciUUogZKVTS' } }, { track: null, episode: { episodeName: 'pod' } }] },
    { name: 'Chill', items: [{ track: { trackName: 'Положение', artistName: 'Скриптонит', albumName: 'Дом с нормальными явлениями', trackUri: 'spotify:track:abcdefghij1234567890ab' } }] }] });
  const acc = parseListFile(account, 'Playlist1.json');
  assert.deepEqual(acc.map((l) => [l.name, l.total]), [['Gym', 1], ['Chill', 1]]);
  const lib = parseListFile(JSON.stringify({ tracks: [{ artist: 'Баста', album: 'Баста 4', track: 'Сансара', uri: 'spotify:track:abcdefghij1234567890ac' }] }), 'YourLibrary.json');
  assert.equal(lib[0].name, 'Любимые треки Spotify'); assert.deepEqual(lib[0].items[0].artists, ['Баста']);
  const txt = parseListFile('1. The Weeknd – Save Your Tears (3:35)\nhttps://open.spotify.com/track/0VjIjW4GlUZAMYd2vXMi3b?si=1\nМакс Корж - Мотылёк');
  assert.deepEqual(txt[0].items.map((i) => [i.artists.join('+'), i.title, i.spotify_id ?? null]), [['The Weeknd', 'Save Your Tears', null], ['', '', '0VjIjW4GlUZAMYd2vXMi3b'], ['Макс Корж', 'Мотылёк', null]]);
});

test('matching: the original beats slowed/remix copies and other songs; Cyrillic ↔ Latin', async () => {
  const { scoreCandidate } = await import('../src/lib/music-import.js');
  const sp = { title: 'Положение', artists: ['Скриптонит'], duration_ms: 200000 };
  const orig = scoreCandidate(sp, { title: 'Положение', uploader: 'Скриптонит', duration_ms: 201000 });
  const reup = scoreCandidate(sp, { title: 'Скриптонит - Положение', uploader: 'rapfan99', duration_ms: 199000 });
  const slowed = scoreCandidate(sp, { title: 'Скриптонит - Положение (slowed + reverb)', uploader: 'x', duration_ms: 260000 });
  const other = scoreCandidate(sp, { title: 'Совсем другая песня', uploader: 'Скриптонит', duration_ms: 180000 });
  assert.equal(orig.match, 'original'); assert.equal(reup.match, 'reupload'); assert.equal(slowed.match, 'version');
  assert.ok(orig.score > reup.score && reup.score > slowed.score && slowed.score > other.score, JSON.stringify([orig, reup, slowed, other]));
  assert.ok(orig.score >= 0.9 && reup.score >= 0.62 && other.score < 0.3);
  assert.ok(scoreCandidate({ title: 'Тюльпан', artists: ['Rem Digga'] }, { title: 'Тюльпан', uploader: 'Рем Дигга' }).match === 'original', 'Rem Digga ↔ Рем Дигга');
  assert.ok(scoreCandidate({ title: 'Bohemian Rhapsody - Remastered 2011', artists: ['Queen'], duration_ms: 354000 }, { title: 'Bohemian Rhapsody', uploader: 'Queen Official', duration_ms: 355000 }).score > 0.9, 'remaster suffix ignored');
});

test('music import: 120-song list → original order, versions only as a fallback, library, no duplicates on re-import, retry, manual pick, resume', async () => {
  const { q } = await import('../src/db/index.js');
  const mi = await import('../src/lib/music-import.js');
  const [bob] = await q(`SELECT id FROM users WHERE tg_id = 222`);
  const N = 120;
  const w = (i: number) => `zq${i}`;
  const artist = (i: number) => `Band ${w(i)}`;
  const sc = (id: number, title: string, user: string, dur = 200000, access = 'playable') => ({ id, title, duration: dur, permalink_url: `https://soundcloud.com/u/${id}`, artwork_url: null, access, user: { username: user } });
  let searches = 0;
  const fake = (async (url: any) => {
    const u = String(url);
    if (u.startsWith('https://secure.soundcloud.com/oauth/token')) return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 });
    if (u.startsWith('https://api.soundcloud.com/tracks?')) {
      searches++;
      const qy = new URL(u).searchParams.get('q') ?? '';
      const i = Number(qy.match(/zq(\d+)/)?.[1] ?? -1);
      if (i < 0 || i % 10 === 0) return new Response(JSON.stringify({ collection: [] }), { status: 200 });     // not on SoundCloud
      const list = [sc(40000 + i, `Song ${w(i + 1)}`, artist(i)), sc(20000 + i, `${artist(i)} - Song ${w(i)} (slowed + reverb)`, 'slowfan', 260000)];
      if (i % 10 === 2) list.push(sc(30000 + i, `${artist(i)} - Song ${w(i)}`, 'music_fan_ru'));                       // only a re-upload
      else if (i % 10 !== 1) list.push(sc(10000 + i, `Song ${w(i)}`, artist(i)));                                      // the original (1 → only slowed)
      return new Response(JSON.stringify({ collection: list }), { status: 200 });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;
  const items = Array.from({ length: N }, (_, i) => ({ title: `Song ${w(i)}`, artists: [artist(i)], duration_ms: 200000 }));
  items.push({ title: 'Game Song 3', artists: ['Game Artist 3'], duration_ms: 200000 });             // already in Rubato's catalogue
  const wait = async (id: string) => { for (let k = 0; k < 600; k++) { const r = await mi.getImportRow(id); if (r!.status === 'done' || r!.status === 'error') return r!; await new Promise((x) => setTimeout(x, 50)); } throw new Error('timeout'); };

  const started = await mi.startImport(bob.id, { list: { name: 'Big list', items, total: items.length } }, { fetchImpl: fake });
  const r = await wait(started.id);
  assert.equal(r.status, 'done', r.error ?? '');
  const by = (i: number) => r.items[i];
  assert.equal(by(0).state, 'missing'); assert.equal(by(10).state, 'missing');
  const tid = async (i: number) => (await q(`SELECT external_id, title, artist FROM tracks WHERE id=$1`, [by(i).track_id]))[0];
  assert.equal((await tid(3)).external_id, String(10003)); assert.equal(by(3).match, 'original');
  assert.equal((await tid(2)).external_id, String(30002)); assert.equal(by(2).match, 'reupload');
  assert.equal((await tid(1)).external_id, String(20001)); assert.equal(by(1).match, 'version', 'slowed only when nothing else exists');
  assert.equal(by(N).via, 'rubato', 'found in the catalogue first');
  const reup = await tid(2); assert.equal(reup.title, `Song ${w(2)}`); assert.equal(reup.artist, artist(2), 'proper names from the list');
  const v = await mi.importView(r, bob.id);
  assert.equal(v.found, N + 1 - 12); assert.equal(v.missing, 12); assert.equal(v.in_library, v.found);
  const pl = await q(`SELECT track_id FROM playlist_tracks WHERE playlist_id=$1 ORDER BY position`, [r.playlist_id]);
  assert.deepEqual(pl.map((x: any) => x.track_id), r.items.filter((i) => i.state === 'found').map((i) => i.track_id), 'original order kept');
  // re-import of the same list: same import + playlist, no duplicates, nothing searched again for found songs
  const before = searches;
  const again = await mi.startImport(bob.id, { list: { name: 'Big list', items, total: items.length } }, { fetchImpl: fake });
  assert.equal(again.id, r.id);
  const r2 = await wait(r.id);
  assert.equal(r2.playlist_id, r.playlist_id);
  assert.ok(searches - before <= 12 * 3, `only missing songs searched again (${searches - before})`);
  assert.equal((await q(`SELECT count(*)::int n FROM playlist_tracks WHERE playlist_id=$1`, [r.playlist_id]))[0].n, pl.length);
  assert.equal((await q(`SELECT count(*)::int n FROM playlists WHERE owner_id=$1 AND title='Big list'`, [bob.id]))[0].n, 1);
  // manual pick for a missing song → lands in its original position
  const cands = await mi.candidatesFor(r2.items[11], bob.id, fake);
  assert.ok(cands.length > 0);
  const picked = await mi.pickFor(r2, 10, { sc_id: '40010' }, (async (u: any) => (String(u).includes('/tracks/40010') ? new Response(JSON.stringify(sc(40010, 'Song zq11', artist(10))), { status: 200 }) : fake(u))) as typeof fetch);
  const pl2 = await q(`SELECT track_id FROM playlist_tracks WHERE playlist_id=$1 ORDER BY position`, [r.playlist_id]);
  assert.equal(pl2.length, pl.length + 1);
  assert.equal(pl2.findIndex((x: any) => x.track_id === picked.items[10].track_id), 9, 'inserted where it was in the list');
  // an import interrupted by a restart carries on
  await q(`UPDATE music_imports SET status='matching', items=jsonb_set(items, '{5,state}', '"pending"') WHERE id=$1`, [r.id]);
  await mi.runImport(r.id, { fetchImpl: fake });
  const r3 = (await mi.getImportRow(r.id))!;
  assert.equal(r3.status, 'done'); assert.equal(r3.items[5].state, 'found');
  // HTTP: history, details with playable tracks, bad link
  const hist = (await api(B)('GET', '/api/imports')).body;
  assert.equal(hist.imports[0].id, r.id);
  const det = (await api(B)('GET', `/api/imports/${r.id}`)).body;
  assert.equal(det.items.length, N + 1); assert.ok(det.items[3].track.id);
  assert.equal((await api(A)('GET', `/api/imports/${r.id}`)).status, 404, 'someone else’s import is hidden');
  const bad = await api(A)('POST', '/api/imports', { url: 'https://example.com/whatever' });
  assert.equal(bad.status, 400); assert.equal(bad.body.error, 'spotify_bad_link');
  const choose = await api(A)('POST', '/api/imports', { text: JSON.stringify({ playlists: [{ name: 'A', items: [{ track: { trackName: 'x', artistName: 'y' } }] }, { name: 'B', items: [{ track: { trackName: 'z', artistName: 'w' } }] }] }), filename: 'Playlist1.json' });
  assert.deepEqual(choose.body.choose.map((c: any) => c.name), ['A', 'B']);
});

test('lyrics from LRCLIB: "Artist - Title" uploads split, namesakes rejected, slowed timings stretched, another cut → text without timings', async () => {
  const { fetchLyrics, nameGuesses } = await import('../src/lib/lyrics.js');
  assert.deepEqual(nameGuesses('Скриптонит - Положение [Official Video]', 'rapfan')[0], { artist: 'Скриптонит', title: 'Положение' });
  assert.equal(nameGuesses('Из Окон - Zvonkiy & Rem Digga Tiktok version', 'x')[2].title, 'Из Окон');
  const db: any[] = [
    { id: 1, trackName: 'Положение', artistName: 'Скриптонит', duration: 221, instrumental: false, plainLyrics: 'Здесь я рос', syncedLyrics: '[00:10.00] Здесь я рос\n[00:20.00] и делал' },
    { id: 2, trackName: 'Положение', artistName: 'Другой Певец', duration: 180, instrumental: false, plainLyrics: 'чужая песня', syncedLyrics: null },
    { id: 3, trackName: 'Lo-fi Beat', artistName: 'Chill', duration: 120, instrumental: true, plainLyrics: null, syncedLyrics: null },
  ];
  const calls: string[] = [];
  const fake = (async (url: any, init: any) => {
    const u = new URL(String(url)); calls.push(u.pathname + u.search);
    assert.match(init.headers['user-agent'], /Rubato/);
    const tn = u.searchParams.get('track_name') ?? u.searchParams.get('q') ?? '';
    if (u.pathname === '/api/get') { const h = db.find((d) => d.trackName === tn && d.artistName === u.searchParams.get('artist_name') && Math.abs(d.duration - Number(u.searchParams.get('duration'))) <= 2); return h ? Response.json(h) : new Response('{}', { status: 404 }); }
    return Response.json(db.filter((d) => tn.includes(d.trackName)));
  }) as typeof fetch;
  const a = await fetchLyrics({ title: 'Скриптонит - Положение (prod. X)', artist: 'someone', duration_ms: 221_500 }, fake);
  assert.equal(a.status, 'found'); assert.equal(a.synced?.[0].t, 10_000); assert.equal(a.plain, 'Здесь я рос');
  const slowed = await fetchLyrics({ title: 'Скриптонит - Положение (slowed + reverb)', artist: 'x', duration_ms: 265_200 }, fake);
  assert.ok(slowed.synced && Math.abs(slowed.synced[0].t - 12_000) < 50, 'timings stretched ×1.2');
  const cut = await fetchLyrics({ title: 'Положение', artist: 'Скриптонит', duration_ms: 150_000 }, fake);
  assert.equal(cut.status, 'found'); assert.equal(cut.synced, null, 'another length → no wrong highlighting');
  const nobody = await fetchLyrics({ title: 'Положение', artist: 'Неизвестный', duration_ms: 100_000 }, fake);
  assert.equal(nobody.status, 'none', 'a namesake by another artist is not taken');
  assert.equal((await fetchLyrics({ title: 'Lo-fi Beat', artist: 'Chill', duration_ms: 120_000 }, fake)).status, 'instrumental');
});

test('vibes: «Депрессия», «КС2»… — curated picks and tagged tracks, old mood links still work, the list hides search queries', async () => {
  const { q } = await import('../src/db/index.js');
  const list = (await api(A)('GET', '/api/moods')).body;
  assert.ok(list.length >= 12);
  const ids = list.map((m: any) => m.id);
  for (const id of ['depression', 'cs2', 'gym', 'drift']) assert.ok(ids.includes(id), id);
  assert.ok(list.every((m: any) => m.emoji && m.title && !('queries' in m) && Array.isArray(m.covers)));
  const [t] = await q(`SELECT id FROM tracks WHERE source='soundcloud_embed' AND status='ready' AND visibility='public' LIMIT 1`);
  await q(`UPDATE tracks SET embed = embed || '{"curated":["cs2"]}'::jsonb WHERE id=$1`, [t.id]);
  const cs = (await api(A)('GET', '/api/moods/cs2')).body;
  assert.equal(cs.mood.title, 'КС2'); assert.ok(cs.tracks.some((x: any) => x.id === t.id), 'curated pick is on the shelf');
  const old = await api(A)('GET', '/api/moods/sad');
  assert.equal(old.status, 200); assert.equal(old.body.mood.id, 'depression', 'old «Меланхолия» link → «Депрессия»');
  assert.equal((await api(A)('GET', '/api/moods/nope')).status, 404);
  const w = (await api(A)('GET', '/api/wave?mood=cs2&limit=5')).body;
  assert.ok(Array.isArray(w.items));
});

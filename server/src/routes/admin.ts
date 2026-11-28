import type { FastifyInstance, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { q, one } from '../db/index.js';
import { requireAdmin } from '../lib/auth.js';
import { signAdmin } from '../lib/tokens.js';
import { notFound, unauthorized, badRequest } from '../lib/errors.js';
import { storage } from '../lib/storage/index.js';
import { coverUrl, displayName, avatarUrl, mediaUrl } from '../lib/serialize.js';
import { invalidateSettings } from '../lib/settings.js';
import { removeTrack } from './tracks.js';
import type { TrackRow } from '../lib/access.js';
import { botApi } from '../lib/notify.js';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { jamendoSearch, JAMENDO_GENRES, type JamendoTrack } from '../lib/catalog.js';
import { enqueue } from '../jobs/queue.js';
import { curateSoundCloud } from '../lib/sc-curate.js';
import { soundCloudSearchEnabled } from '../lib/soundcloud-api.js';
import { transcodeBackground } from '../lib/ffmpeg.js';
import { newId } from '../lib/ids.js';

const audit = (req: FastifyRequest, action: string, target?: string, details?: unknown) =>
  q('INSERT INTO admin_audit(admin, action, target, details) VALUES ($1,$2,$3,$4)', [req.admin, action, target ?? null, details ?? null]);

const page = z.object({ q: z.string().max(100).optional(), page: z.coerce.number().int().min(1).default(1), status: z.string().max(20).optional() });

export default async function adminRoutes(app: FastifyInstance) {
  // Separate admin authentication (username + bcrypt password, own JWT secret, strict rate limit)
  app.post('/api/admin/login', { config: { rateLimit: { max: 5, timeWindow: '5 minutes' } } }, async (req) => {
    const { username, password } = z.object({ username: z.string().max(64), password: z.string().max(200) }).parse(req.body);
    if (!config.ADMIN_PASSWORD_HASH && !config.ADMIN_PASSWORD) throw unauthorized('Админ-панель не настроена: задайте ADMIN_PASSWORD или ADMIN_PASSWORD_HASH');
    const userOk = crypto.timingSafeEqual(Buffer.from(username.padEnd(64)), Buffer.from(config.ADMIN_USERNAME.padEnd(64)));
    const sha = (v: string) => crypto.createHash('sha256').update(v).digest();
    const passOk = config.ADMIN_PASSWORD_HASH ? await bcrypt.compare(password, config.ADMIN_PASSWORD_HASH)
      : crypto.timingSafeEqual(sha(password), sha(config.ADMIN_PASSWORD));
    if (!userOk || !passOk) throw unauthorized('Неверный логин или пароль');
    await q('INSERT INTO admin_audit(admin, action) VALUES ($1, $2)', [username, 'login']);
    return { token: await signAdmin(username) };
  });

  app.register(async (r) => {
    r.addHook('preHandler', requireAdmin);

    r.get('/api/admin/overview', async () => {
      const c = await one(`SELECT
        (SELECT count(*)::int FROM users) users, (SELECT count(*)::int FROM users WHERE last_seen_at > now() - interval '1 day') active_day,
        (SELECT count(*)::int FROM users WHERE is_banned) banned,
        (SELECT count(*)::int FROM tracks WHERE status <> 'removed') tracks, (SELECT count(*)::int FROM tracks WHERE status='processing') processing,
        (SELECT count(*)::int FROM tracks WHERE status='failed') failed, (SELECT count(*)::int FROM tracks WHERE visibility='public' AND status='ready') public_tracks,
        (SELECT count(*)::int FROM playlists) playlists, (SELECT count(*)::int FROM plays WHERE started_at > now() - interval '1 day') plays_day,
        (SELECT coalesce(sum(size_bytes),0)::bigint FROM tracks WHERE status <> 'removed') audio_bytes,
        (SELECT count(*)::int FROM reports WHERE status='open') open_reports,
        (SELECT count(*)::int FROM jobs WHERE status='failed' AND updated_at > now() - interval '7 days') failed_jobs,
        (SELECT count(*)::int FROM jobs WHERE status='queued') queued_jobs`);
      const disk = await storage.usage().catch(() => null);
      const daily = await q(`SELECT to_char(d,'MM-DD') AS day, (SELECT count(*)::int FROM plays WHERE date_trunc('day', started_at)=d) plays,
        (SELECT count(*)::int FROM tracks WHERE date_trunc('day', created_at)=d) uploads, (SELECT count(*)::int FROM users WHERE date_trunc('day', created_at)=d) signups
        FROM generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d ORDER BY d`);
      const topUsers = await q(`SELECT id, first_name, last_name, username, storage_bytes FROM users ORDER BY storage_bytes DESC LIMIT 5`);
      return { counts: { ...c, audio_bytes: Number(c?.audio_bytes ?? 0) }, storage: disk, daily,
        top_storage: topUsers.map((u) => ({ id: u.id, name: displayName(u), bytes: Number(u.storage_bytes) })) };
    });

    r.get('/api/admin/users', async (req) => {
      const p = page.parse(req.query);
      const like = `%${(p.q ?? '').toLowerCase()}%`;
      const rows = await q(`SELECT u.*, (SELECT count(*)::int FROM tracks t WHERE t.owner_id=u.id AND t.status<>'removed') tracks,
        (SELECT count(*)::int FROM playlists p WHERE p.owner_id=u.id) playlists FROM users u
        WHERE ($1 = '%%' OR lower(u.first_name || ' ' || coalesce(u.last_name,'') || ' ' || coalesce(u.username,'') || ' ' || u.tg_id::text) LIKE $1)
        ${p.status === 'banned' ? 'AND u.is_banned' : ''} ORDER BY u.created_at DESC LIMIT 50 OFFSET $2`, [like, (p.page - 1) * 50]);
      return { items: rows.map((u) => ({ id: u.id, tg_id: u.tg_id, name: displayName(u), username: u.username, avatar_url: avatarUrl(u),
        is_banned: u.is_banned, ban_reason: u.ban_reason, tracks: u.tracks, playlists: u.playlists, storage_bytes: Number(u.storage_bytes),
        created_at: u.created_at, last_seen_at: u.last_seen_at })) };
    });

    r.post('/api/admin/users/:id/ban', async (req) => {
      const id = Number((req.params as any).id);
      const { reason, notify } = z.object({ reason: z.string().max(300).default(''), notify: z.boolean().default(true) }).parse(req.body ?? {});
      const u = await one('UPDATE users SET is_banned=true, ban_reason=$2 WHERE id=$1 RETURNING tg_id', [id, reason || null]);
      if (!u) throw notFound();
      await audit(req, 'ban_user', String(id), { reason });
      if (notify) await botApi()?.sendMessage(u.tg_id, `⛔ Ваш аккаунт заблокирован администратором${reason ? `: ${reason}` : ''}.`).catch(() => {});
      return { ok: true };
    });
    r.post('/api/admin/users/:id/unban', async (req) => {
      const id = Number((req.params as any).id);
      await q('UPDATE users SET is_banned=false, ban_reason=NULL WHERE id=$1', [id]);
      await audit(req, 'unban_user', String(id));
      return { ok: true };
    });

    r.get('/api/admin/tracks', async (req) => {
      const p = page.parse(req.query);
      const like = `%${(p.q ?? '').toLowerCase()}%`;
      const st = p.status && ['processing', 'ready', 'failed', 'removed'].includes(p.status) ? p.status : null;
      const rows = await q<TrackRow & { owner_first: string; owner_username: string }>(`SELECT t.*, u.first_name owner_first, u.username owner_username,
        (SELECT count(*)::int FROM reports r WHERE r.target_type='track' AND r.target_id=t.id AND r.status='open') AS open_reports
        FROM tracks t JOIN users u ON u.id=t.owner_id WHERE ($1='%%' OR lower(t.title || ' ' || t.artist || ' ' || t.id) LIKE $1)
        AND ($3::text IS NULL OR t.status=$3) ORDER BY t.created_at DESC LIMIT 50 OFFSET $2`, [like, (p.page - 1) * 50, st]);
      return { items: rows.map((t: any) => ({ id: t.id, title: t.title, artist: t.artist, owner: { id: t.owner_id, name: t.owner_first, username: t.owner_username },
        status: t.status, error: t.error, visibility: t.visibility, source: t.source, size_bytes: Number(t.size_bytes), duration_ms: t.duration_ms,
        format: t.format, created_at: t.created_at, play_count: t.play_count, rights_confirmed: t.rights_confirmed, open_reports: t.open_reports,
        cover_url: coverUrl(t.cover_key), stream_url: t.status === 'ready' && t.audio_key ? mediaUrl('a', t.id) : null })) };
    });
    r.delete('/api/admin/tracks/:id', async (req) => {
      const { id } = req.params as { id: string };
      const { reason } = z.object({ reason: z.string().max(300).default('Нарушение правил') }).parse(req.body ?? {});
      const t = await one<TrackRow & { tg_id: number }>('SELECT t.*, u.tg_id FROM tracks t JOIN users u ON u.id=t.owner_id WHERE t.id=$1', [id]);
      if (!t) throw notFound();
      await removeTrack(t);
      await q(`UPDATE tracks SET error=$2 WHERE id=$1`, [id, `Удалено администратором: ${reason}`]);
      await q(`UPDATE reports SET status='resolved', resolution='track removed', resolved_at=now() WHERE target_type='track' AND target_id=$1 AND status='open'`, [id]);
      await audit(req, 'remove_track', id, { reason, title: t.title });
      await botApi()?.sendMessage(t.tg_id, `🗑 Композиция «${t.title}» удалена администратором. Причина: ${reason}`).catch(() => {});
      return { ok: true };
    });
    r.patch('/api/admin/tracks/:id', async (req) => {
      const { id } = req.params as { id: string };
      const b = z.object({ visibility: z.enum(['private', 'unlisted', 'public']) }).parse(req.body);
      await q('UPDATE tracks SET visibility=$2 WHERE id=$1', [id, b.visibility]);
      await audit(req, 'set_visibility', id, b);
      return { ok: true };
    });

    r.get('/api/admin/reports', async (req) => {
      const p = page.parse(req.query);
      const rows = await q(`SELECT r.*, u.first_name reporter_name, t.title track_title, t.artist track_artist, t.status track_status
        FROM reports r LEFT JOIN users u ON u.id=r.reporter_id LEFT JOIN tracks t ON r.target_type='track' AND t.id=r.target_id
        WHERE ($1::text IS NULL OR r.status=$1) ORDER BY r.created_at DESC LIMIT 50 OFFSET $2`, [p.status ?? 'open', (p.page - 1) * 50]);
      return { items: rows };
    });
    r.post('/api/admin/reports/:id', async (req) => {
      const id = Number((req.params as any).id);
      const b = z.object({ status: z.enum(['resolved', 'rejected']), resolution: z.string().max(300).optional() }).parse(req.body);
      await q('UPDATE reports SET status=$2, resolution=$3, resolved_at=now() WHERE id=$1', [id, b.status, b.resolution ?? null]);
      await audit(req, 'report_' + b.status, String(id));
      return { ok: true };
    });

    r.get('/api/admin/jobs', async (req) => {
      const p = page.parse(req.query);
      return { items: await q(`SELECT j.*, t.title track_title FROM jobs j LEFT JOIN tracks t ON t.id=j.track_id
        WHERE ($1::text IS NULL OR j.status=$1) ORDER BY j.updated_at DESC LIMIT 50 OFFSET $2`, [p.status ?? null, (p.page - 1) * 50]) };
    });
    r.post('/api/admin/jobs/:id/retry', async (req) => {
      const id = Number((req.params as any).id);
      const j = await one(`UPDATE jobs SET status='queued', attempts=0, run_at=now(), updated_at=now() WHERE id=$1 AND status='failed' RETURNING track_id, payload`, [id]);
      if (!j) throw badRequest('Задачу нельзя перезапустить');
      if (j.track_id) {
        const exists = await storage.stat(j.payload.incomingKey);
        if (!exists) { await q(`UPDATE jobs SET status='failed', last_error='Исходный файл уже удалён' WHERE id=$1`, [id]); throw badRequest('Исходный файл уже удалён — попросите пользователя загрузить его снова'); }
        await q(`UPDATE tracks SET status='processing', error=NULL WHERE id=$1`, [j.track_id]);
      }
      await audit(req, 'retry_job', String(id));
      return { ok: true };
    });

    r.get('/api/admin/errors', async (req) => {
      const p = page.parse(req.query);
      return { items: await q(`SELECT * FROM error_log WHERE ($1::text IS NULL OR scope LIKE $1 || '%') ORDER BY created_at DESC LIMIT 100 OFFSET $2`, [p.q || null, (p.page - 1) * 100]) };
    });

    r.get('/api/admin/settings', async () => Object.fromEntries((await q('SELECT key, value FROM settings')).map((s) => [s.key, s.value])));
    r.put('/api/admin/settings', async (req) => {
      const b = z.object({
        uploads_enabled: z.boolean(), public_uploads_enabled: z.boolean(),
        max_upload_mb: z.number().int().min(1).max(2000), user_quota_mb: z.number().int().min(10).max(1_000_000),
        maintenance_message: z.string().max(500),
      }).partial().parse(req.body);
      for (const [k, v] of Object.entries(b)) await q('INSERT INTO settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [k, JSON.stringify(v)]);
      invalidateSettings();
      await audit(req, 'settings', undefined, b);
      return Object.fromEntries((await q('SELECT key, value FROM settings')).map((s) => [s.key, s.value]));
    });

    // ---------- Ready-made catalog ----------
    r.get('/api/admin/catalog', async () => {
      const stats = await one(`SELECT count(*) FILTER (WHERE status='ready')::int ready, count(*) FILTER (WHERE status='processing')::int processing,
        count(*) FILTER (WHERE status='failed')::int failed, coalesce(sum(size_bytes),0)::bigint bytes FROM tracks WHERE source='catalog' AND status <> 'removed'`);
      const queued = await one(`SELECT count(*)::int n FROM jobs WHERE type='catalog_import' AND status IN ('queued','running')`);
      const genres = await q(`SELECT coalesce(lower(genre),'—') genre, count(*)::int n FROM tracks WHERE source='catalog' AND status='ready' GROUP BY 1 ORDER BY n DESC`);
      const recent = await q(`SELECT id, title, artist, status, error, genre, mood, license_name, cover_key, created_at FROM tracks WHERE source='catalog' AND status <> 'removed' ORDER BY created_at DESC LIMIT 40`);
      return { configured: !!config.JAMENDO_CLIENT_ID, genres_available: JAMENDO_GENRES, stats: { ...stats, bytes: Number(stats?.bytes ?? 0), queued: queued?.n ?? 0 }, genres,
        recent: recent.map((t) => ({ ...t, cover_url: coverUrl(t.cover_key) })) };
    });
    r.get('/api/admin/catalog/jamendo', async (req) => {
      const p = z.object({ search: z.string().max(100).optional(), tags: z.string().max(100).optional(), lang: z.string().regex(/^[a-z]{2}$/).optional().or(z.literal('').transform(() => undefined)), order: z.string().max(40).optional(), offset: z.coerce.number().min(0).default(0) }).parse(req.query);
      // with a language filter show several tracks per artist (there are fewer artists per language)
      const items = await jamendoSearch({ ...p, limit: 50, groupByArtist: !p.lang });
      const ids = items.map((t) => String(t.id));
      const have = new Set((await q(`SELECT external_id FROM tracks WHERE external_provider='jamendo' AND external_id = ANY($1) AND status <> 'removed'`, [ids])).map((r) => r.external_id));
      return { items: items.map((t) => ({ id: String(t.id), title: t.name, artist: t.artist_name, duration: t.duration, image: t.image, preview: t.audio,
        genres: t.musicinfo?.tags?.genres ?? [], license_url: t.license_ccurl ?? null, imported: have.has(String(t.id)), raw: t })) };
    });
    r.post('/api/admin/catalog/jamendo/import', async (req) => {
      const { tracks } = z.object({ tracks: z.array(z.any()).min(1).max(200) }).parse(req.body);
      let n = 0;
      for (const t of tracks as JamendoTrack[]) {
        if (!t?.id || !t.audiodownload_allowed || typeof t.audiodownload !== 'string' || !/^https:\/\/([a-z0-9-]+\.)*jamendo\.com\//.test(t.audiodownload)) continue;
        await enqueue('catalog_import', { track: t }); n++;
      }
      await audit(req, 'catalog_import', undefined, { count: n });
      return { queued: n };
    });
    // Refresh SoundCloud mood playlists / top now (normally runs every 12h)
    r.post('/api/admin/soundcloud/curate', async (req) => {
      if (!soundCloudSearchEnabled()) throw badRequest('Не заданы SOUNDCLOUD_CLIENT_ID / SOUNDCLOUD_CLIENT_SECRET');
      curateSoundCloud((m) => req.log.info(m)).catch((e) => req.log.error(e));
      await audit(req, 'soundcloud_curate');
      return { started: true };
    });
    // One click: N popular tracks for each selected genre
    r.post('/api/admin/catalog/jamendo/auto', async (req) => {
      const { genres, per_genre } = z.object({ genres: z.array(z.string().max(30)).min(1).max(20), per_genre: z.number().int().min(1).max(100).default(15) }).parse(req.body);
      let n = 0;
      for (const g of genres) {
        const items = await jamendoSearch({ tags: g, limit: per_genre, order: 'popularity_total' });
        for (const t of items) { await enqueue('catalog_import', { track: t }); n++; }
      }
      await audit(req, 'catalog_auto', undefined, { genres, per_genre, queued: n });
      return { queued: n };
    });

    // ---------- Animated backgrounds ----------
    r.get('/api/admin/backgrounds', async () => (await q('SELECT * FROM backgrounds ORDER BY sort, created_at')).map((b) => ({ ...b, size_bytes: Number(b.size_bytes), url: mediaUrl('c', b.file_key), poster: coverUrl(b.poster_key) })));
    r.post('/api/admin/backgrounds', async (req) => {
      let title = 'Фон'; let buf: Buffer | null = null;
      for await (const part of req.parts({ limits: { fileSize: 80 * 1024 * 1024 } })) {
        if (part.type === 'file') { buf = await part.toBuffer(); if (part.file.truncated) throw badRequest('Файл больше 80 МБ'); }
        else if (part.fieldname === 'title') title = String(part.value).slice(0, 60) || title;
      }
      if (!buf) throw badRequest('Файл не передан');
      const ft = await fileTypeFromBuffer(buf);
      if (!ft) throw badRequest('Неизвестный формат файла');
      const id = newId();
      if (ft.mime.startsWith('image/') && ft.mime !== 'image/gif') {
        const out = await sharp(buf, { limitInputPixels: 60_000_000 }).rotate().resize(2400, 2400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
        const poster = await sharp(out).resize(480, 480, { fit: 'cover' }).webp({ quality: 75 }).toBuffer();
        await storage.putBuffer(`backgrounds/${id}.webp`, out, 'image/webp');
        await storage.putBuffer(`backgrounds/${id}-poster.webp`, poster, 'image/webp');
        await q('INSERT INTO backgrounds(id, title, kind, file_key, poster_key, size_bytes) VALUES ($1,$2,$3,$4,$5,$6)', [id, title, 'image', `backgrounds/${id}.webp`, `backgrounds/${id}-poster.webp`, out.length]);
      } else if (ft.mime.startsWith('video/') || ft.mime === 'image/gif' || ft.mime === 'application/x-matroska') {
        const dir = path.join(config.TMP_DIR, `bg-${id}`); await fsp.mkdir(dir, { recursive: true });
        try {
          await fsp.writeFile(path.join(dir, 'in'), buf);
          await transcodeBackground(path.join(dir, 'in'), path.join(dir, 'out.mp4'), path.join(dir, 'poster.png'));
          const poster = await sharp(await fsp.readFile(path.join(dir, 'poster.png'))).resize(480, 480, { fit: 'cover' }).webp({ quality: 75 }).toBuffer();
          await storage.put(`backgrounds/${id}.mp4`, path.join(dir, 'out.mp4'), 'video/mp4');
          await storage.putBuffer(`backgrounds/${id}-poster.webp`, poster, 'image/webp');
          const size = (await fsp.stat(path.join(dir, 'out.mp4'))).size;
          await q('INSERT INTO backgrounds(id, title, kind, file_key, poster_key, size_bytes) VALUES ($1,$2,$3,$4,$5,$6)', [id, title, 'video', `backgrounds/${id}.mp4`, `backgrounds/${id}-poster.webp`, size]);
        } catch (e: any) { throw badRequest(`Не удалось обработать видео: ${e.message}`); }
        finally { await fsp.rm(dir, { recursive: true, force: true }); }
      } else throw badRequest('Поддерживаются видео (MP4, MOV, WEBM), GIF и изображения (JPG, PNG, WebP)');
      await audit(req, 'background_add', id, { title });
      return { ok: true, id };
    });
    r.patch('/api/admin/backgrounds/:id', async (req) => {
      const b = z.object({ title: z.string().min(1).max(60), enabled: z.boolean(), sort: z.number().int() }).partial().parse(req.body);
      const { id } = req.params as { id: string };
      for (const [k, v] of Object.entries(b)) await q(`UPDATE backgrounds SET ${k}=$2 WHERE id=$1`, [id, v]);
      return { ok: true };
    });
    r.delete('/api/admin/backgrounds/:id', async (req) => {
      const { id } = req.params as { id: string };
      const b = await one('DELETE FROM backgrounds WHERE id=$1 RETURNING *', [id]);
      if (b) { await storage.delete(b.file_key).catch(() => {}); if (b.poster_key) await storage.delete(b.poster_key).catch(() => {}); }
      await audit(req, 'background_delete', id);
      return { ok: true };
    });

    r.get('/api/admin/audit', async () => ({ items: await q('SELECT * FROM admin_audit ORDER BY created_at DESC LIMIT 200') }));
  });
}

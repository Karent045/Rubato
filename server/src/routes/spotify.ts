import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { HttpError, notFound } from '../lib/errors.js';
import { resolveSpotify, spotifyEnabled } from '../lib/spotify.js';
import { parseListFile } from '../lib/import-formats.js';
import { addAllToLibrary, candidatesFor, getImportRow, importView, pickFor, retryMissing, startImport, type ImportInput } from '../lib/music-import.js';

/** Turns what the user sent (a link, pasted text or a file's content) into an import input — or a list of playlists to choose from. */
export async function inputFrom(b: { url?: string; text?: string; filename?: string; pick?: number; name?: string }): Promise<{ input?: ImportInput; choose?: { index: number; name: string; total: number }[] }> {
  const raw = (b.text ?? b.url ?? '').trim();
  if (!raw) throw new HttpError(400, 'Пришлите ссылку или список треков', 'import_empty');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  const trackLinks = (raw.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\//g) ?? []).length;
  if (!b.filename && lines.length === 1 && trackLinks <= 1) {
    const link = await resolveSpotify(raw).catch(() => null);
    if (link) return { input: { link } };
    if (/^https?:\/\//i.test(raw)) throw new HttpError(400, 'Это не похоже на ссылку Spotify на трек, альбом или плейлист', 'spotify_bad_link');
  }
  const lists = parseListFile(raw, b.filename ?? '');
  if (!lists.length) throw new HttpError(400, 'Не нашёл в этом списке ни одного трека. Подойдут ссылки на треки Spotify, строки «Исполнитель — Название», CSV или JSON-файл.', 'import_unrecognised');
  if (lists.length > 1 && b.pick === undefined) return { choose: lists.map((l, i) => ({ index: i, name: l.name, total: l.total })) };
  const list = lists[Math.min(lists.length - 1, b.pick ?? 0)];
  if (b.name?.trim() && lists.length === 1) list.name = b.name.trim().slice(0, 120);   // e.g. the name of a Spotify playlist that couldn't be read by link
  return { input: { list } };
}

export default async function importRoutes(app: FastifyInstance) {
  const create = async (req: any) => {
    const b = z.object({ url: z.string().max(200_000).optional(), text: z.string().max(8_000_000).optional(), filename: z.string().max(200).optional(), pick: z.number().int().min(0).optional(), to_library: z.boolean().optional(), name: z.string().max(200).optional() }).parse(req.body);
    const r = await inputFrom(b);
    if (r.choose) return { choose: r.choose };
    try { return await importView(await startImport(uid(req), r.input!, { toLibrary: b.to_library }), uid(req)); }
    catch (e: any) { throw new HttpError(400, e.message ?? 'Не удалось начать импорт', e.code ?? 'import_failed'); }
  };
  const opts = { preHandler: requireUser, bodyLimit: 10 * 1024 * 1024, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } };
  app.post('/api/imports', opts, create);
  app.post('/api/spotify/import', opts, create);   // older app builds

  const own = async (req: any) => { const r = await getImportRow(req.params.id); if (!r || Number(r.user_id) !== uid(req)) throw notFound('Импорт не найден'); return r; };
  app.get('/api/imports', { preHandler: requireUser }, async (req) => {
    const rows = await q(`SELECT * FROM music_imports WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20`, [uid(req)]);
    return { spotify_api: spotifyEnabled(), imports: await Promise.all(rows.map((r: any) => importView(r, uid(req), false))) };
  });
  app.get('/api/imports/:id', { preHandler: requireUser }, async (req) => importView(await own(req), uid(req)));
  app.get('/api/spotify/import/:id', { preHandler: requireUser }, async (req) => importView(await own(req), uid(req)));
  app.post('/api/imports/:id/retry', { preHandler: requireUser }, async (req) => importView(await retryMissing(await own(req)), uid(req)));
  app.post('/api/imports/:id/library', { preHandler: requireUser }, async (req) => { const r = await own(req); const n = await addAllToLibrary(r); return { ...(await importView(r, uid(req), false)), added: n }; });
  app.get('/api/imports/:id/items/:idx/candidates', { preHandler: requireUser }, async (req) => {
    const r = await own(req); const it = r.items[Number((req.params as any).idx)];
    if (!it?.title) throw notFound('Нет такого трека');
    return { item: { title: it.title, artists: it.artists }, candidates: await candidatesFor(it, uid(req)) };
  });
  app.post('/api/imports/:id/items/:idx/pick', { preHandler: requireUser }, async (req) => {
    const b = z.object({ sc_id: z.string().regex(/^\d{1,20}$/).optional(), track_id: z.string().max(20).optional() }).parse(req.body);
    try { return importView(await pickFor(await own(req), Number((req.params as any).idx), b), uid(req)); }
    catch (e: any) { throw new HttpError(400, e.message, 'import_pick_failed'); }
  });
  app.delete('/api/imports/:id', { preHandler: requireUser }, async (req) => { await own(req); await q('DELETE FROM music_imports WHERE id=$1', [(req.params as any).id]); return { ok: true }; });
  app.get('/api/spotify/callback', async (_req, reply) => reply.redirect('/'));
}

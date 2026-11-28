import { HttpError } from '../lib/errors.js';
import { EventEmitter } from 'node:events';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q, one } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { verifySession } from '../lib/tokens.js';
import { getTrackFor } from '../lib/access.js';
import { badRequest, forbidden, notFound, unauthorized } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { serializeTrack, displayName, avatarUrl } from '../lib/serialize.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';
import { shareLinks } from '../config.js';

/**
 * Listening Together. State is authoritative in Postgres; live updates are pushed over SSE.
 * Only public/unlisted tracks can be played in a room, so every listener is allowed to stream them.
 * For multi-instance deployments replace the in-process emitter with Postgres LISTEN/NOTIFY or Redis pub/sub.
 */
const bus = new EventEmitter();
bus.setMaxListeners(1000);

/**
 * What every guest can actually play: catalogue/link tracks (the embedded player streams public content)
 * and uploaded audio the owner made public or available by link. A private upload stays private.
 */
function shareable(t: any) {
  if (!t || t.status !== 'ready') return false;
  if (t.kind === 'embed') return t.embed?.provider === 'soundcloud' && !!t.embed?.widget_url;
  return t.kind === 'audio' && t.visibility !== 'private';
}

async function roomState(id: string, viewer: number) {
  const r = await one('SELECT * FROM rooms WHERE id=$1 AND closed_at IS NULL', [id]);
  if (!r) throw notFound('Комната закрыта или не существует');
  const members = await q(`SELECT u.* FROM room_members m JOIN users u ON u.id = m.user_id WHERE m.room_id=$1 AND m.last_seen > now() - interval '2 minutes' ORDER BY m.joined_at`, [id]);
  const t = r.track_id ? await one(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.id=$2`, [viewer, r.track_id]) : null;
  const elapsed = r.is_playing ? Date.now() - new Date(r.state_at).getTime() : 0;
  return {
    id: r.id, host_id: r.host_id, is_host: r.host_id === viewer, is_playing: r.is_playing,
    position_ms: r.position_ms + elapsed, server_time: Date.now(),
    track: shareable(t) ? serializeTrack(t, viewer) : null,
    members: members.map((u) => ({ id: u.id, name: displayName(u), avatar_url: avatarUrl(u) })),
    share: shareLinks('room', r.id),
  };
}

export default async function roomRoutes(app: FastifyInstance) {
  app.post('/api/rooms', { preHandler: requireUser }, async (req) => {
    const me = uid(req);
    await q('UPDATE rooms SET closed_at=now() WHERE host_id=$1 AND closed_at IS NULL', [me]);
    const id = newId();
    await q('INSERT INTO rooms(id, host_id) VALUES ($1,$2)', [id, me]);
    await q('INSERT INTO room_members(room_id, user_id) VALUES ($1,$2)', [id, me]);
    return roomState(id, me);
  });

  app.get('/api/rooms/:id', { preHandler: requireUser }, async (req) => roomState((req.params as any).id, uid(req)));

  app.post('/api/rooms/:id/join', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    const r = await one('SELECT id FROM rooms WHERE id=$1 AND closed_at IS NULL', [id]);
    if (!r) throw notFound('Комната закрыта или не существует');
    await q(`INSERT INTO room_members(room_id, user_id) VALUES ($1,$2) ON CONFLICT (room_id, user_id) DO UPDATE SET last_seen=now()`, [id, uid(req)]);
    bus.emit(id, 'members');
    return roomState(id, uid(req));
  });

  app.post('/api/rooms/:id/heartbeat', { preHandler: requireUser }, async (req) => {
    await q('UPDATE room_members SET last_seen=now() WHERE room_id=$1 AND user_id=$2', [(req.params as any).id, uid(req)]);
    return { ok: true };
  });

  app.post('/api/rooms/:id/leave', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    await q('DELETE FROM room_members WHERE room_id=$1 AND user_id=$2', [id, uid(req)]);
    const r = await one('SELECT host_id FROM rooms WHERE id=$1', [id]);
    if (r?.host_id === uid(req)) await q('UPDATE rooms SET closed_at=now() WHERE id=$1', [id]);
    bus.emit(id, 'members');
    return { ok: true };
  });

  // Host updates playback; everyone else follows
  app.post('/api/rooms/:id/state', { preHandler: requireUser }, async (req) => {
    const { id } = req.params as { id: string };
    const b = z.object({ track_id: z.string().max(20).nullable(), position_ms: z.number().int().min(0), is_playing: z.boolean() }).parse(req.body);
    const r = await one('SELECT * FROM rooms WHERE id=$1 AND closed_at IS NULL', [id]);
    if (!r) throw notFound('Комната закрыта');
    if (r.host_id !== uid(req)) throw forbidden('Управлять воспроизведением может только хозяин комнаты');
    if (b.track_id) {
      const t = await getTrackFor(b.track_id, uid(req));
      if (!shareable(t)) {
        // guests must not keep playing the previous track out of sync: pause the room until a shareable track is on
        await q('UPDATE rooms SET track_id=NULL, position_ms=0, is_playing=false, state_at=now() WHERE id=$1', [id]);
        bus.emit(id, 'state');
        const own = t.kind === 'audio' && t.visibility === 'private' && t.owner_id === uid(req);
        throw new HttpError(400, own ? 'Это ваш приватный трек — гости его не услышат. Откройте доступ по ссылке, чтобы слушать вместе.' : 'Этот трек нельзя слушать вместе — включите другой.', own ? 'room_track_private' : 'room_track_unsupported');
      }
    }
    await q('UPDATE rooms SET track_id=$2, position_ms=$3, is_playing=$4, state_at=now() WHERE id=$1', [id, b.track_id, b.position_ms, b.is_playing]);
    bus.emit(id, 'state');
    return { ok: true };
  });

  // Server-Sent Events (EventSource can't send headers, so the session token comes as a query param)
  app.get('/api/rooms/:id/events', async (req, reply) => {
    const { id } = req.params as { id: string };
    const token = String((req.query as any).token ?? '');
    const me = token ? await verifySession(token) : null;
    if (!me) throw unauthorized();
    await roomState(id, me);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const send = async () => {
      try { res.write(`data: ${JSON.stringify(await roomState(id, me))}\n\n`); }
      catch { res.write(`event: closed\ndata: {}\n\n`); cleanup(); res.end(); }
    };
    const onEvt = () => { send(); };
    bus.on(id, onEvt);
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
    const cleanup = () => { bus.off(id, onEvt); clearInterval(ping); };
    req.raw.on('close', cleanup);
    send();
  });
}

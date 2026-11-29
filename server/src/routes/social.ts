import type { FastifyInstance } from 'fastify';
import { q, one } from '../db/index.js';
import { optionalUser } from '../lib/auth.js';
import { notFound, forbidden } from '../lib/errors.js';
import { serializePlaylist, serializeTrack, displayName, avatarUrl } from '../lib/serialize.js';
import { TRACK_COLS, TRACK_FROM } from '../lib/track-query.js';
import { PLAYLIST_COLS } from './me.js';
import { shareLinks } from '../config.js';
import type { UserRow } from '../lib/access.js';

export default async function socialRoutes(app: FastifyInstance) {
  // Public music profile (Share Profile)
  app.get('/api/users/:id', { preHandler: optionalUser }, async (req) => {
    const id = Number((req.params as any).id);
    const viewer = req.user?.id ?? -1;
    const u = await one<UserRow>('SELECT * FROM users WHERE id=$1', [id]);
    if (!u || u.is_banned) throw notFound('Пользователь не найден');
    const self = viewer === u.id;
    if (!self && !u.privacy.profile_public) throw forbidden('Пользователь скрыл свой профиль');
    const pub = self ? '' : `AND t.visibility = 'public' AND t.status='ready'`;
    const counts = await one(`SELECT
      (SELECT count(*)::int FROM tracks t WHERE t.owner_id=$1 AND t.status <> 'removed' ${pub}) AS tracks,
      (SELECT count(*)::int FROM playlists p WHERE p.owner_id=$1 ${self ? '' : `AND p.visibility='public'`}) AS playlists,
      (SELECT count(*)::int FROM library_items WHERE user_id=$1) AS library,
      (SELECT count(*)::int FROM favorites WHERE user_id=$1) AS favorites`, [u.id]);
    const tracks = await q(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.owner_id=$2 AND t.status <> 'removed' ${pub} ORDER BY t.created_at DESC LIMIT 30`, [viewer, u.id]);
    const playlists = await q(`SELECT ${PLAYLIST_COLS} FROM playlists p JOIN users u ON u.id = p.owner_id WHERE p.owner_id=$1 ${self ? '' : `AND p.visibility='public'`} ORDER BY p.updated_at DESC LIMIT 30`, [u.id]);
    const visibleFor = `(t.owner_id = $1 OR (t.visibility='public' AND t.status='ready'))`;
    const favorites = self || u.privacy.show_favorites ? await q(`SELECT ${TRACK_COLS} FROM favorites f JOIN ${TRACK_FROM} ON t.id=f.track_id
      WHERE f.user_id=$2 AND ${visibleFor} AND t.status <> 'removed' ORDER BY f.created_at DESC LIMIT 20`, [viewer, u.id]) : null;
    const recent = self || u.privacy.show_history ? await q(`SELECT * FROM (SELECT DISTINCT ON (t.id) ${TRACK_COLS}, pl.started_at AS played_at FROM plays pl JOIN ${TRACK_FROM} ON t.id=pl.track_id
      WHERE pl.user_id=$2 AND ${visibleFor} AND t.status <> 'removed' ORDER BY t.id, pl.started_at DESC) x ORDER BY played_at DESC LIMIT 12`, [viewer, u.id]) : null;
    let nowPlaying = null;
    if ((self || u.privacy.show_activity) && u.now_playing_track_id && u.now_playing_at && Date.now() - new Date(u.now_playing_at).getTime() < 10 * 60_000) {
      const t = await one(`SELECT ${TRACK_COLS} FROM ${TRACK_FROM} WHERE t.id=$2 AND ${visibleFor}`, [viewer, u.now_playing_track_id]);
      if (t) nowPlaying = { track: serializeTrack(t, viewer), at: u.now_playing_at };
    }
    return {
      id: u.id, name: displayName(u), username: u.username, avatar_url: avatarUrl(u), bio: u.bio, created_at: u.created_at,
      is_self: self, counts, now_playing: nowPlaying,
      tracks: tracks.map((t) => serializeTrack(t, viewer)),
      playlists: playlists.map((p) => serializePlaylist(p, viewer)),
      favorites: favorites?.map((t) => serializeTrack(t, viewer)) ?? null,
      recent: recent?.map((t) => serializeTrack(t, viewer)) ?? null,
      share: shareLinks('profile', String(u.id)),
    };
  });

  // Resolves a Telegram start_param like "track_abc123" into an in-app route
  app.get('/api/resolve/:param', async (req) => resolveStartParam((req.params as any).param));
}

export function resolveStartParam(param: string): { type: string; id: string; path: string } | null {
  const m = /^(track|playlist|profile|room|upload|sc|game|vibe)_?([A-Za-z0-9-]*)$/.exec(param ?? '');
  if (!m) return null;
  const [, type, id] = m;
  if (type === 'sc' && !/^\d{1,20}$/.test(id)) return null;
  const path = type === 'vibe' ? `/mood/${id}?play=1` : type === 'game' ? (id ? `/game?challenge=${id}` : '/game') : type === 'profile' ? `/u/${id}` : type === 'upload' ? '/upload' : type === 'sc' ? `/play/sc/${id}` : `/${type}/${id}`;
  return { type, id, path };
}

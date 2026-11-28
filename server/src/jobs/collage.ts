import { q, one } from '../db/index.js';
import { storage } from '../lib/storage/index.js';
import { buildCollage } from '../lib/images.js';
import { enqueue } from './queue.js';

export async function playlistCoverKeys(playlistId: string) {
  const rows = await q<{ cover_key: string }>(`SELECT DISTINCT ON (t.cover_key) t.cover_key, pt.position FROM playlist_tracks pt
    JOIN tracks t ON t.id = pt.track_id WHERE pt.playlist_id=$1 AND t.cover_key IS NOT NULL AND t.status <> 'removed'
    ORDER BY t.cover_key, pt.position`, [playlistId]);
  return rows.sort((a: any, b: any) => a.position - b.position).slice(0, 4).map((r) => r.cover_key);
}

export async function scheduleCollage(playlistId: string) {
  await enqueue('playlist_collage', { playlistId }, { delayMs: 1500 });
}

export async function buildPlaylistCollage(playlistId: string) {
  const pl = await one<{ collage_key: string | null; collage_sig: string | null }>('SELECT collage_key, collage_sig FROM playlists WHERE id=$1', [playlistId]);
  if (!pl) return;
  const keys = await playlistCoverKeys(playlistId);
  const sig = keys.join('|');
  if (sig === (pl.collage_sig ?? '') && (pl.collage_key || !keys.length)) return;
  let key: string | null = null;
  if (keys.length) {
    const buf = await buildCollage(keys);
    key = `collages/${playlistId}-${Date.now().toString(36)}.webp`;
    await storage.putBuffer(key, buf, 'image/webp');
  }
  await q('UPDATE playlists SET collage_key=$2, collage_sig=$3 WHERE id=$1', [playlistId, key, sig]);
  if (pl.collage_key && pl.collage_key !== key) await storage.delete(pl.collage_key).catch(() => {});
}

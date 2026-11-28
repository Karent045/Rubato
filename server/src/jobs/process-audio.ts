import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { fileTypeFromFile } from 'file-type';
import { config } from '../config.js';
import { q, one } from '../db/index.js';
import { storage } from '../lib/storage/index.js';
import { probe, toPlayable, extractCover, videoFrame, computePeaks } from '../lib/ffmpeg.js';
import { saveImage } from '../lib/images.js';
import { botApi, openAppKeyboard } from '../lib/notify.js';
import type { TrackRow } from '../lib/access.js';

export class PermanentError extends Error {}

const ALLOWED_PREFIX = ['audio/', 'video/'];
const EXTRA_ALLOWED = new Set(['application/ogg', 'application/x-matroska']);

export interface ProcessPayload {
  trackId: string; incomingKey: string; originalName?: string;
  userTitle?: boolean; userArtist?: boolean; notifyChatId?: number; fromVideo?: boolean;
}

export async function processAudio(p: ProcessPayload) {
  const track = await one<TrackRow>('SELECT * FROM tracks WHERE id=$1', [p.trackId]);
  if (!track || track.status === 'removed') return;
  const work = path.join(config.TMP_DIR, `job-${p.trackId}-${Date.now()}`);
  await fs.mkdir(work, { recursive: true });
  try {
    const input = path.join(work, 'input');
    if (!(await storage.stat(p.incomingKey))) throw new PermanentError('Исходный файл не найден — загрузите его ещё раз');
    await pipeline(await storage.stream(p.incomingKey), createWriteStream(input));

    // 1. magic-byte check: never trust extension or client MIME
    const ft = await fileTypeFromFile(input);
    if (!ft || !(ALLOWED_PREFIX.some((x) => ft.mime.startsWith(x)) || EXTRA_ALLOWED.has(ft.mime))) {
      throw new PermanentError(`Неподдерживаемый тип файла${ft ? ` (${ft.mime})` : ''}. Загрузите аудио (MP3, M4A, AAC, WAV, FLAC, OGG, OPUS) или видео (MP4, MOV, WEBM, MKV).`);
    }
    // 2. ffprobe: must contain decodable audio
    let info;
    try { info = await probe(input); } catch { throw new PermanentError('Файл повреждён или не распознан FFmpeg'); }
    if (!info.audio) throw new PermanentError(info.hasVideo ? 'В этом видео нет звуковой дорожки' : 'В файле не найдена аудиодорожка');
    if (info.durationMs > config.MAX_DURATION_MIN * 60_000) throw new PermanentError(`Слишком длинный файл: максимум ${config.MAX_DURATION_MIN} мин`);
    if (info.durationMs < 500) throw new PermanentError('Слишком короткая запись');

    // 3. transcode / remux to a universally playable format
    const out = await toPlayable(input, path.join(work, 'out'), info);
    const size = (await fs.stat(out.file)).size;
    const audioKey = `audio/${track.owner_id}/${track.id}.${out.format}`;
    await storage.put(audioKey, out.file, out.mime);

    // 4. waveform
    const peaks = await computePeaks(out.file).catch(() => null);

    // 5. cover: embedded artwork or a frame from the user's video
    let coverKey = track.cover_key;
    if (!coverKey) {
      const img = path.join(work, 'cover.png');
      const ok = info.hasCoverArt ? await extractCover(input, img)
        : info.hasVideo ? await videoFrame(input, img, Math.min(1.5, info.durationMs / 3000)) : false;
      if (ok) {
        try { coverKey = (await saveImage(`covers/${track.id}.webp`, await fs.readFile(img))).key; } catch { /* ignore */ }
      }
    }

    // 6. metadata from tags unless the user entered their own
    const tags = info.tags;
    const title = !p.userTitle && tags.title ? tags.title.slice(0, 200) : track.title;
    const artist = !p.userArtist && tags.artist ? tags.artist.slice(0, 200) : track.artist;
    const album = track.album || tags.album?.slice(0, 200) || null;
    const genre = track.genre || tags.genre?.slice(0, 60) || null;

    await q(`UPDATE tracks SET status='ready', error=NULL, audio_key=$2, format=$3, mime=$4, size_bytes=$5, duration_ms=$6,
      bitrate=$7, peaks=$8, cover_key=$9, title=$10, artist=$11, album=$12, genre=$13, source_format=$14, updated_at=now() WHERE id=$1`,
      [track.id, audioKey, out.format, out.mime, size, info.durationMs, info.bitrate ?? null, JSON.stringify(peaks), coverKey,
        title, artist, album, genre, `${info.formatName}/${info.audio.codec}`]);
    await q('UPDATE users SET storage_bytes = storage_bytes + $2 WHERE id=$1', [track.owner_id, size]);
    await storage.delete(p.incomingKey).catch(() => {});

    if (p.notifyChatId) {
      await botApi()?.sendMessage(p.notifyChatId,
        `✅ «${title}» — ${artist}\nдобавлено в вашу библиотеку.`,
        { reply_markup: openAppKeyboard('▶️ Слушать', `/track/${track.id}`).row().text('➕ В плей-лист', `addpl:${track.id}`) }).catch(() => {});
    }
  } finally {
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

export async function markFailed(p: ProcessPayload, message: string) {
  await q(`UPDATE tracks SET status='failed', error=$2, updated_at=now() WHERE id=$1`, [p.trackId, message]);
  await storage.delete(p.incomingKey).catch(() => {});
  if (p.notifyChatId) await botApi()?.sendMessage(p.notifyChatId, `⚠️ Не удалось обработать файл: ${message}`).catch(() => {});
}

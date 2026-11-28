import { claim, complete, fail, recoverStale, type Job } from './queue.js';
import { processAudio, markFailed, PermanentError } from './process-audio.js';
import { buildPlaylistCollage } from './collage.js';
import { importJamendoTrack } from '../lib/catalog.js';
import { logError } from '../lib/log.js';

async function handle(job: Job) {
  switch (job.type) {
    case 'process_audio': return processAudio(job.payload);
    case 'playlist_collage': return buildPlaylistCollage(job.payload.playlistId);
    case 'catalog_import': await importJamendoTrack(job.payload.track); return;
    default: throw new PermanentError(`unknown job type ${job.type}`);
  }
}

export function startWorker(concurrency = 2, log: (m: string) => void = console.log) {
  let stopped = false;
  const idle = new Set<() => void>();
  const wake = () => { for (const f of idle) f(); };
  const loop = async (n: number) => {
    while (!stopped) {
      let job: Job | null = null;
      try { job = await claim(); } catch (e) { await logError('worker.claim', e); }
      if (!job) { await new Promise<void>((r) => { const f = () => { idle.delete(f); r(); }; idle.add(f); setTimeout(f, 1000); }); continue; }
      try {
        await handle(job);
        await complete(job.id);
      } catch (e: any) {
        const permanent = e instanceof PermanentError;
        const final = await fail(job, e?.message ?? String(e), !permanent);
        await logError(`job.${job.type}`, e, { jobId: job.id, trackId: job.track_id, attempt: job.attempts, final }, job.user_id);
        if (final && job.type === 'process_audio') await markFailed(job.payload, permanent ? e.message : 'Ошибка обработки файла. Попробуйте загрузить его ещё раз.');
      }
    }
    log(`worker ${n} stopped`);
  };
  recoverStale().catch(() => {});
  const timer = setInterval(() => recoverStale().catch(() => {}), 5 * 60_000);
  for (let i = 0; i < concurrency; i++) loop(i);
  return { stop() { stopped = true; clearInterval(timer); wake(); }, wake };
}

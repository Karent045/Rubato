import { q, one, pool } from '../db/index.js';

export type JobType = 'process_audio' | 'playlist_collage' | 'tg_import' | 'catalog_import';

export async function enqueue(type: JobType, payload: Record<string, unknown>, opts: { userId?: number; trackId?: string; delayMs?: number } = {}) {
  const row = await one<{ id: number }>(
    `INSERT INTO jobs(type, payload, user_id, track_id, run_at) VALUES ($1,$2,$3,$4, now() + ($5 || ' milliseconds')::interval) RETURNING id`,
    [type, payload, opts.userId ?? null, opts.trackId ?? null, String(opts.delayMs ?? 0)]);
  return row!.id;
}

export interface Job { id: number; type: JobType; payload: any; attempts: number; max_attempts: number; user_id: number | null; track_id: string | null }

/** Atomically claims the next job. Safe across multiple worker processes. */
export async function claim(): Promise<Job | null> {
  return one<Job>(`UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = now()
    WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND run_at <= now() ORDER BY run_at, id FOR UPDATE SKIP LOCKED LIMIT 1)
    RETURNING id, type, payload, attempts, max_attempts, user_id, track_id`);
}
export async function complete(id: number) { await q(`UPDATE jobs SET status='done', updated_at=now(), last_error=NULL WHERE id=$1`, [id]); }
export async function fail(job: Job, err: string, retryable: boolean) {
  const final = !retryable || job.attempts >= job.max_attempts;
  await q(`UPDATE jobs SET status=$2, last_error=$3, updated_at=now(), run_at = now() + ($4 || ' seconds')::interval WHERE id=$1`,
    [job.id, final ? 'failed' : 'queued', err.slice(0, 2000), String(15 * job.attempts)]);
  return final;
}
/** Requeue jobs stuck in 'running' (e.g. after a crash). */
export async function recoverStale() {
  await pool.query(`UPDATE jobs SET status='queued', updated_at=now() WHERE status='running' AND updated_at < now() - interval '15 minutes'`);
}

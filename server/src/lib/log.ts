import { q } from '../db/index.js';
export async function logError(scope: string, err: unknown, details: Record<string, unknown> = {}, userId?: number | null) {
  const message = err instanceof Error ? err.message : String(err);
  try {
    await q('INSERT INTO error_log(scope, message, details, user_id) VALUES ($1,$2,$3,$4)', [scope, message.slice(0, 2000), details, userId ?? null]);
  } catch { /* never throw from logger */ }
  console.error(`[${scope}]`, message);
}

import { q } from '../db/index.js';
let cache: { at: number; v: Record<string, any> } | null = null;
export async function getSettings(): Promise<Record<string, any>> {
  if (cache && Date.now() - cache.at < 10_000) return cache.v;
  const rows = await q<{ key: string; value: any }>('SELECT key, value FROM settings');
  const v = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  cache = { at: Date.now(), v };
  return v;
}
export function invalidateSettings() { cache = null; }

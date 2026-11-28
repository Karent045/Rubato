import pg from 'pg';
import { config, dbSchema } from '../config.js';

pg.types.setTypeParser(20, (v) => Number(v)); // BIGINT -> number (ids fit safely)

export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 15, ssl: config.DATABASE_SSL ? { rejectUnauthorized: false } : undefined,
  options: dbSchema === 'public' ? undefined : `-c search_path=${dbSchema}` });

export async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool.query(text, params as any[]);
  return r.rows as T[];
}
export async function one<T = any>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

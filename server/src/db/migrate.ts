import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './index.js';
import { dbSchema } from '../config.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

export async function migrate(log = console.log) {
  const c = await pool.connect();
  try {
    if (dbSchema !== 'public') await c.query(`CREATE SCHEMA IF NOT EXISTS "${dbSchema}"`);
    await c.query('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now())');
    await c.query('SELECT pg_advisory_lock(424242)');
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    const done = new Set((await c.query('SELECT name FROM _migrations')).rows.map((r) => r.name));
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = await fs.readFile(path.join(dir, f), 'utf8');
      await c.query('BEGIN');
      try {
        await c.query(sql);
        await c.query('INSERT INTO _migrations(name) VALUES ($1)', [f]);
        await c.query('COMMIT');
        log(`migration applied: ${f}`);
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      }
    }
    await c.query('SELECT pg_advisory_unlock(424242)');
  } finally {
    c.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  migrate().then(() => pool.end()).catch((e) => { console.error(e); process.exit(1); });
}

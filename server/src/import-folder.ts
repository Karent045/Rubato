/**
 * Bulk-import a folder of music you HAVE RIGHTS TO into the public catalog.
 *   npm run catalog:import -- ./music --license "CC BY 4.0" --license-url https://creativecommons.org/licenses/by/4.0/ --confirm-rights
 * Covers: song.jpg next to song.mp3 (same name), or "cover" in catalog.json.
 * Optional ./music/catalog.json overrides per file:
 *   [{ "file": "song.mp3", "title": "…", "artist": "…", "genre": "pop", "mood": "calm",
 *      "cover": "song.jpg", "license": "CC BY 4.0", "license_url": "…", "attribution": "…", "source_url": "…" }]
 * Files are queued for the normal FFmpeg pipeline; the running server's worker (or worker-main) processes them.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { migrate } from './db/migrate.js';
import { pool, one } from './db/index.js';
import { createUploadedTrack } from './routes/upload.js';
import { catalogOwnerId } from './lib/catalog.js';
import { MOOD_IDS } from './lib/moods.js';

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--'));
const opt = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
if (!dir || !args.includes('--confirm-rights')) {
  console.error('Usage: npm run catalog:import -- <folder> --license "CC BY 4.0" [--license-url URL] [--genre pop] --confirm-rights');
  console.error('--confirm-rights: you confirm you have the right to publish every file in the folder.');
  process.exit(1);
}
const AUDIO = /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i;

await migrate(() => {});
const owner = await catalogOwnerId();
let manifest: any[] = [];
try { manifest = JSON.parse(await fs.readFile(path.join(dir, 'catalog.json'), 'utf8')); } catch { /* optional */ }
const files = (await fs.readdir(dir)).filter((f) => AUDIO.test(f)).sort();
let added = 0, skipped = 0;
for (const f of files) {
  const m = manifest.find((x) => x.file === f) ?? {};
  const extId = `folder:${f}`;
  if (await one(`SELECT 1 FROM tracks WHERE external_provider='folder' AND external_id=$1 AND status <> 'removed'`, [extId])) { skipped++; continue; }
  const license = m.license ?? opt('license');
  if (!license) { console.warn(`skip ${f}: no license (use --license or catalog.json)`); skipped++; continue; }
  let coverBuf: Buffer | null = null;
  const coverFile = m.cover ?? (await fs.readdir(dir)).find((x) => x.replace(/\.[^.]+$/, '') === f.replace(/\.[^.]+$/, '') && /\.(jpe?g|png|webp|svg)$/i.test(x));
  if (coverFile) { try { coverBuf = await fs.readFile(path.join(dir, coverFile)); } catch { /* optional */ } }
  await createUploadedTrack({ coverBuf,
    ownerId: owner, filePath: path.join(dir, f), originalName: f, source: 'catalog', title: m.title, artist: m.artist,
    album: m.album, mood: MOOD_IDS.includes(m.mood) ? m.mood : null, genre: m.genre ?? opt('genre') ?? null,
    visibility: 'public', allowSave: true, rightsConfirmed: true,
    license: { name: license, url: m.license_url ?? opt('license-url') ?? null, attribution: m.attribution ?? null, provider: 'folder', externalId: extId, sourceUrl: m.source_url ?? null },
  });
  added++; console.log(`queued: ${f}`);
}
console.log(`done: ${added} queued, ${skipped} skipped. They appear in the catalog after processing.`);
await pool.end();

// Standalone worker process (scale horizontally: run several of these)
import fs from 'node:fs';
import { config } from './config.js';
import { migrate } from './db/migrate.js';
import { startWorker } from './jobs/worker.js';

process.on('uncaughtException', (e) => console.error('uncaughtException', e));
process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
fs.mkdirSync(config.TMP_DIR, { recursive: true });
await migrate();
const w = startWorker(config.WORKER_CONCURRENCY);
console.log(`worker started, concurrency=${config.WORKER_CONCURRENCY}`);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { w.stop(); setTimeout(() => process.exit(0), 500); });

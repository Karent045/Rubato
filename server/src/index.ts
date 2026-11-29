import fs from 'node:fs';
import crypto from 'node:crypto';
import { webhookCallback } from 'grammy';
import { config } from './config.js';
import { buildApp } from './app.js';
import { migrate } from './db/migrate.js';
import { pool } from './db/index.js';
import { startWorker } from './jobs/worker.js';
import { scheduleSoundCloudCuration } from './lib/sc-curate.js';
import { reencodeLegacyBackgrounds } from './lib/backgrounds.js';
import { createBot, setupBotProfile, watchMainApp } from './bot/index.js';
import { resumeImports } from './lib/music-import.js';

// Telegram allows only [A-Za-z0-9_-] in the webhook secret; hashing makes any configured value valid
const webhookSecret = config.BOT_WEBHOOK_SECRET ? crypto.createHash('sha256').update(config.BOT_WEBHOOK_SECRET).digest('hex') : undefined;

async function main() {
  fs.mkdirSync(config.TMP_DIR, { recursive: true });
  await migrate();
  const app = await buildApp();

  let bot: ReturnType<typeof createBot> | null = null;
  if (config.BOT_TOKEN && config.BOT_MODE !== 'off') {
    bot = createBot();
    if (config.BOT_MODE === 'webhook') {
      const cb = webhookCallback(bot, 'fastify', { secretToken: webhookSecret });
      app.post('/api/bot/webhook', cb);
    }
  } else app.log.warn('BOT_TOKEN is not set — Telegram bot disabled (Mini App auth will also be unavailable)');

  await app.listen({ port: config.PORT, host: config.HOST });
  if (config.NODE_ENV !== 'test') resumeImports().then((n) => n && app.log.info(`resumed ${n} music import(s)`)).catch(() => {});
  const worker = config.WORKER_ENABLED ? startWorker(config.WORKER_CONCURRENCY, (m) => app.log.info(m)) : null;
  if (config.WORKER_ENABLED && config.NODE_ENV !== 'test') {
    scheduleSoundCloudCuration((m) => app.log.info(m));
    setTimeout(() => reencodeLegacyBackgrounds((m) => app.log.info(m)).catch((e) => app.log.error(e)), 30_000).unref();
  }

  if (bot) {
    await bot.init();
    if (config.NODE_ENV !== 'test') watchMainApp(bot);
    await setupBotProfile(bot).catch((e) => app.log.error(e, 'setMyCommands failed'));
    if (config.BOT_MODE === 'polling') {
      bot.start({ drop_pending_updates: false, onStart: (i) => app.log.info(`bot @${i.username} started (polling)`) });
    } else {
      await bot.api.setWebhook(`${config.PUBLIC_API_URL || config.WEBAPP_URL}/api/bot/webhook`, { secret_token: webhookSecret });
      app.log.info('bot webhook registered');
    }
  }

  const shutdown = async () => {
    app.log.info('shutting down');
    worker?.stop();
    if (bot && config.BOT_MODE === 'polling') await bot.stop().catch(() => {});
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// last line of defence: log instead of crashing the whole API on a stray async error
process.on('uncaughtException', (e) => { console.error('uncaughtException', e); });
process.on('unhandledRejection', (e) => { console.error('unhandledRejection', e); });

main().catch((e) => { console.error(e); process.exit(1); });

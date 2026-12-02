import { config } from './config.js';
import { runMigrations } from './db/migrate.js';
import { closePool } from './db/pool.js';
import { seedDatabase } from './db/seed.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';

async function start(): Promise<void> {
  if (config.databaseUrl.startsWith('pglite://')) {
    await runMigrations();
    await seedDatabase();
  }

  const app = createApp();
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port, env: config.appEnv }, 'peoplecore_api_listening');
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'graceful_shutdown_started');
    server.close(async () => {
      await closePool();
      logger.info('graceful_shutdown_complete');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch(async (err) => {
  logger.error({ err: String(err) }, 'api_startup_failed');
  await closePool();
  process.exit(1);
});

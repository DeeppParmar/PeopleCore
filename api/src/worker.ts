import { Queue, Worker } from 'bullmq';
import { config } from './config.js';
import { closePool } from './db/pool.js';
import { logger } from './lib/logger.js';
import { executeIdempotentJob, runOutboxDispatcher, type JobName } from './services/workerService.js';

async function catchUpMissedSchedules(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const ym = today.slice(0, 7);
  await executeIdempotentJob('leave_accrual', ym).catch((e) => logger.warn({ err: String(e) }, 'catchup_leave_accrual'));
  await executeIdempotentJob('attendance_close', today).catch((e) =>
    logger.warn({ err: String(e) }, 'catchup_attendance_close')
  );
  await executeIdempotentJob('offboarding_processor', today).catch((e) =>
    logger.warn({ err: String(e) }, 'catchup_offboarding')
  );
  await runOutboxDispatcher().catch((e) => logger.warn({ err: String(e) }, 'catchup_outbox'));
}

async function startWorker(): Promise<void> {
  await catchUpMissedSchedules();

  const redisUrl = new URL(config.redisUrl);
  const connection = {
    host: redisUrl.hostname,
    port: Number(redisUrl.port || 6379),
    maxRetriesPerRequest: null,
  };

  const queue = new Queue('peoplecore-jobs', { connection });
  await queue.upsertJobScheduler('outbox-every-minute', { pattern: '* * * * *' }, { name: 'outbox_dispatcher' });
  await queue.upsertJobScheduler('attendance-close-daily', { pattern: '55 23 * * *' }, { name: 'attendance_close' });
  await queue.upsertJobScheduler('offboarding-daily', { pattern: '5 0 * * *' }, { name: 'offboarding_processor' });
  await queue.upsertJobScheduler('leave-accrual-monthly', { pattern: '0 1 1 * *' }, { name: 'leave_accrual' });
  await queue.upsertJobScheduler('housekeeping-daily', { pattern: '30 2 * * *' }, { name: 'housekeeping' });

  const worker = new Worker(
    'peoplecore-jobs',
    async (job) => {
      const name = job.name as JobName;
      const nowIso = new Date().toISOString();
      const scheduledFor =
        name === 'leave_accrual'
          ? nowIso.slice(0, 7)
          : name === 'outbox_dispatcher'
            ? nowIso.slice(0, 16)
            : nowIso.slice(0, 10);
      return executeIdempotentJob(name, scheduledFor);
    },
    { connection }
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobName: job?.name, err: err.message }, 'bullmq_job_failed');
  });

  const shutdown = async () => {
    logger.info('worker_shutting_down');
    await worker.close();
    await queue.close();
    await closePool();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  logger.info('peoplecore_worker_started');
}

startWorker().catch(async (err) => {
  logger.error({ err: String(err) }, 'worker_fatal');
  await closePool();
  process.exit(1);
});

import { Router } from 'express';
import { z } from 'zod';
import { getPool, withTransaction } from '../db/pool.js';
import { NotFoundError } from '../lib/errors.js';
import { requireRoute } from '../middleware/auth.js';
import { writeAuditLog } from '../repos/auditRepo.js';
import { executeIdempotentJob, runOutboxDispatcher, type JobName } from '../services/workerService.js';

export const jobsRouter = Router();

jobsRouter.get('/runs', requireRoute('jobs.runs.list'), async (req, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const pool = getPool();
    const rows = await pool.query('SELECT * FROM job_runs ORDER BY started_at DESC LIMIT $1', [limit]);
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

const jobNameSchema = z.enum([
  'leave_accrual',
  'attendance_close',
  'offboarding_processor',
  'outbox_dispatcher',
  'housekeeping',
]);

jobsRouter.post('/trigger/:jobName', requireRoute('jobs.runs.trigger'), async (req, res, next) => {
  try {
    const jobName = jobNameSchema.parse(req.params.jobName) as JobName;
    const scheduledFor =
      typeof req.body?.scheduled_for === 'string' && req.body.scheduled_for
        ? req.body.scheduled_for
        : jobName === 'leave_accrual'
          ? new Date().toISOString().slice(0, 7)
          : jobName === 'outbox_dispatcher'
            ? `manual-${Date.now()}`
            : new Date().toISOString().slice(0, 10);

    const result = await executeIdempotentJob(jobName, scheduledFor, { force: Boolean(req.body?.force) });
    res.json({ jobName, scheduledFor, ...result });
  } catch (err) {
    next(err);
  }
});

jobsRouter.get('/outbox/dead-letter', requireRoute('jobs.outbox.dead_letter'), async (_req, res, next) => {
  try {
    const pool = getPool();
    const rows = await pool.query(`SELECT * FROM outbox WHERE status = 'DEAD_LETTER' ORDER BY created_at DESC LIMIT 100`);
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

jobsRouter.post('/outbox/:id/replay', requireRoute('jobs.outbox.replay'), async (req, res, next) => {
  try {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const actor = req.actor!;
    await withTransaction(async (client) => {
      const r = await client.query(
        `UPDATE outbox SET status = 'PENDING', attempts = 0, next_attempt_at = now(), last_error = NULL
         WHERE id = $1 RETURNING *`,
        [id]
      );
      if (!r.rows[0]) throw new NotFoundError('Outbox item not found');
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'OUTBOX_DEAD_LETTER_REPLAYED',
        entityType: 'outbox',
        entityId: String(id),
        requestId: actor.requestId,
      });
    });
    const dispatchRes = await runOutboxDispatcher(10);
    res.json({ replayed: true, ...dispatchRes });
  } catch (err) {
    next(err);
  }
});

import { Router } from 'express';
import { z } from 'zod';
import { getPool, withTransaction } from '../db/pool.js';
import {
  canTransition,
  REVIEW_CYCLE_TRANSITIONS,
  REVIEW_TRANSITIONS,
  type ReviewCycleStatus,
  type ReviewStatus,
} from '../domain/stateMachines.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { uuidSchema } from '../lib/ids.js';
import { requireRoute } from '../middleware/auth.js';
import { writeAccessAuditLog, writeAuditLog } from '../repos/auditRepo.js';
import { serializeReview, type RawReviewRow } from '../security/dtos.js';

export const performanceRouter = Router();

performanceRouter.get('/cycles', requireRoute('performance.cycles.list'), async (_req, res, next) => {
  try {
    const pool = getPool();
    const rows = await pool.query('SELECT * FROM review_cycles ORDER BY period_start DESC');
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

const createCycleSchema = z.object({
  name: z.string().min(3).max(120),
  period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

performanceRouter.post('/cycles', requireRoute('performance.cycles.create'), async (req, res, next) => {
  try {
    const body = createCycleSchema.parse(req.body);
    const actor = req.actor!;
    const created = await withTransaction(async (client) => {
      const cyc = await client.query<{ id: string }>(
        `INSERT INTO review_cycles (name, period_start, period_end, status, created_by)
         VALUES ($1, $2, $3, 'DRAFT', $4) RETURNING *`,
        [body.name, body.period_start, body.period_end, actor.userId]
      );
      await client.query(
        `INSERT INTO reviews (cycle_id, employee_id, reviewer_id, status)
         SELECT $1, id, manager_id, 'NOT_STARTED'
         FROM employees WHERE status IN ('ACTIVE', 'ON_NOTICE')`,
        [cyc.rows[0].id]
      );
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'REVIEW_CYCLE_CREATED',
        entityType: 'review_cycle',
        entityId: cyc.rows[0].id,
        requestId: actor.requestId,
      });
      return cyc.rows[0];
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

const transCycleSchema = z.object({
  target_status: z.enum(['DRAFT', 'OPEN', 'CLOSED']),
});

performanceRouter.post('/cycles/:id/transition', requireRoute('performance.cycles.transition'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const body = transCycleSchema.parse(req.body);
    const actor = req.actor!;
    const updated = await withTransaction(async (client) => {
      const r = await client.query<{ status: ReviewCycleStatus }>('SELECT status FROM review_cycles WHERE id = $1 FOR UPDATE', [
        id,
      ]);
      if (!r.rows[0]) throw new NotFoundError('Review cycle not found');
      if (!canTransition(REVIEW_CYCLE_TRANSITIONS, r.rows[0].status, body.target_status)) {
        throw new ConflictError(`Invalid cycle transition ${r.rows[0].status} -> ${body.target_status}`, 'INVALID_TRANSITION');
      }
      const upd = await client.query(`UPDATE review_cycles SET status = $2, updated_at = now() WHERE id = $1 RETURNING *`, [
        id,
        body.target_status,
      ]);
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'REVIEW_CYCLE_TRANSITIONED',
        entityType: 'review_cycle',
        entityId: id,
        diff: { from: r.rows[0].status, to: body.target_status },
        requestId: actor.requestId,
      });
      return upd.rows[0];
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

performanceRouter.get('/reviews', requireRoute('performance.reviews.list'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'self';
    const cycleId = typeof req.query.cycle_id === 'string' && req.query.cycle_id ? uuidSchema.parse(req.query.cycle_id) : null;
    const pool = getPool();

    let where = 'rv.employee_id = $1';
    if (scope === 'team' && actor.permissions.has('review:direct_report:read')) {
      where = 'rv.reviewer_id = $1';
    } else if (scope === 'all' && actor.permissions.has('review:all:read')) {
      where = 'TRUE';
    }

    const client = await pool.connect();
    try {
      const rows = await client.query<RawReviewRow>(
        `SELECT rv.*, rc.name AS cycle_name,
                e.first_name || ' ' || e.last_name AS employee_name,
                m.first_name || ' ' || m.last_name AS reviewer_name
         FROM reviews rv
         JOIN review_cycles rc ON rc.id = rv.cycle_id
         JOIN employees e ON e.id = rv.employee_id
         LEFT JOIN employees m ON m.id = rv.reviewer_id
         WHERE (${where}) AND ($2::uuid IS NULL OR rv.cycle_id = $2)
         ORDER BY rc.period_start DESC, e.employee_code ASC`,
        [actor.employeeId, cycleId]
      );

      await writeAccessAuditLog(client, actor, {
        resourceType: 'review',
        resourceId: cycleId ?? 'list',
        employeeId: scope === 'self' ? actor.employeeId : null,
        action: `LIST_REVIEWS_${scope.toUpperCase()}`,
      });

      res.json({ items: rows.rows.map((r) => serializeReview(r, actor)) });
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

const selfReviewSchema = z.object({
  self_summary: z.string().min(5).max(2000),
  self_rating: z.number().int().min(1).max(5),
});

performanceRouter.post('/reviews/:id/self', requireRoute('performance.reviews.self'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const body = selfReviewSchema.parse(req.body);
    const actor = req.actor!;

    const updated = await withTransaction(async (client) => {
      const r = await client.query<RawReviewRow & { cycle_status: string }>(
        `SELECT rv.*, rc.status AS cycle_status FROM reviews rv
         JOIN review_cycles rc ON rc.id = rv.cycle_id WHERE rv.id = $1 FOR UPDATE`,
        [id]
      );
      const rev = r.rows[0];
      if (!rev || rev.employee_id !== actor.employeeId) throw new NotFoundError('Review not found');
      if (rev.cycle_status !== 'OPEN') throw new ConflictError('Review cycle is not OPEN', 'CYCLE_NOT_OPEN');
      if (!canTransition(REVIEW_TRANSITIONS, rev.status as ReviewStatus, 'SELF_SUBMITTED')) {
        throw new ConflictError(`Cannot submit self-review from status ${rev.status}`, 'INVALID_TRANSITION');
      }
      const upd = await client.query<RawReviewRow>(
        `UPDATE reviews SET status = 'SELF_SUBMITTED', self_summary = $2, self_rating = $3,
                            self_submitted_at = now(), updated_at = now()
         WHERE id = $1 RETURNING *`,
        [id, body.self_summary, body.self_rating]
      );
      return upd.rows[0];
    });
    res.json(serializeReview(updated, actor));
  } catch (err) {
    next(err);
  }
});

const managerReviewSchema = z.object({
  manager_summary: z.string().min(5).max(2000),
  manager_rating: z.number().int().min(1).max(5),
});

performanceRouter.post('/reviews/:id/manager', requireRoute('performance.reviews.manager'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const body = managerReviewSchema.parse(req.body);
    const actor = req.actor!;

    const updated = await withTransaction(async (client) => {
      const r = await client.query<RawReviewRow>(
        'SELECT * FROM reviews WHERE id = $1 FOR UPDATE',
        [id]
      );
      const rev = r.rows[0];
      if (!rev) throw new NotFoundError('Review not found');
      if (rev.reviewer_id !== actor.employeeId && !actor.permissions.has('review:all:read')) {
        throw new NotFoundError('Review not found');
      }
      if (rev.employee_id === actor.employeeId) {
        throw new ForbiddenError('Cannot submit manager review for yourself');
      }
      if (!canTransition(REVIEW_TRANSITIONS, rev.status as ReviewStatus, 'MANAGER_SUBMITTED')) {
        throw new ConflictError(`Cannot submit manager review from status ${rev.status}`, 'INVALID_TRANSITION');
      }
      const upd = await client.query<RawReviewRow>(
        `UPDATE reviews SET status = 'MANAGER_SUBMITTED', manager_summary = $2, manager_rating = $3,
                            manager_submitted_at = now(), updated_at = now()
         WHERE id = $1 RETURNING *`,
        [id, body.manager_summary, body.manager_rating]
      );
      return upd.rows[0];
    });
    res.json(serializeReview(updated, actor));
  } catch (err) {
    next(err);
  }
});

performanceRouter.post('/reviews/:id/finalize', requireRoute('performance.reviews.finalize'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const actor = req.actor!;

    const updated = await withTransaction(async (client) => {
      const r = await client.query<RawReviewRow>('SELECT * FROM reviews WHERE id = $1 FOR UPDATE', [id]);
      const rev = r.rows[0];
      if (!rev) throw new NotFoundError('Review not found');
      const isHr = actor.permissions.has('review:cycle:manage');
      if (rev.reviewer_id !== actor.employeeId && !isHr) {
        throw new NotFoundError('Review not found');
      }
      if (!canTransition(REVIEW_TRANSITIONS, rev.status as ReviewStatus, 'FINALIZED')) {
        throw new ConflictError(`Cannot finalize review from status ${rev.status}`, 'INVALID_TRANSITION');
      }
      const upd = await client.query<RawReviewRow>(
        `UPDATE reviews SET status = 'FINALIZED', finalized_at = now(), updated_at = now() WHERE id = $1 RETURNING *`,
        [id]
      );
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'REVIEW_FINALIZED',
        entityType: 'review',
        entityId: id,
        diff: { employee_id: rev.employee_id },
        requestId: actor.requestId,
      });
      return upd.rows[0];
    });
    res.json(serializeReview(updated, actor));
  } catch (err) {
    next(err);
  }
});

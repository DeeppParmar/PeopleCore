import { Router } from 'express';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { uuidSchema } from '../lib/ids.js';
import { requireRoute } from '../middleware/auth.js';
import { runWithIdempotency } from '../middleware/idempotency.js';
import { assertCanAccessEmployee } from '../security/policy.js';
import {
  cancelLeaveRequest,
  decideLeaveRequest,
  previewLeaveRequest,
  submitLeaveRequest,
} from '../services/leaveService.js';

export const leaveRouter = Router();

leaveRouter.get('/types', requireRoute('leave.types.list'), async (_req, res, next) => {
  try {
    const pool = getPool();
    const rows = await pool.query('SELECT * FROM leave_types ORDER BY code ASC');
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

leaveRouter.get('/balances', requireRoute('leave.balances.list'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const targetEmployeeId =
      typeof req.query.employee_id === 'string' && req.query.employee_id
        ? uuidSchema.parse(req.query.employee_id)
        : actor.employeeId;

    const pool = getPool();
    const client = await pool.connect();
    try {
      await assertCanAccessEmployee(client, actor, targetEmployeeId, {
        allowAllWith: ['leave:all:read'],
        allowDirectReportWith: ['leave:direct_report:read'],
      });
      const rows = await client.query(
        `SELECT lb.*, lt.code, lt.name, lt.is_paid, lt.requires_balance
         FROM leave_balances lb
         JOIN leave_types lt ON lt.id = lb.leave_type_id
         WHERE lb.employee_id = $1
         ORDER BY lt.code ASC`,
        [targetEmployeeId]
      );
      res.json({ items: rows.rows });
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

const previewQuerySchema = z.object({
  leave_type_id: z.string().uuid(),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

leaveRouter.get('/preview', requireRoute('leave.preview'), async (req, res, next) => {
  try {
    const q = previewQuerySchema.parse(req.query);
    const result = await previewLeaveRequest(req.actor!.employeeId, q.leave_type_id, q.start_date, q.end_date);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

leaveRouter.get('/requests', requireRoute('leave.requests.list'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'self';
    const limit = Math.min(Number(req.query.limit ?? 50), 100);
    const offset = Math.max(Number(req.query.cursor ?? 0), 0);
    const pool = getPool();

    let where = 'lr.employee_id = $1';
    if (scope === 'team' && actor.permissions.has('leave:direct_report:read')) {
      where = 'e.manager_id = $1';
    } else if (scope === 'all' && actor.permissions.has('leave:all:read')) {
      where = 'TRUE';
    }

    const rows = await pool.query(
      `SELECT lr.*, lt.code AS leave_type_code, lt.name AS leave_type_name,
              e.employee_code, e.first_name || ' ' || e.last_name AS employee_name
       FROM leave_requests lr
       JOIN leave_types lt ON lt.id = lr.leave_type_id
       JOIN employees e ON e.id = lr.employee_id
       WHERE ${where}
       ORDER BY lr.created_at DESC
       LIMIT $2 OFFSET $3`,
      [actor.employeeId, limit, offset]
    );
    res.json({
      items: rows.rows,
      nextCursor: rows.rows.length === limit ? String(offset + limit) : null,
    });
  } catch (err) {
    next(err);
  }
});

const createLeaveSchema = z.object({
  leave_type_id: z.string().uuid(),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().min(3).max(500),
});

leaveRouter.post('/requests', requireRoute('leave.requests.create'), async (req, res, next) => {
  try {
    const body = createLeaveSchema.parse(req.body);
    await runWithIdempotency(req, res, `leave:create:${req.actor!.employeeId}`, body, async () => {
      const created = await submitLeaveRequest(req.actor!, body);
      return { status: 201, body: created };
    });
  } catch (err) {
    next(err);
  }
});

leaveRouter.post('/requests/:id/cancel', requireRoute('leave.requests.cancel'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const cancelled = await cancelLeaveRequest(req.actor!, id);
    res.json(cancelled);
  } catch (err) {
    next(err);
  }
});

const decideLeaveSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  comment: z.string().max(300).nullable().optional(),
});

leaveRouter.post('/requests/:id/decide', requireRoute('leave.requests.decide'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const body = decideLeaveSchema.parse(req.body);
    const decided = await decideLeaveRequest(req.actor!, id, body.decision, body.comment ?? null);
    res.json(decided);
  } catch (err) {
    next(err);
  }
});

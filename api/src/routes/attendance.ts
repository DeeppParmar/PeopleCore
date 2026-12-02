import { Router } from 'express';
import { z } from 'zod';
import { getPool, withTransaction } from '../db/pool.js';
import { uuidSchema } from '../lib/ids.js';
import { toLocationDate } from '../lib/time.js';
import { requireRoute } from '../middleware/auth.js';
import { writeAuditLog } from '../repos/auditRepo.js';
import { assertCanAccessEmployee } from '../security/policy.js';
import {
  assertPeriodOpenForDate,
  decideCorrection,
  recordPunch,
  validateCorrectionTimes,
} from '../services/attendanceService.js';

export const attendanceRouter = Router();

const punchSchema = z.object({
  event_type: z.enum(['IN', 'OUT']),
  client_event_id: z.string().min(4).max(120),
});

attendanceRouter.post('/punch', requireRoute('attendance.punch'), async (req, res, next) => {
  try {
    const body = punchSchema.parse(req.body);
    const result = await recordPunch(req.actor!, body.event_type, body.client_event_id);
    res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
});

attendanceRouter.get('/today', requireRoute('attendance.today'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const pool = getPool();
    const locRes = await pool.query<{ timezone: string }>(
      `SELECT l.timezone FROM employees e JOIN locations l ON l.id = e.location_id WHERE e.id = $1`,
      [actor.employeeId]
    );
    const timezone = locRes.rows[0]?.timezone ?? 'UTC';
    const todayDate = toLocationDate(new Date(), timezone);

    const dayRes = await pool.query(
      `SELECT ad.*, s.name AS shift_name, s.start_time::text, s.end_time::text
       FROM attendance_days ad
       LEFT JOIN shifts s ON s.id = ad.shift_id
       WHERE ad.employee_id = $1 AND ad.work_date = $2`,
      [actor.employeeId, todayDate]
    );

    const shiftRes = await pool.query(
      `SELECT s.id, s.code, s.name, s.start_time::text, s.end_time::text, s.crosses_midnight, sa.weekdays
       FROM shift_assignments sa JOIN shifts s ON s.id = sa.shift_id
       WHERE sa.employee_id = $1 AND $2::date >= sa.effective_from AND (sa.effective_to IS NULL OR $2::date <= sa.effective_to)
       LIMIT 1`,
      [actor.employeeId, todayDate]
    );

    const lastEv = await pool.query(
      `SELECT id, event_type, occurred_at, source FROM attendance_events WHERE employee_id = $1 ORDER BY occurred_at DESC LIMIT 1`,
      [actor.employeeId]
    );

    let teamToday: unknown[] = [];
    if (actor.permissions.has('attendance:direct_report:read')) {
      const teamRes = await pool.query(
        `SELECT e.id AS employee_id, e.employee_code, e.first_name || ' ' || e.last_name AS full_name,
                ad.status, ad.first_in_at, ad.last_out_at, ad.worked_minutes
         FROM employees e
         LEFT JOIN attendance_days ad ON ad.employee_id = e.id AND ad.work_date = $2
         WHERE e.manager_id = $1 AND e.status IN ('ACTIVE', 'ON_NOTICE')
         ORDER BY e.employee_code ASC`,
        [actor.employeeId, todayDate]
      );
      teamToday = teamRes.rows;
    }

    res.json({
      todayDate,
      timezone,
      shift: shiftRes.rows[0] ?? null,
      day: dayRes.rows[0] ?? null,
      lastEvent: lastEv.rows[0] ?? null,
      teamToday,
    });
  } catch (err) {
    next(err);
  }
});

attendanceRouter.get('/days', requireRoute('attendance.days.list'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const targetEmployeeId =
      typeof req.query.employee_id === 'string' && req.query.employee_id
        ? uuidSchema.parse(req.query.employee_id)
        : actor.employeeId;
    const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : null;
    const limit = Math.min(Number(req.query.limit ?? 35), 100);
    const offset = Math.max(Number(req.query.cursor ?? 0), 0);

    const pool = getPool();
    const client = await pool.connect();
    try {
      await assertCanAccessEmployee(client, actor, targetEmployeeId, {
        allowAllWith: ['attendance:all:read'],
        allowDirectReportWith: ['attendance:direct_report:read'],
      });
      const rows = await client.query(
        `SELECT ad.*, s.name AS shift_name, l.timezone
         FROM attendance_days ad
         JOIN employees e ON e.id = ad.employee_id
         JOIN locations l ON l.id = e.location_id
         LEFT JOIN shifts s ON s.id = ad.shift_id
         WHERE ad.employee_id = $1
           AND ($2::text IS NULL OR to_char(ad.work_date, 'YYYY-MM') = $2)
         ORDER BY ad.work_date DESC
         LIMIT $3 OFFSET $4`,
        [targetEmployeeId, month, limit, offset]
      );
      res.json({
        items: rows.rows,
        nextCursor: rows.rows.length === limit ? String(offset + limit) : null,
      });
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

attendanceRouter.get('/corrections', requireRoute('attendance.corrections.list'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'self';
    const limit = Math.min(Number(req.query.limit ?? 50), 100);
    const offset = Math.max(Number(req.query.cursor ?? 0), 0);
    const pool = getPool();

    let whereClause = 'ac.employee_id = $1';
    if (scope === 'team' && actor.permissions.has('attendance:direct_report:read')) {
      whereClause = 'e.manager_id = $1';
    } else if (scope === 'all' && actor.permissions.has('attendance:all:read')) {
      whereClause = 'TRUE';
    }

    const rows = await pool.query(
      `SELECT ac.*, e.employee_code, e.first_name || ' ' || e.last_name AS employee_name
       FROM attendance_corrections ac
       JOIN employees e ON e.id = ac.employee_id
       WHERE ${whereClause}
       ORDER BY ac.created_at DESC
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

const createCorrSchema = z.object({
  work_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  requested_type: z.enum(['IN', 'OUT', 'BOTH']),
  requested_in_at: z.string().datetime().nullable().optional(),
  requested_out_at: z.string().datetime().nullable().optional(),
  reason: z.string().min(5).max(500),
});

attendanceRouter.post('/corrections', requireRoute('attendance.corrections.create'), async (req, res, next) => {
  try {
    const body = createCorrSchema.parse(req.body);
    validateCorrectionTimes(body.requested_type, body.requested_in_at, body.requested_out_at);
    await assertPeriodOpenForDate(body.work_date);

    const actor = req.actor!;
    const created = await withTransaction(async (client) => {
      // Flag HR review if an existing day has missing_out_flag or correction is > 7 days old
      const dayRes = await client.query<{ missing_out_flag: boolean }>(
        'SELECT missing_out_flag FROM attendance_days WHERE employee_id = $1 AND work_date = $2',
        [actor.employeeId, body.work_date]
      );
      const requiresHr = Boolean(dayRes.rows[0]?.missing_out_flag);

      const r = await client.query(
        `INSERT INTO attendance_corrections (
           employee_id, work_date, requested_type, requested_in_at, requested_out_at, reason, requires_hr, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING_MANAGER') RETURNING *`,
        [
          actor.employeeId,
          body.work_date,
          body.requested_type,
          body.requested_in_at ?? null,
          body.requested_out_at ?? null,
          body.reason,
          requiresHr,
        ]
      );
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'ATTENDANCE_CORRECTION_REQUESTED',
        entityType: 'attendance_correction',
        entityId: r.rows[0].id as string,
        diff: { work_date: body.work_date, requires_hr: requiresHr },
        requestId: actor.requestId,
      });
      return r.rows[0];
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

const decideCorrSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().max(300).nullable().optional(),
});

attendanceRouter.post('/corrections/:id/decide', requireRoute('attendance.corrections.decide'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const body = decideCorrSchema.parse(req.body);
    const result = await decideCorrection(req.actor!, id, body.decision, body.note ?? null);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

import { Router } from 'express';
import { z } from 'zod';
import { getPool, withTransaction } from '../db/pool.js';
import { NotFoundError, ValidationError } from '../lib/errors.js';
import { uuidSchema } from '../lib/ids.js';
import { requireRoute } from '../middleware/auth.js';
import { writeAuditLog } from '../repos/auditRepo.js';

export const departmentsRouter = Router();
export const locationsRouter = Router();
export const shiftsRouter = Router();
export const holidaysRouter = Router();

departmentsRouter.get('/', requireRoute('departments.list'), async (_req, res, next) => {
  try {
    const pool = getPool();
    const rows = await pool.query(
      `SELECT d.id, d.code, d.name, d.parent_id, p.name AS parent_name,
              (SELECT count(*)::int FROM employees e WHERE e.department_id = d.id AND e.status <> 'TERMINATED') AS headcount
       FROM departments d
       LEFT JOIN departments p ON p.id = d.parent_id
       ORDER BY d.code ASC`
    );
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

const createDeptSchema = z.object({
  code: z.string().min(2).max(16).toUpperCase(),
  name: z.string().min(2).max(80),
  parent_id: z.string().uuid().nullable().optional(),
});

departmentsRouter.post('/', requireRoute('departments.create'), async (req, res, next) => {
  try {
    const body = createDeptSchema.parse(req.body);
    const actor = req.actor!;
    const created = await withTransaction(async (client) => {
      const r = await client.query(
        `INSERT INTO departments (code, name, parent_id) VALUES ($1, $2, $3) RETURNING *`,
        [body.code, body.name, body.parent_id ?? null]
      );
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'DEPARTMENT_CREATED',
        entityType: 'department',
        entityId: r.rows[0].id as string,
        diff: body,
        requestId: actor.requestId,
      });
      return r.rows[0];
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

const updateDeptSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  parent_id: z.string().uuid().nullable().optional(),
});

departmentsRouter.patch('/:id', requireRoute('departments.update'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const body = updateDeptSchema.parse(req.body);
    const actor = req.actor!;
    const updated = await withTransaction(async (client) => {
      try {
        const r = await client.query(
          `UPDATE departments
           SET name = COALESCE($2, name),
               parent_id = CASE WHEN $3::boolean THEN $4 ELSE parent_id END
           WHERE id = $1 RETURNING *`,
          [id, body.name ?? null, body.parent_id !== undefined, body.parent_id ?? null]
        );
        if (!r.rows[0]) throw new NotFoundError('Department not found');
        await writeAuditLog(client, {
          actorUserId: actor.userId,
          actorRoles: actor.roles,
          action: 'DEPARTMENT_UPDATED',
          entityType: 'department',
          entityId: id,
          diff: body,
          requestId: actor.requestId,
        });
        return r.rows[0];
      } catch (err) {
        if (err instanceof Error && /cycle|own parent/i.test(err.message)) {
          throw new ValidationError(err.message, 'HIERARCHY_CYCLE');
        }
        throw err;
      }
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

locationsRouter.get('/', requireRoute('locations.list'), async (_req, res, next) => {
  try {
    const pool = getPool();
    const rows = await pool.query('SELECT id, code, name, timezone, country FROM locations ORDER BY code ASC');
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

const createLocSchema = z.object({
  code: z.string().min(2).max(12).toUpperCase(),
  name: z.string().min(2).max(80),
  timezone: z.string().min(3).max(60),
  country: z.string().min(2).max(60),
});

locationsRouter.post('/', requireRoute('locations.create'), async (req, res, next) => {
  try {
    const body = createLocSchema.parse(req.body);
    const pool = getPool();
    const r = await pool.query(
      'INSERT INTO locations (code, name, timezone, country) VALUES ($1, $2, $3, $4) RETURNING *',
      [body.code, body.name, body.timezone, body.country]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

shiftsRouter.get('/', requireRoute('shifts.list'), async (_req, res, next) => {
  try {
    const pool = getPool();
    const rows = await pool.query('SELECT * FROM shifts ORDER BY code ASC');
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

const createShiftSchema = z.object({
  code: z.string().min(2).max(20).toUpperCase(),
  name: z.string().min(2).max(80),
  start_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  end_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  break_minutes: z.number().int().min(0).max(240).default(60),
  crosses_midnight: z.boolean().default(false),
});

shiftsRouter.post('/', requireRoute('shifts.create'), async (req, res, next) => {
  try {
    const body = createShiftSchema.parse(req.body);
    const pool = getPool();
    const r = await pool.query(
      `INSERT INTO shifts (code, name, start_time, end_time, break_minutes, crosses_midnight)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [body.code, body.name, body.start_time, body.end_time, body.break_minutes, body.crosses_midnight]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

const assignShiftSchema = z.object({
  employee_id: z.string().uuid(),
  shift_id: z.string().uuid(),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).default([1, 2, 3, 4, 5]),
});

shiftsRouter.post('/assign', requireRoute('shifts.assign'), async (req, res, next) => {
  try {
    const body = assignShiftSchema.parse(req.body);
    const actor = req.actor!;
    const assigned = await withTransaction(async (client) => {
      const r = await client.query(
        `INSERT INTO shift_assignments (employee_id, shift_id, effective_from, effective_to, weekdays)
         VALUES ($1, $2, $3, $4, $5::smallint[]) RETURNING *`,
        [body.employee_id, body.shift_id, body.effective_from, body.effective_to ?? null, body.weekdays]
      );
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'SHIFT_ASSIGNED',
        entityType: 'shift_assignment',
        entityId: r.rows[0].id as string,
        diff: body,
        requestId: actor.requestId,
      });
      return r.rows[0];
    });
    res.status(201).json(assigned);
  } catch (err) {
    next(err);
  }
});

holidaysRouter.get('/', requireRoute('holidays.list'), async (req, res, next) => {
  try {
    const locationId = typeof req.query.location_id === 'string' && req.query.location_id ? req.query.location_id : null;
    const pool = getPool();
    const rows = await pool.query(
      `SELECT h.*, l.code AS location_code, l.name AS location_name
       FROM holidays h JOIN locations l ON l.id = h.location_id
       WHERE ($1::uuid IS NULL OR h.location_id = $1)
       ORDER BY h.holiday_date ASC`,
      [locationId]
    );
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

const createHolidaySchema = z.object({
  location_id: z.string().uuid(),
  holiday_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  name: z.string().min(2).max(80),
  is_paid: z.boolean().default(true),
});

holidaysRouter.post('/', requireRoute('holidays.create'), async (req, res, next) => {
  try {
    const body = createHolidaySchema.parse(req.body);
    const pool = getPool();
    const r = await pool.query(
      `INSERT INTO holidays (location_id, holiday_date, name, is_paid)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [body.location_id, body.holiday_date, body.name, body.is_paid]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

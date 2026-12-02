import argon2 from 'argon2';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { getPool, withTransaction } from '../db/pool.js';
import { canTransition, EMPLOYEE_TRANSITIONS, type EmployeeStatus } from '../domain/stateMachines.js';
import { ConflictError, NotFoundError, ValidationError } from '../lib/errors.js';
import { uuidSchema } from '../lib/ids.js';
import { requireRoute } from '../middleware/auth.js';
import { writeAuditLog } from '../repos/auditRepo.js';
import { serializeDirectoryEmployee, type RawEmployeeRow } from '../security/dtos.js';
import { assertCanAccessEmployee } from '../security/policy.js';

export const employeesRouter = Router();

employeesRouter.get('/', requireRoute('employees.list'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const limit = Math.min(Number(req.query.limit ?? 25), 100);
    const offset = Math.max(Number(req.query.cursor ?? 0), 0);
    const search = typeof req.query.q === 'string' && req.query.q.trim() ? req.query.q.trim().toLowerCase() : null;
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
    const departmentId =
      typeof req.query.department_id === 'string' && req.query.department_id ? uuidSchema.parse(req.query.department_id) : null;
    const directReportsOnly = req.query.direct_reports === 'true';

    const pool = getPool();
    const rows = await pool.query<RawEmployeeRow>(
      `SELECT e.*, d.name AS department_name, l.name AS location_name, l.timezone AS location_timezone,
              m.first_name || ' ' || m.last_name AS manager_name,
              p.dob::text, p.personal_phone, p.address, p.bank_account_ref
       FROM employees e
       JOIN departments d ON d.id = e.department_id
       JOIN locations l ON l.id = e.location_id
       LEFT JOIN employees m ON m.id = e.manager_id
       LEFT JOIN employee_private p ON p.employee_id = e.id
       WHERE ($1::text IS NULL OR lower(e.first_name || ' ' || e.last_name || ' ' || e.email || ' ' || e.employee_code) LIKE '%' || $1 || '%')
         AND ($2::text IS NULL OR e.status = $2)
         AND ($3::uuid IS NULL OR e.department_id = $3)
         AND ($4::boolean = FALSE OR e.manager_id = $5)
       ORDER BY e.employee_code ASC
       LIMIT $6 OFFSET $7`,
      [search, status, departmentId, directReportsOnly, actor.employeeId, limit, offset]
    );

    res.json({
      items: rows.rows.map((r) => serializeDirectoryEmployee(r, actor)),
      nextCursor: rows.rows.length === limit ? String(offset + limit) : null,
    });
  } catch (err) {
    next(err);
  }
});

employeesRouter.get('/:id', requireRoute('employees.get'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const actor = req.actor!;
    const pool = getPool();
    const client = await pool.connect();
    try {
      await assertCanAccessEmployee(client, actor, id, {
        allowAllWith: ['employee:all:read', 'salary:read'],
        allowDirectReportWith: ['employee:direct_report:read'],
      });
      const r = await client.query<RawEmployeeRow>(
        `SELECT e.*, d.name AS department_name, l.name AS location_name, l.timezone AS location_timezone,
                m.first_name || ' ' || m.last_name AS manager_name,
                p.dob::text, p.personal_phone, p.address, p.bank_account_ref
         FROM employees e
         JOIN departments d ON d.id = e.department_id
         JOIN locations l ON l.id = e.location_id
         LEFT JOIN employees m ON m.id = e.manager_id
         LEFT JOIN employee_private p ON p.employee_id = e.id
         WHERE e.id = $1`,
        [id]
      );
      if (!r.rows[0]) throw new NotFoundError('Employee not found');
      res.json(serializeDirectoryEmployee(r.rows[0], actor));
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

const createEmpSchema = z.object({
  employee_code: z.string().min(3).max(20).toUpperCase(),
  first_name: z.string().min(1).max(60),
  last_name: z.string().min(1).max(60),
  email: z.string().email(),
  job_title: z.string().min(2).max(100),
  manager_id: z.string().uuid().nullable().optional(),
  department_id: z.string().uuid(),
  location_id: z.string().uuid(),
  hire_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  bank_account_ref: z.string().min(4).max(60).optional(),
});

employeesRouter.post('/', requireRoute('employees.create'), async (req, res, next) => {
  try {
    const body = createEmpSchema.parse(req.body);
    const actor = req.actor!;
    const passwordHash = await argon2.hash(config.demoUserPassword, { type: argon2.argon2id });

    const created = await withTransaction(async (client) => {
      const uRes = await client.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, is_active) VALUES ($1, $2, TRUE) RETURNING id`,
        [body.email.toLowerCase(), passwordHash]
      );
      const userId = uRes.rows[0].id;
      await client.query(`INSERT INTO user_roles (user_id, role) VALUES ($1, 'employee')`, [userId]);

      const eRes = await client.query<RawEmployeeRow>(
        `INSERT INTO employees (
           user_id, employee_code, first_name, last_name, email, job_title,
           status, manager_id, department_id, location_id, hire_date
         ) VALUES ($1, $2, $3, $4, $5, $6, 'ONBOARDING', $7, $8, $9, $10) RETURNING *`,
        [
          userId,
          body.employee_code,
          body.first_name,
          body.last_name,
          body.email.toLowerCase(),
          body.job_title,
          body.manager_id ?? null,
          body.department_id,
          body.location_id,
          body.hire_date,
        ]
      );
      const emp = eRes.rows[0];

      await client.query(
        `INSERT INTO employee_private (employee_id, bank_account_ref) VALUES ($1, $2)`,
        [emp.id, body.bank_account_ref ?? `BANK-SYNTH-${body.employee_code}`]
      );

      // Instantiate onboarding checklist from templates
      await client.query(
        `INSERT INTO onboarding_tasks (employee_id, template_id, title, task_kind, is_mandatory, status)
         SELECT $1, id, title, task_kind, is_mandatory, 'PENDING'
         FROM onboarding_templates WHERE task_kind = 'ONBOARDING' ORDER BY sort_order ASC`,
        [emp.id]
      );

      // Initialize leave balances for all leave types
      await client.query(
        `INSERT INTO leave_balances (employee_id, leave_type_id, balance_days, accrued_total, used_total)
         SELECT $1, id, 0, 0, 0 FROM leave_types`,
        [emp.id]
      );

      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'EMPLOYEE_CREATED',
        entityType: 'employee',
        entityId: emp.id,
        diff: { employee_code: body.employee_code, status: 'ONBOARDING' },
        requestId: actor.requestId,
      });
      return emp;
    });

    res.status(201).json(serializeDirectoryEmployee(created, actor));
  } catch (err) {
    next(err);
  }
});

const updateEmpSchema = z.object({
  job_title: z.string().min(2).max(100).optional(),
  manager_id: z.string().uuid().nullable().optional(),
  department_id: z.string().uuid().optional(),
  location_id: z.string().uuid().optional(),
  last_working_day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

employeesRouter.patch('/:id', requireRoute('employees.update'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const body = updateEmpSchema.parse(req.body);
    const actor = req.actor!;

    const updated = await withTransaction(async (client) => {
      const prevRes = await client.query<{ manager_id: string | null; department_id: string; job_title: string }>(
        'SELECT manager_id, department_id, job_title FROM employees WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (!prevRes.rows[0]) throw new NotFoundError('Employee not found');

      try {
        const r = await client.query<RawEmployeeRow>(
          `UPDATE employees
           SET job_title = COALESCE($2, job_title),
               manager_id = CASE WHEN $3::boolean THEN $4 ELSE manager_id END,
               department_id = COALESCE($5, department_id),
               location_id = COALESCE($6, location_id),
               last_working_day = CASE WHEN $7::boolean THEN $8::date ELSE last_working_day END,
               updated_at = now()
           WHERE id = $1 RETURNING *`,
          [
            id,
            body.job_title ?? null,
            body.manager_id !== undefined,
            body.manager_id ?? null,
            body.department_id ?? null,
            body.location_id ?? null,
            body.last_working_day !== undefined,
            body.last_working_day ?? null,
          ]
        );
        await writeAuditLog(client, {
          actorUserId: actor.userId,
          actorRoles: actor.roles,
          action: body.manager_id !== undefined ? 'EMPLOYEE_MANAGER_CHANGED' : 'EMPLOYEE_UPDATED',
          entityType: 'employee',
          entityId: id,
          diff: { previous: prevRes.rows[0], changes: body },
          requestId: actor.requestId,
        });
        return r.rows[0];
      } catch (err) {
        if (err instanceof Error && /cycle|report to themselves/i.test(err.message)) {
          throw new ValidationError(err.message, 'MANAGER_CYCLE');
        }
        throw err;
      }
    });

    res.json(serializeDirectoryEmployee(updated, actor));
  } catch (err) {
    next(err);
  }
});

const transitionSchema = z.object({
  target_status: z.enum(['ONBOARDING', 'ACTIVE', 'ON_NOTICE', 'TERMINATED']),
  last_working_day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

employeesRouter.post('/:id/transition', requireRoute('employees.transition'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const body = transitionSchema.parse(req.body);
    const actor = req.actor!;

    const result = await withTransaction(async (client) => {
      const empRes = await client.query<RawEmployeeRow & { user_id: string }>(
        'SELECT * FROM employees WHERE id = $1 FOR UPDATE',
        [id]
      );
      const emp = empRes.rows[0];
      if (!emp) throw new NotFoundError('Employee not found');

      const currentStatus = emp.status as EmployeeStatus;
      if (!canTransition(EMPLOYEE_TRANSITIONS, currentStatus, body.target_status)) {
        throw new ConflictError(`Invalid lifecycle transition ${currentStatus} -> ${body.target_status}`, 'INVALID_TRANSITION');
      }

      if (body.target_status === 'ACTIVE') {
        const pendingMand = await client.query<{ cnt: string }>(
          `SELECT count(*)::text AS cnt FROM onboarding_tasks
           WHERE employee_id = $1 AND task_kind = 'ONBOARDING' AND is_mandatory = TRUE AND status <> 'COMPLETED'`,
          [id]
        );
        if (Number(pendingMand.rows[0].cnt) > 0) {
          throw new ValidationError('Mandatory onboarding tasks must be completed before activation', 'PREREQUISITE_FAILED');
        }
        if (!emp.manager_id) {
          throw new ValidationError('Reporting manager must be assigned before activation', 'PREREQUISITE_FAILED');
        }
        const shiftCheck = await client.query<{ cnt: string }>(
          'SELECT count(*)::text AS cnt FROM shift_assignments WHERE employee_id = $1',
          [id]
        );
        if (Number(shiftCheck.rows[0].cnt) === 0) {
          throw new ValidationError('Shift assignment must be set before activation', 'PREREQUISITE_FAILED');
        }
        const salCheck = await client.query<{ cnt: string }>(
          'SELECT count(*)::text AS cnt FROM employee_salary WHERE employee_id = $1',
          [id]
        );
        if (Number(salCheck.rows[0].cnt) === 0) {
          throw new ValidationError('Salary structure must be set before activation', 'PREREQUISITE_FAILED');
        }
      }

      if (body.target_status === 'ON_NOTICE') {
        if (!body.last_working_day && !emp.last_working_day) {
          throw new ValidationError('last_working_day is required for ON_NOTICE offboarding', 'PREREQUISITE_FAILED');
        }
        const existingExit = await client.query<{ cnt: string }>(
          `SELECT count(*)::text AS cnt FROM onboarding_tasks WHERE employee_id = $1 AND task_kind = 'EXIT'`,
          [id]
        );
        if (Number(existingExit.rows[0].cnt) === 0) {
          await client.query(
            `INSERT INTO onboarding_tasks (employee_id, template_id, title, task_kind, is_mandatory, status)
             SELECT $1, id, title, task_kind, is_mandatory, 'PENDING'
             FROM onboarding_templates WHERE task_kind = 'EXIT' ORDER BY sort_order ASC`,
            [id]
          );
        }
      }

      const lwd = body.last_working_day ?? emp.last_working_day;
      const upd = await client.query<RawEmployeeRow>(
        `UPDATE employees SET status = $2, last_working_day = COALESCE($3::date, last_working_day), updated_at = now()
         WHERE id = $1 RETURNING *`,
        [id, body.target_status, lwd]
      );

      if (body.target_status === 'TERMINATED') {
        await client.query('UPDATE users SET is_active = FALSE, token_version = token_version + 1 WHERE id = $1', [
          emp.user_id,
        ]);
        await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [
          emp.user_id,
        ]);
      }

      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'EMPLOYEE_LIFECYCLE_TRANSITION',
        entityType: 'employee',
        entityId: id,
        diff: { from: currentStatus, to: body.target_status, last_working_day: lwd },
        requestId: actor.requestId,
      });

      return upd.rows[0];
    });

    res.json(serializeDirectoryEmployee(result, actor));
  } catch (err) {
    next(err);
  }
});

employeesRouter.get('/:id/onboarding', requireRoute('employees.onboarding.list'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const actor = req.actor!;
    const pool = getPool();
    const client = await pool.connect();
    try {
      await assertCanAccessEmployee(client, actor, id, { allowAllWith: ['employee:all:read'] });
      const rows = await client.query(
        'SELECT * FROM onboarding_tasks WHERE employee_id = $1 ORDER BY task_kind ASC, created_at ASC',
        [id]
      );
      res.json({ items: rows.rows });
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

employeesRouter.post('/:id/onboarding/:taskId/complete', requireRoute('employees.onboarding.complete'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const taskId = uuidSchema.parse(req.params.taskId);
    const actor = req.actor!;
    const updated = await withTransaction(async (client) => {
      const r = await client.query(
        `UPDATE onboarding_tasks
         SET status = 'COMPLETED', completed_by = $3, completed_at = now()
         WHERE id = $1 AND employee_id = $2 RETURNING *`,
        [taskId, id, actor.userId]
      );
      if (!r.rows[0]) throw new NotFoundError('Onboarding task not found');
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'ONBOARDING_TASK_COMPLETED',
        entityType: 'onboarding_task',
        entityId: taskId,
        diff: { employee_id: id },
        requestId: actor.requestId,
      });
      return r.rows[0];
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

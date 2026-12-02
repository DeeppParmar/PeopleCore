import { Router } from 'express';
import { z } from 'zod';
import { getPool, withTransaction } from '../db/pool.js';
import { NotFoundError } from '../lib/errors.js';
import { uuidSchema } from '../lib/ids.js';
import { formatMoney } from '../lib/money.js';
import { requireRoute } from '../middleware/auth.js';
import { writeAccessAuditLog, writeAuditLog, writeSalaryAuditLog } from '../repos/auditRepo.js';

export const salaryRouter = Router();

salaryRouter.get('/components', requireRoute('salary.components.list'), async (_req, res, next) => {
  try {
    const pool = getPool();
    const rows = await pool.query('SELECT * FROM salary_components ORDER BY component_type ASC, code ASC');
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

const createCompSchema = z.object({
  code: z.string().min(2).max(24).toUpperCase(),
  name: z.string().min(2).max(80),
  component_type: z.enum(['EARNING', 'ALLOWANCE', 'DEDUCTION']),
  calc_mode: z.enum(['FIXED', 'PERCENT_OF_BASIC', 'PERCENT_OF_GROSS']),
  default_amount: z.string().regex(/^\d+(\.\d{1,2})?$/),
  cap_amount: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable().optional(),
  is_taxable: z.boolean().default(true),
});

salaryRouter.post('/components', requireRoute('salary.components.create'), async (req, res, next) => {
  try {
    const body = createCompSchema.parse(req.body);
    const actor = req.actor!;
    const created = await withTransaction(async (client) => {
      const r = await client.query(
        `INSERT INTO salary_components (code, name, component_type, calc_mode, default_amount, cap_amount, is_taxable)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          body.code,
          body.name,
          body.component_type,
          body.calc_mode,
          formatMoney(body.default_amount),
          body.cap_amount ? formatMoney(body.cap_amount) : null,
          body.is_taxable,
        ]
      );
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'SALARY_COMPONENT_CREATED',
        entityType: 'salary_component',
        entityId: r.rows[0].id as string,
        diff: { code: body.code, component_type: body.component_type },
        requestId: actor.requestId,
      });
      return r.rows[0];
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

salaryRouter.get('/employees/:employeeId', requireRoute('salary.employee.get'), async (req, res, next) => {
  try {
    const employeeId = uuidSchema.parse(req.params.employeeId);
    const actor = req.actor!;
    const pool = getPool();

    const empCheck = await pool.query('SELECT id FROM employees WHERE id = $1', [employeeId]);
    if (!empCheck.rows[0]) throw new NotFoundError('Employee not found');

    const structures = await pool.query(
      `SELECT es.id, es.employee_id, es.effective_from::text, es.effective_to::text,
              es.base_salary::text, es.currency, es.created_at
       FROM employee_salary es
       WHERE es.employee_id = $1
       ORDER BY es.effective_from DESC`,
      [employeeId]
    );

    const items = [];
    for (const st of structures.rows) {
      const comps = await pool.query(
        `SELECT esc.component_id, sc.code, sc.name, sc.component_type, sc.calc_mode,
                esc.amount_or_percent::text, sc.cap_amount::text
         FROM employee_salary_components esc
         JOIN salary_components sc ON sc.id = esc.component_id
         WHERE esc.employee_salary_id = $1
         ORDER BY sc.code ASC`,
        [st.id]
      );
      items.push({ ...st, components: comps.rows });
    }

    const history = await pool.query(
      `SELECT id, effective_from::text, base_salary::text, components_json, reason, created_at
       FROM salary_history WHERE employee_id = $1 ORDER BY created_at DESC`,
      [employeeId]
    );

    const client = await pool.connect();
    try {
      await writeAccessAuditLog(client, actor, {
        resourceType: 'salary',
        resourceId: employeeId,
        employeeId,
        action: 'VIEW_EMPLOYEE_SALARY',
      });
    } finally {
      client.release();
    }

    res.json({ employee_id: employeeId, structures: items, history: history.rows });
  } catch (err) {
    next(err);
  }
});

const setSalarySchema = z.object({
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  base_salary: z.string().regex(/^\d+(\.\d{1,2})?$/),
  reason: z.string().min(2).max(200).default('Salary structure update'),
  components: z
    .array(
      z.object({
        component_id: z.string().uuid(),
        amount_or_percent: z.string().regex(/^\d+(\.\d{1,2})?$/),
      })
    )
    .default([]),
});

salaryRouter.post('/employees/:employeeId', requireRoute('salary.employee.set'), async (req, res, next) => {
  try {
    const employeeId = uuidSchema.parse(req.params.employeeId);
    const body = setSalarySchema.parse(req.body);
    const actor = req.actor!;

    const created = await withTransaction(async (client) => {
      const empCheck = await client.query('SELECT id FROM employees WHERE id = $1 FOR UPDATE', [employeeId]);
      if (!empCheck.rows[0]) throw new NotFoundError('Employee not found');

      // Close previous open-ended salary structure one day prior to effective_from
      await client.query(
        `UPDATE employee_salary
         SET effective_to = ($2::date - interval '1 day')::date
         WHERE employee_id = $1 AND effective_to IS NULL AND effective_from < $2::date`,
        [employeeId, body.effective_from]
      );

      const salRes = await client.query<{ id: string }>(
        `INSERT INTO employee_salary (employee_id, effective_from, base_salary, currency, created_by)
         VALUES ($1, $2, $3, 'USD', $4) RETURNING *`,
        [employeeId, body.effective_from, formatMoney(body.base_salary), actor.userId]
      );
      const salId = salRes.rows[0].id;

      for (const c of body.components) {
        await client.query(
          `INSERT INTO employee_salary_components (employee_salary_id, component_id, amount_or_percent)
           VALUES ($1, $2, $3)`,
          [salId, c.component_id, formatMoney(c.amount_or_percent)]
        );
      }

      await client.query(
        `INSERT INTO salary_history (employee_id, employee_salary_id, effective_from, base_salary, components_json, changed_by, reason)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
        [
          employeeId,
          salId,
          body.effective_from,
          formatMoney(body.base_salary),
          JSON.stringify(body.components),
          actor.userId,
          body.reason,
        ]
      );

      // Audit ONLY { field, changed: true }, NEVER salary amounts
      await writeSalaryAuditLog(client, actor, employeeId, ['effective_from', 'base_salary', 'components']);
      return salRes.rows[0];
    });

    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

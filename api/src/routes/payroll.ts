import { Router } from 'express';
import { z } from 'zod';
import { getPool, withTransaction } from '../db/pool.js';
import { ConflictError, NotFoundError } from '../lib/errors.js';
import { uuidSchema } from '../lib/ids.js';
import { formatMoney } from '../lib/money.js';
import { requireRoute } from '../middleware/auth.js';
import { runWithIdempotency } from '../middleware/idempotency.js';
import { writeAuditLog } from '../repos/auditRepo.js';
import {
  approvePayrollRun,
  calculatePayrollRun,
  createOrGetPayrollRun,
  finalizePayrollRun,
  lockPayrollPeriod,
  verifyPayrollRun,
} from '../services/payrollService.js';

export const payrollRouter = Router();

payrollRouter.get('/rule-sets', requireRoute('payroll.rulesets.list'), async (_req, res, next) => {
  try {
    const pool = getPool();
    const rows = await pool.query('SELECT * FROM payroll_rule_sets ORDER BY version DESC');
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

const createRuleSetSchema = z.object({
  version: z.number().int().min(1),
  name: z.string().min(3).max(100),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  working_days_basis: z.enum(['CALENDAR_DAYS', 'WEEKDAYS_IN_MONTH', 'FIXED_30']),
  overtime_weekday_mult: z.string().regex(/^\d+(\.\d{1,2})?$/).default('1.50'),
  overtime_rest_mult: z.string().regex(/^\d+(\.\d{1,2})?$/).default('2.00'),
  overtime_holiday_mult: z.string().regex(/^\d+(\.\d{1,2})?$/).default('2.50'),
  max_overtime_hours_month: z.string().regex(/^\d+(\.\d{1,2})?$/).default('40.00'),
  tax_slabs_json: z.array(
    z.object({
      min_amount: z.string(),
      max_amount: z.string().nullable(),
      rate_percent: z.string(),
    })
  ),
});

payrollRouter.post('/rule-sets', requireRoute('payroll.rulesets.create'), async (req, res, next) => {
  try {
    const body = createRuleSetSchema.parse(req.body);
    const pool = getPool();
    const r = await pool.query(
      `INSERT INTO payroll_rule_sets (
         version, name, effective_from, working_days_basis,
         overtime_weekday_mult, overtime_rest_mult, overtime_holiday_mult,
         max_overtime_hours_month, tax_slabs_json
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) RETURNING *`,
      [
        body.version,
        body.name,
        body.effective_from,
        body.working_days_basis,
        body.overtime_weekday_mult,
        body.overtime_rest_mult,
        body.overtime_holiday_mult,
        body.max_overtime_hours_month,
        JSON.stringify(body.tax_slabs_json),
      ]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/periods', requireRoute('payroll.periods.list'), async (_req, res, next) => {
  try {
    const pool = getPool();
    const rows = await pool.query('SELECT * FROM payroll_periods ORDER BY period_start DESC');
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

const createPeriodSchema = z.object({
  code: z.string().regex(/^\d{4}-\d{2}$/),
  period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

payrollRouter.post('/periods', requireRoute('payroll.periods.create'), async (req, res, next) => {
  try {
    const body = createPeriodSchema.parse(req.body);
    const pool = getPool();
    const r = await pool.query(
      `INSERT INTO payroll_periods (code, period_start, period_end, status) VALUES ($1, $2, $3, 'OPEN') RETURNING *`,
      [body.code, body.period_start, body.period_end]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

payrollRouter.post('/periods/:id/lock', requireRoute('payroll.periods.lock'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const locked = await lockPayrollPeriod(req.actor!, id);
    res.json(locked);
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/runs', requireRoute('payroll.runs.list'), async (req, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 25), 100);
    const offset = Math.max(Number(req.query.cursor ?? 0), 0);
    const pool = getPool();
    const rows = await pool.query(
      `SELECT pr.id, pr.period_id, pp.code AS period_code, pp.period_start, pp.period_end,
              pr.rule_set_id, pr.status, pr.snapshot_hash, pr.calc_hash,
              pr.total_gross::text, pr.total_deductions::text, pr.total_net::text,
              pr.employee_count, pr.created_by, pr.calculated_by, pr.approved_by,
              pr.finalized_by, pr.exported_by, pr.created_at, pr.calculated_at, pr.approved_at, pr.finalized_at, pr.exported_at
       FROM payroll_runs pr
       JOIN payroll_periods pp ON pp.id = pr.period_id
       ORDER BY pp.period_start DESC, pr.created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    res.json({
      items: rows.rows,
      nextCursor: rows.rows.length === limit ? String(offset + limit) : null,
    });
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/runs/:id', requireRoute('payroll.runs.get'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const pool = getPool();
    const runRes = await pool.query(
      `SELECT pr.*, pp.code AS period_code, pp.period_start, pp.period_end
       FROM payroll_runs pr JOIN payroll_periods pp ON pp.id = pr.period_id
       WHERE pr.id = $1`,
      [id]
    );
    if (!runRes.rows[0]) throw new NotFoundError('Payroll run not found');

    const entriesRes = await pool.query(
      `SELECT pe.*, e.employee_code, e.first_name || ' ' || e.last_name AS employee_name
       FROM payroll_entries pe
       JOIN employees e ON e.id = pe.employee_id
       WHERE pe.run_id = $1
       ORDER BY pe.variance_flag DESC, e.employee_code ASC`,
      [id]
    );

    const batchRes = await pool.query('SELECT * FROM bank_export_batches WHERE run_id = $1', [id]);
    res.json({
      run: runRes.rows[0],
      entries: entriesRes.rows,
      bankExport: batchRes.rows[0] ?? null,
    });
  } catch (err) {
    next(err);
  }
});

const createRunSchema = z.object({
  period_id: z.string().uuid(),
  rule_set_id: z.string().uuid().optional(),
});

payrollRouter.post('/runs', requireRoute('payroll.runs.create'), async (req, res, next) => {
  try {
    const body = createRunSchema.parse(req.body);
    await runWithIdempotency(req, res, `payroll:run:create:${body.period_id}`, body, async () => {
      const { run, created } = await createOrGetPayrollRun(req.actor!, body.period_id, body.rule_set_id);
      return { status: created ? 201 : 200, body: run };
    });
  } catch (err) {
    next(err);
  }
});

payrollRouter.post('/runs/:id/calculate', requireRoute('payroll.runs.calculate'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const run = await calculatePayrollRun(req.actor!, id);
    res.json(run);
  } catch (err) {
    next(err);
  }
});

payrollRouter.post('/runs/:id/approve', requireRoute('payroll.runs.approve'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const run = await approvePayrollRun(req.actor!, id);
    res.json(run);
  } catch (err) {
    next(err);
  }
});

payrollRouter.post('/runs/:id/finalize', requireRoute('payroll.runs.finalize'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    await runWithIdempotency(req, res, `payroll:run:finalize:${id}`, { id }, async () => {
      const run = await finalizePayrollRun(req.actor!, id);
      return { status: 200, body: run };
    });
  } catch (err) {
    next(err);
  }
});

payrollRouter.post('/runs/:id/cancel', requireRoute('payroll.runs.cancel'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const actor = req.actor!;
    const cancelled = await withTransaction(async (client) => {
      const r = await client.query<{ status: string }>('SELECT status FROM payroll_runs WHERE id = $1 FOR UPDATE', [id]);
      if (!r.rows[0]) throw new NotFoundError('Payroll run not found');
      if (['FINALIZED', 'EXPORTED', 'CANCELLED'].includes(r.rows[0].status)) {
        throw new ConflictError(`Cannot cancel payroll run in status ${r.rows[0].status}`, 'CANNOT_CANCEL_FINALIZED');
      }
      const upd = await client.query(
        `UPDATE payroll_runs SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1 RETURNING *`,
        [id]
      );
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'PAYROLL_RUN_CANCELLED',
        entityType: 'payroll_run',
        entityId: id,
        requestId: actor.requestId,
      });
      return upd.rows[0];
    });
    res.json(cancelled);
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/runs/:id/verify', requireRoute('payroll.runs.verify'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const result = await verifyPayrollRun(id, req.requestId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/adjustments', requireRoute('payroll.adjustments.list'), async (_req, res, next) => {
  try {
    const pool = getPool();
    const rows = await pool.query(
      `SELECT pa.*, e.employee_code, e.first_name || ' ' || e.last_name AS employee_name,
              pp.code AS target_period_code
       FROM payroll_adjustments pa
       JOIN employees e ON e.id = pa.employee_id
       JOIN payroll_periods pp ON pp.id = pa.target_period_id
       ORDER BY pa.created_at DESC`
    );
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

const createAdjSchema = z.object({
  employee_id: z.string().uuid(),
  target_period_id: z.string().uuid(),
  source_payslip_id: z.string().uuid().nullable().optional(),
  amount: z.string().regex(/^-?\d+(\.\d{1,2})?$/),
  reason: z.string().min(3).max(300),
});

payrollRouter.post('/adjustments', requireRoute('payroll.adjustments.create'), async (req, res, next) => {
  try {
    const body = createAdjSchema.parse(req.body);
    const actor = req.actor!;
    const created = await withTransaction(async (client) => {
      const pRes = await client.query<{ status: string }>('SELECT status FROM payroll_periods WHERE id = $1', [
        body.target_period_id,
      ]);
      if (!pRes.rows[0]) throw new NotFoundError('Target period not found');
      if (pRes.rows[0].status === 'CLOSED') {
        throw new ConflictError('Cannot attach adjustment to a CLOSED period', 'PERIOD_CLOSED');
      }
      const r = await client.query(
        `INSERT INTO payroll_adjustments (employee_id, target_period_id, source_payslip_id, amount, reason, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [
          body.employee_id,
          body.target_period_id,
          body.source_payslip_id ?? null,
          formatMoney(body.amount),
          body.reason,
          actor.userId,
        ]
      );
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'PAYROLL_ADJUSTMENT_CREATED',
        entityType: 'payroll_adjustment',
        entityId: r.rows[0].id as string,
        diff: { employee_id: body.employee_id, target_period_id: body.target_period_id },
        requestId: actor.requestId,
      });
      return r.rows[0];
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

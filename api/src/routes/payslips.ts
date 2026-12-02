import { Router } from 'express';
import { getPool } from '../db/pool.js';
import { NotFoundError } from '../lib/errors.js';
import { uuidSchema } from '../lib/ids.js';
import { requireRoute } from '../middleware/auth.js';
import { writeAccessAuditLog } from '../repos/auditRepo.js';

export const payslipsRouter = Router();

payslipsRouter.get('/', requireRoute('payslips.list'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const canSeeAll = actor.permissions.has('payslip:all:read');
    const empFilter =
      canSeeAll && typeof req.query.employee_id === 'string' && req.query.employee_id
        ? uuidSchema.parse(req.query.employee_id)
        : null;
    const limit = Math.min(Number(req.query.limit ?? 25), 100);
    const offset = Math.max(Number(req.query.cursor ?? 0), 0);

    const pool = getPool();
    const rows = await pool.query(
      `SELECT ps.id, ps.period_id, ps.run_id, ps.employee_id, ps.payslip_number,
              ps.gross_pay::text, ps.total_deductions::text, ps.net_pay::text, ps.issued_at,
              pp.code AS period_code, e.employee_code, e.first_name || ' ' || e.last_name AS employee_name
       FROM payslips ps
       JOIN payroll_periods pp ON pp.id = ps.period_id
       JOIN employees e ON e.id = ps.employee_id
       WHERE ps.voided_at IS NULL
         AND ($1::boolean = TRUE OR ps.employee_id = $2)
         AND ($3::uuid IS NULL OR ps.employee_id = $3)
       ORDER BY pp.period_start DESC, e.employee_code ASC
       LIMIT $4 OFFSET $5`,
      [canSeeAll, actor.employeeId, empFilter, limit, offset]
    );
    res.json({
      items: rows.rows,
      nextCursor: rows.rows.length === limit ? String(offset + limit) : null,
    });
  } catch (err) {
    next(err);
  }
});

payslipsRouter.get('/:id', requireRoute('payslips.get'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const actor = req.actor!;
    const canSeeAll = actor.permissions.has('payslip:all:read');

    const pool = getPool();
    const client = await pool.connect();
    try {
      const r = await client.query<{ id: string; employee_id: string }>(
        `SELECT ps.*, pp.code AS period_code, pp.period_start, pp.period_end
         FROM payslips ps JOIN payroll_periods pp ON pp.id = ps.period_id
         WHERE ps.id = $1 AND ps.voided_at IS NULL`,
        [id]
      );
      const slip = r.rows[0];
      if (!slip || (!canSeeAll && slip.employee_id !== actor.employeeId)) {
        throw new NotFoundError('Payslip not found');
      }

      await writeAccessAuditLog(client, actor, {
        resourceType: 'payslip',
        resourceId: id,
        employeeId: slip.employee_id,
        action: 'VIEW_PAYSLIP',
      });

      res.json(slip);
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

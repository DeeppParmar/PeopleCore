import { Router } from 'express';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { UpstreamError } from '../lib/errors.js';
import { requireRoute } from '../middleware/auth.js';

export const analyticsRouter = Router();

/**
 * Aggregates anonymized, role-scoped rows (NO salary data, NO employee names/emails)
 * and forwards them to stateless py/analytics.
 */
analyticsRouter.get('/overview', requireRoute('analytics.overview'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const isOrgWide = actor.permissions.has('analytics:org:read');
    const asOf =
      typeof req.query.as_of === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.as_of)
        ? req.query.as_of
        : new Date().toISOString().slice(0, 10);

    const pool = getPool();
    const scopeFilter = isOrgWide ? 'TRUE' : 'e.manager_id = $1';
    const params = isOrgWide ? [] : [actor.employeeId];

    const empRows = await pool.query<{
      department_code: string;
      department_name: string;
      location_code: string;
      location_name: string;
      status: string;
      hire_date: string;
      last_working_day: string | null;
    }>(
      `SELECT d.code AS department_code, d.name AS department_name,
              l.code AS location_code, l.name AS location_name,
              e.status, e.hire_date::text, e.last_working_day::text
       FROM employees e
       JOIN departments d ON d.id = e.department_id
       JOIN locations l ON l.id = e.location_id
       WHERE ${scopeFilter}`,
      params
    );

    const attRows = await pool.query<{ month: string; attended_days: number; scheduled_days: number }>(
      `SELECT to_char(ad.work_date, 'YYYY-MM') AS month,
              count(*) FILTER (WHERE ad.status IN ('PRESENT', 'LATE', 'EARLY_OUT'))::int AS attended_days,
              count(*) FILTER (WHERE ad.day_type = 'WEEKDAY')::int AS scheduled_days
       FROM attendance_days ad
       JOIN employees e ON e.id = ad.employee_id
       WHERE ${scopeFilter}
       GROUP BY 1 ORDER BY 1 ASC`,
      params
    );

    const leaveRows = await pool.query<{ month: string; used_days: number; accrued_days: number }>(
      `SELECT to_char(ll.created_at, 'YYYY-MM') AS month,
              COALESCE(sum(-ll.delta_days) FILTER (WHERE ll.reason = 'HOLD'), 0)::float8 AS used_days,
              COALESCE(sum(ll.delta_days) FILTER (WHERE ll.reason = 'ACCRUAL'), 0)::float8 AS accrued_days
       FROM leave_ledger ll
       JOIN employees e ON e.id = ll.employee_id
       WHERE ${scopeFilter}
       GROUP BY 1 ORDER BY 1 ASC`,
      params
    );

    const payload = {
      as_of: asOf,
      scope: isOrgWide ? 'org' : 'team',
      employees: empRows.rows.map((r) => ({
        department_code: r.department_code,
        department_name: r.department_name,
        location_code: r.location_code,
        location_name: r.location_name,
        status: r.status,
        hire_date: String(r.hire_date).slice(0, 10),
        last_working_day: r.last_working_day ? String(r.last_working_day).slice(0, 10) : null,
      })),
      attendance: attRows.rows,
      leave: leaveRows.rows,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const resp = await fetch(`${config.analyticsServiceUrl}/analyze`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-service-token': config.pyServiceToken,
        'x-request-id': req.requestId,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      throw new UpstreamError(`Python analytics service returned ${resp.status}`);
    }
    const data = await resp.json();
    res.json(data);
  } catch (err) {
    next(err);
  }
});

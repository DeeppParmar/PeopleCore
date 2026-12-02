import { DateTime } from 'luxon';
import { config } from '../config.js';
import { getPool, withTransaction } from '../db/pool.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../lib/errors.js';
import { countWorkingDays } from '../lib/time.js';
import { writeAuditLog } from '../repos/auditRepo.js';
import type { AuthActor } from '../security/policy.js';

async function getLeaveThresholdDays(): Promise<number> {
  const pool = getPool();
  const r = await pool.query<{ value_json: { days?: number } }>(
    `SELECT value_json FROM system_config WHERE key = 'hr_leave_threshold_days'`
  );
  return Number(r.rows[0]?.value_json?.days ?? config.hrLeaveThresholdDays);
}

export async function previewLeaveRequest(
  employeeId: string,
  leaveTypeId: string,
  startDate: string,
  endDate: string
): Promise<{
  workingDays: number;
  calendarDays: number;
  excludedDates: string[];
  requiresBalance: boolean;
  currentBalance: string;
  remainingBalance: string;
  requiresHr: boolean;
}> {
  const pool = getPool();
  const empRes = await pool.query<{ location_id: string }>('SELECT location_id FROM employees WHERE id = $1', [
    employeeId,
  ]);
  if (!empRes.rows[0]) throw new NotFoundError('Employee not found');

  const ltRes = await pool.query<{ requires_balance: boolean; hr_approval_threshold_days: number }>(
    'SELECT requires_balance, hr_approval_threshold_days FROM leave_types WHERE id = $1',
    [leaveTypeId]
  );
  if (!ltRes.rows[0]) throw new NotFoundError('Leave type not found');

  const shiftRes = await pool.query<{ weekdays: number[] }>(
    `SELECT weekdays FROM shift_assignments
     WHERE employee_id = $1 AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $2::date)
     ORDER BY effective_from DESC LIMIT 1`,
    [employeeId, startDate]
  );
  const weekdays = shiftRes.rows[0]?.weekdays ?? [1, 2, 3, 4, 5];

  const holRes = await pool.query<{ holiday_date: string }>(
    `SELECT to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date FROM holidays
     WHERE location_id = $1 AND holiday_date BETWEEN $2::date AND $3::date`,
    [empRes.rows[0].location_id, startDate, endDate]
  );
  const holidaySet = new Set(holRes.rows.map((h) => h.holiday_date));

  const calc = countWorkingDays(startDate, endDate, weekdays, holidaySet);
  const balRes = await pool.query<{ balance_days: string }>(
    'SELECT balance_days::text FROM leave_balances WHERE employee_id = $1 AND leave_type_id = $2',
    [employeeId, leaveTypeId]
  );
  const current = Number(balRes.rows[0]?.balance_days ?? 0);
  const remaining = ltRes.rows[0].requires_balance ? current - calc.workingDays : current;
  const globalThreshold = await getLeaveThresholdDays();
  const threshold = Math.min(globalThreshold, ltRes.rows[0].hr_approval_threshold_days);

  return {
    workingDays: calc.workingDays,
    calendarDays: calc.calendarDays,
    excludedDates: calc.excludedDates,
    requiresBalance: ltRes.rows[0].requires_balance,
    currentBalance: current.toFixed(2),
    remainingBalance: remaining.toFixed(2),
    requiresHr: calc.workingDays > threshold,
  };
}

export async function submitLeaveRequest(
  actor: AuthActor,
  input: { leave_type_id: string; start_date: string; end_date: string; reason: string }
): Promise<Record<string, unknown>> {
  const preview = await previewLeaveRequest(actor.employeeId, input.leave_type_id, input.start_date, input.end_date);
  if (preview.workingDays <= 0) {
    throw new ValidationError('Selected date range contains zero working days');
  }

  return withTransaction(async (client) => {
    const empRes = await client.query<{ manager_id: string | null }>('SELECT manager_id FROM employees WHERE id = $1', [
      actor.employeeId,
    ]);
    const hasManager = Boolean(empRes.rows[0]?.manager_id);
    const initialStatus = hasManager ? 'PENDING_MANAGER' : preview.requiresHr ? 'PENDING_HR' : 'PENDING_MANAGER';

    if (preview.requiresBalance) {
      const balRes = await client.query<{ id: string; balance_days: string }>(
        `SELECT id, balance_days::text FROM leave_balances
         WHERE employee_id = $1 AND leave_type_id = $2 FOR UPDATE`,
        [actor.employeeId, input.leave_type_id]
      );
      const currentBal = Number(balRes.rows[0]?.balance_days ?? 0);
      if (currentBal < preview.workingDays) {
        throw new ConflictError(
          `Insufficient leave balance (${currentBal.toFixed(2)} available, ${preview.workingDays.toFixed(2)} requested)`,
          'INSUFFICIENT_LEAVE_BALANCE'
        );
      }
      await client.query(
        `UPDATE leave_balances SET balance_days = balance_days - $3, updated_at = now()
         WHERE employee_id = $1 AND leave_type_id = $2`,
        [actor.employeeId, input.leave_type_id, preview.workingDays.toFixed(2)]
      );
    }

    const reqRes = await client.query<{ id: string }>(
      `INSERT INTO leave_requests (
         employee_id, leave_type_id, start_date, end_date, working_days, reason, status, current_step, requires_hr
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8) RETURNING *`,
      [
        actor.employeeId,
        input.leave_type_id,
        input.start_date,
        input.end_date,
        preview.workingDays.toFixed(2),
        input.reason,
        initialStatus,
        preview.requiresHr,
      ]
    );
    const created = reqRes.rows[0];

    if (preview.requiresBalance) {
      await client.query(
        `INSERT INTO leave_ledger (employee_id, leave_type_id, delta_days, reason, ref_id)
         VALUES ($1, $2, $3, 'HOLD', $4)`,
        [actor.employeeId, input.leave_type_id, (-preview.workingDays).toFixed(2), created.id]
      );
    }

    await writeAuditLog(client, {
      actorUserId: actor.userId,
      actorRoles: actor.roles,
      action: 'LEAVE_REQUEST_SUBMITTED',
      entityType: 'leave_request',
      entityId: created.id,
      diff: { start_date: input.start_date, end_date: input.end_date, working_days: preview.workingDays },
      requestId: actor.requestId,
    });

    return created;
  });
}

export async function decideLeaveRequest(
  actor: AuthActor,
  requestId: string,
  decision: 'APPROVE' | 'REJECT',
  comment: string | null
): Promise<Record<string, unknown>> {
  return withTransaction(async (client) => {
    const lrRes = await client.query<{
      id: string;
      employee_id: string;
      leave_type_id: string;
      start_date: string;
      end_date: string;
      working_days: string;
      status: string;
      current_step: number;
      requires_hr: boolean;
      manager_id: string | null;
      requires_balance: boolean;
      employee_email: string;
      employee_name: string;
      leave_type_name: string;
    }>(
      `SELECT lr.id, lr.employee_id, lr.leave_type_id, lr.start_date::text, lr.end_date::text,
              lr.working_days::text, lr.status, lr.current_step, lr.requires_hr,
              e.manager_id, e.email AS employee_email, e.first_name || ' ' || e.last_name AS employee_name,
              lt.requires_balance, lt.name AS leave_type_name
       FROM leave_requests lr
       JOIN employees e ON e.id = lr.employee_id
       JOIN leave_types lt ON lt.id = lr.leave_type_id
       WHERE lr.id = $1 FOR UPDATE`,
      [requestId]
    );
    const lr = lrRes.rows[0];
    if (!lr) throw new NotFoundError('Leave request not found');

    if (lr.employee_id === actor.employeeId) {
      throw new ForbiddenError('Cannot approve or reject your own leave request', 'SELF_APPROVAL_FORBIDDEN');
    }

    if (lr.status !== 'PENDING_MANAGER' && lr.status !== 'PENDING_HR') {
      throw new ConflictError(`Leave request is already ${lr.status}`, 'ALREADY_DECIDED');
    }

    const isHr = actor.permissions.has('leave:hr:approve');
    const isDirectMgr = lr.manager_id === actor.employeeId && actor.permissions.has('leave:direct_report:approve');

    if (lr.status === 'PENDING_MANAGER' && !isDirectMgr && !(lr.manager_id === null && isHr)) {
      throw new ForbiddenError('Only the reporting manager can decide this step');
    }
    if (lr.status === 'PENDING_HR' && !isHr) {
      throw new ForbiddenError('Only an HR officer can decide the HR step');
    }

    const nextStatus =
      decision === 'REJECT'
        ? 'REJECTED'
        : lr.status === 'PENDING_MANAGER' && lr.requires_hr
          ? 'PENDING_HR'
          : 'APPROVED';
    const nextStep = nextStatus === 'PENDING_HR' ? lr.current_step + 1 : lr.current_step;

    const upd = await client.query(
      `UPDATE leave_requests
       SET status = $3, current_step = $4, updated_at = now()
       WHERE id = $1 AND status = $2 AND current_step = $5 RETURNING *`,
      [requestId, lr.status, nextStatus, nextStep, lr.current_step]
    );
    if (!upd.rows[0]) {
      throw new ConflictError('Leave request was modified concurrently', 'CONCURRENCY_CONFLICT');
    }

    await client.query(
      `INSERT INTO leave_approvals (leave_request_id, step, approver_role, approver_id, decision, comment)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        requestId,
        lr.current_step,
        lr.status === 'PENDING_HR' ? 'hr_officer' : 'manager',
        actor.userId,
        decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        comment,
      ]
    );

    if (nextStatus === 'REJECTED' && lr.requires_balance) {
      await client.query(
        `INSERT INTO leave_ledger (employee_id, leave_type_id, delta_days, reason, ref_id)
         VALUES ($1, $2, $3, 'RELEASE', $4)`,
        [lr.employee_id, lr.leave_type_id, lr.working_days, lr.id]
      );
      await client.query(
        `UPDATE leave_balances SET balance_days = balance_days + $3, updated_at = now()
         WHERE employee_id = $1 AND leave_type_id = $2`,
        [lr.employee_id, lr.leave_type_id, lr.working_days]
      );
    }

    if (nextStatus === 'APPROVED') {
      if (lr.requires_balance) {
        await client.query(
          `UPDATE leave_balances SET used_total = used_total + $3, updated_at = now()
           WHERE employee_id = $1 AND leave_type_id = $2`,
          [lr.employee_id, lr.leave_type_id, lr.working_days]
        );
      }
      // Enqueue transactional outbox event for Mailpit email + .ics calendar invite
      await client.query(
        `INSERT INTO outbox (event_type, dedup_key, payload_json)
         VALUES ('LEAVE_APPROVED', $1, $2::jsonb)
         ON CONFLICT (dedup_key) DO NOTHING`,
        [
          `leave-approved-${lr.id}`,
          JSON.stringify({
            leave_request_id: lr.id,
            employee_id: lr.employee_id,
            employee_email: lr.employee_email,
            employee_name: lr.employee_name,
            leave_type: lr.leave_type_name,
            start_date: String(lr.start_date).slice(0, 10),
            end_date: String(lr.end_date).slice(0, 10),
            working_days: lr.working_days,
          }),
        ]
      );
    }

    await writeAuditLog(client, {
      actorUserId: actor.userId,
      actorRoles: actor.roles,
      action: `LEAVE_REQUEST_${nextStatus}`,
      entityType: 'leave_request',
      entityId: requestId,
      diff: { from: lr.status, to: nextStatus },
      requestId: actor.requestId,
    });

    return upd.rows[0];
  });
}

export async function cancelLeaveRequest(actor: AuthActor, requestId: string): Promise<Record<string, unknown>> {
  return withTransaction(async (client) => {
    const lrRes = await client.query<{
      id: string;
      employee_id: string;
      leave_type_id: string;
      working_days: string;
      status: string;
      requires_balance: boolean;
    }>(
      `SELECT lr.*, lt.requires_balance FROM leave_requests lr
       JOIN leave_types lt ON lt.id = lr.leave_type_id
       WHERE lr.id = $1 FOR UPDATE`,
      [requestId]
    );
    const lr = lrRes.rows[0];
    if (!lr) throw new NotFoundError('Leave request not found');
    if (lr.employee_id !== actor.employeeId) throw new NotFoundError('Leave request not found');
    if (!['PENDING_MANAGER', 'PENDING_HR', 'APPROVED'].includes(lr.status)) {
      throw new ConflictError(`Cannot cancel leave request in status ${lr.status}`, 'INVALID_TRANSITION');
    }

    const upd = await client.query(
      `UPDATE leave_requests SET status = 'CANCELLED', updated_at = now() WHERE id = $1 AND status = $2 RETURNING *`,
      [requestId, lr.status]
    );

    if (lr.requires_balance) {
      await client.query(
        `INSERT INTO leave_ledger (employee_id, leave_type_id, delta_days, reason, ref_id)
         VALUES ($1, $2, $3, 'RELEASE', $4) ON CONFLICT (ref_id, reason) DO NOTHING`,
        [lr.employee_id, lr.leave_type_id, lr.working_days, lr.id]
      );
      await client.query(
        `UPDATE leave_balances
         SET balance_days = balance_days + $3,
             used_total = GREATEST(0, used_total - CASE WHEN $4 = 'APPROVED' THEN $3::numeric ELSE 0 END),
             updated_at = now()
         WHERE employee_id = $1 AND leave_type_id = $2`,
        [lr.employee_id, lr.leave_type_id, lr.working_days, lr.status]
      );
    }

    await writeAuditLog(client, {
      actorUserId: actor.userId,
      actorRoles: actor.roles,
      action: 'LEAVE_REQUEST_CANCELLED',
      entityType: 'leave_request',
      entityId: requestId,
      diff: { from: lr.status, to: 'CANCELLED' },
      requestId: actor.requestId,
    });
    return upd.rows[0];
  });
}

/**
 * Idempotent monthly leave accrual (supports leap-day & month-end dates via YYYY-MM ref key).
 */
export async function runMonthlyLeaveAccrual(yearMonth: string): Promise<{ accruedCount: number }> {
  if (!/^\d{4}-\d{2}$/.test(yearMonth)) {
    throw new ValidationError('Invalid YYYY-MM format for accrual');
  }
  const monthStart = DateTime.fromISO(`${yearMonth}-01`, { zone: 'utc' });
  const monthEnd = monthStart.endOf('month').toISODate()!;
  const pool = getPool();

  const emps = await pool.query<{ id: string }>(
    `SELECT id FROM employees WHERE status IN ('ACTIVE', 'ON_NOTICE') AND hire_date <= $1::date`,
    [monthEnd]
  );
  const types = await pool.query<{ id: string; monthly_accrual_days: string }>(
    `SELECT id, monthly_accrual_days::text FROM leave_types WHERE requires_balance = TRUE AND monthly_accrual_days > 0`
  );

  let accruedCount = 0;
  for (const emp of emps.rows) {
    for (const lt of types.rows) {
      const refId = `ACCRUAL-${emp.id}-${lt.id}-${yearMonth}`;
      await withTransaction(async (client) => {
        const ins = await client.query(
          `INSERT INTO leave_ledger (employee_id, leave_type_id, delta_days, reason, ref_id)
           VALUES ($1, $2, $3, 'ACCRUAL', $4)
           ON CONFLICT (ref_id, reason) DO NOTHING RETURNING id`,
          [emp.id, lt.id, lt.monthly_accrual_days, refId]
        );
        if (ins.rows[0]) {
          await client.query(
            `INSERT INTO leave_balances (employee_id, leave_type_id, balance_days, accrued_total, used_total)
             VALUES ($1, $2, $3, $3, 0)
             ON CONFLICT (employee_id, leave_type_id) DO UPDATE SET
               balance_days = leave_balances.balance_days + EXCLUDED.balance_days,
               accrued_total = leave_balances.accrued_total + EXCLUDED.accrued_total,
               updated_at = now()`,
            [emp.id, lt.id, lt.monthly_accrual_days]
          );
          accruedCount++;
        }
      });
    }
  }
  return { accruedCount };
}

import { DateTime } from 'luxon';
import type { DbClient } from '../db/pool.js';
import { getPool, withTransaction } from '../db/pool.js';
import { ConflictError, ForbiddenError, NotFoundError, PeriodLockedError, ValidationError } from '../lib/errors.js';
import { resolveShiftWorkDate } from '../lib/time.js';
import { writeAuditLog } from '../repos/auditRepo.js';
import type { AuthActor } from '../security/policy.js';

const MAX_SESSION_MINUTES = 16 * 60;

async function assertPeriodNotLocked(db: DbClient, workDate: string): Promise<void> {
  const res = await db.query<{ status: string }>(
    `SELECT status FROM payroll_periods WHERE $1::date BETWEEN period_start AND period_end LIMIT 1`,
    [workDate]
  );
  if (res.rows[0] && res.rows[0].status !== 'OPEN') {
    throw new PeriodLockedError(`Payroll period covering ${workDate} is ${res.rows[0].status}`);
  }
}

async function getEmployeeShiftContext(db: DbClient, employeeId: string, refDate: string) {
  const empRes = await db.query<{
    id: string;
    location_id: string;
    timezone: string;
    shift_id: string | null;
    start_time: string | null;
    end_time: string | null;
    break_minutes: number | null;
    crosses_midnight: boolean | null;
    weekdays: number[] | null;
  }>(
    `SELECT e.id, e.location_id, l.timezone,
            sa.shift_id, s.start_time::text, s.end_time::text, s.break_minutes, s.crosses_midnight, sa.weekdays
     FROM employees e
     JOIN locations l ON l.id = e.location_id
     LEFT JOIN shift_assignments sa ON sa.employee_id = e.id
       AND $2::date >= sa.effective_from
       AND (sa.effective_to IS NULL OR $2::date <= sa.effective_to)
     LEFT JOIN shifts s ON s.id = sa.shift_id
     WHERE e.id = $1`,
    [employeeId, refDate]
  );
  if (!empRes.rows[0]) throw new NotFoundError('Employee not found');
  return empRes.rows[0];
}

export async function recomputeAttendanceDay(
  db: DbClient,
  employeeId: string,
  workDate: string
): Promise<Record<string, unknown>> {
  const ctx = await getEmployeeShiftContext(db, employeeId, workDate);
  const tz = ctx.timezone;

  // Fetch all events for this employee within [workDate - 1d, workDate + 2d] UTC and filter by resolved work_date
  const evRes = await db.query<{
    id: string;
    event_type: 'IN' | 'OUT';
    occurred_at: Date;
    source: string;
  }>(
    `SELECT id, event_type, occurred_at, source
     FROM attendance_events
     WHERE employee_id = $1
       AND occurred_at >= ($2::date - interval '1 day')
       AND occurred_at <= ($2::date + interval '2 days')
     ORDER BY occurred_at ASC`,
    [employeeId, workDate]
  );

  const dayEvents = evRes.rows.filter(
    (ev) =>
      resolveShiftWorkDate(new Date(ev.occurred_at), tz, ctx.start_time, Boolean(ctx.crosses_midnight)) === workDate
  );

  const holidayRes = await db.query<{ id: string }>(
    'SELECT id FROM holidays WHERE location_id = $1 AND holiday_date = $2',
    [ctx.location_id, workDate]
  );
  const isHoliday = holidayRes.rows.length > 0;
  const isoWeekday = DateTime.fromISO(workDate, { zone: tz }).weekday;
  const scheduledWeekdays = ctx.weekdays ?? [1, 2, 3, 4, 5];
  const isRestDay = !scheduledWeekdays.includes(isoWeekday);
  const dayType = isHoliday ? 'HOLIDAY' : isRestDay ? 'REST_DAY' : 'WEEKDAY';

  const firstIn = dayEvents.find((e) => e.event_type === 'IN');
  const outs = dayEvents.filter((e) => e.event_type === 'OUT');
  const lastOut = outs.length > 0 ? outs[outs.length - 1] : undefined;

  let workedMinutes = 0;
  let openIn: Date | null = null;
  for (const ev of dayEvents) {
    const ts = new Date(ev.occurred_at);
    if (ev.event_type === 'IN') {
      openIn = ts;
    } else if (ev.event_type === 'OUT' && openIn) {
      const diff = Math.max(0, Math.round((ts.getTime() - openIn.getTime()) / 60000));
      workedMinutes += diff;
      openIn = null;
    }
  }

  // Subtract break if worked > 5h
  if (workedMinutes > 300 && ctx.break_minutes) {
    workedMinutes = Math.max(0, workedMinutes - ctx.break_minutes);
  }

  // Expected shift net minutes (typically 480)
  let scheduledNetMinutes = 480;
  let lateFlag = false;
  let earlyFlag = false;
  if (ctx.start_time && ctx.end_time) {
    const [sh, sm] = ctx.start_time.split(':').map(Number);
    const [eh, em] = ctx.end_time.split(':').map(Number);
    let schedTotal = eh * 60 + em - (sh * 60 + sm);
    if (ctx.crosses_midnight || schedTotal <= 0) schedTotal += 24 * 60;
    scheduledNetMinutes = Math.max(60, schedTotal - (ctx.break_minutes ?? 0));

    if (firstIn) {
      const shiftStartLocal = DateTime.fromISO(workDate, { zone: tz }).set({ hour: sh, minute: sm, second: 0 });
      const firstInLocal = DateTime.fromJSDate(new Date(firstIn.occurred_at), { zone: 'utc' }).setZone(tz);
      if (firstInLocal.diff(shiftStartLocal, 'minutes').minutes > 15) {
        lateFlag = true;
      }
    }
    if (lastOut) {
      const baseEndDay = ctx.crosses_midnight
        ? DateTime.fromISO(workDate, { zone: tz }).plus({ days: 1 })
        : DateTime.fromISO(workDate, { zone: tz });
      const shiftEndLocal = baseEndDay.set({ hour: eh, minute: em, second: 0 });
      const lastOutLocal = DateTime.fromJSDate(new Date(lastOut.occurred_at), { zone: 'utc' }).setZone(tz);
      if (shiftEndLocal.diff(lastOutLocal, 'minutes').minutes > 15) {
        earlyFlag = true;
      }
    }
  }

  const missingOutFlag = openIn !== null;
  const overtimeMinutes =
    dayType === 'WEEKDAY' ? Math.max(0, workedMinutes - scheduledNetMinutes) : workedMinutes;

  let status = 'PRESENT';
  if (!firstIn && !lastOut) {
    status = isHoliday ? 'HOLIDAY' : isRestDay ? 'REST_DAY' : 'ABSENT';
  } else if (missingOutFlag) {
    status = 'MISSING_OUT';
  } else if (lateFlag) {
    status = 'LATE';
  } else if (earlyFlag) {
    status = 'EARLY_OUT';
  }

  const upsert = await db.query(
    `INSERT INTO attendance_days (
       employee_id, work_date, shift_id, first_in_at, last_out_at,
       worked_minutes, overtime_minutes, day_type, status, late_flag, early_flag, missing_out_flag, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())
     ON CONFLICT (employee_id, work_date) DO UPDATE SET
       shift_id = EXCLUDED.shift_id,
       first_in_at = EXCLUDED.first_in_at,
       last_out_at = EXCLUDED.last_out_at,
       worked_minutes = EXCLUDED.worked_minutes,
       overtime_minutes = EXCLUDED.overtime_minutes,
       day_type = EXCLUDED.day_type,
       status = EXCLUDED.status,
       late_flag = EXCLUDED.late_flag,
       early_flag = EXCLUDED.early_flag,
       missing_out_flag = EXCLUDED.missing_out_flag,
       updated_at = now()
     RETURNING *`,
    [
      employeeId,
      workDate,
      ctx.shift_id,
      firstIn ? firstIn.occurred_at : null,
      lastOut ? lastOut.occurred_at : null,
      workedMinutes,
      overtimeMinutes,
      dayType,
      status,
      lateFlag,
      earlyFlag,
      missingOutFlag,
    ]
  );

  return upsert.rows[0];
}

export async function recordPunch(
  actor: AuthActor,
  eventType: 'IN' | 'OUT',
  clientEventId: string,
  serverNowOverride?: Date // used only in deterministic DST/overnight unit/integration tests
): Promise<{ event: Record<string, unknown>; day: Record<string, unknown>; timezone: string; idempotentReplay: boolean }> {
  const serverNow = serverNowOverride ?? new Date();

  return withTransaction(async (client) => {
    // Row lock on employee serializes concurrent punches
    await client.query('SELECT id FROM employees WHERE id = $1 FOR UPDATE', [actor.employeeId]);

    // Check idempotency via UNIQUE (employee_id, client_event_id)
    const existingEv = await client.query<{ id: string; occurred_at: Date; event_type: string }>(
      `SELECT * FROM attendance_events WHERE employee_id = $1 AND client_event_id = $2`,
      [actor.employeeId, clientEventId]
    );

    const refIsoDate = serverNow.toISOString().slice(0, 10);
    const ctx = await getEmployeeShiftContext(client, actor.employeeId, refIsoDate);

    if (existingEv.rows[0]) {
      const workDate = resolveShiftWorkDate(
        new Date(existingEv.rows[0].occurred_at),
        ctx.timezone,
        ctx.start_time,
        Boolean(ctx.crosses_midnight)
      );
      const dayRes = await client.query('SELECT * FROM attendance_days WHERE employee_id = $1 AND work_date = $2', [
        actor.employeeId,
        workDate,
      ]);
      return {
        event: existingEv.rows[0],
        day: dayRes.rows[0] ?? {},
        timezone: ctx.timezone,
        idempotentReplay: true,
      };
    }

    // Enforce alternating IN/OUT
    const lastEvRes = await client.query<{ event_type: 'IN' | 'OUT'; occurred_at: Date }>(
      `SELECT event_type, occurred_at FROM attendance_events
       WHERE employee_id = $1 ORDER BY occurred_at DESC, created_at DESC LIMIT 1`,
      [actor.employeeId]
    );
    const lastEv = lastEvRes.rows[0];

    if (eventType === 'IN' && lastEv?.event_type === 'IN') {
      throw new ConflictError('Cannot check IN while already checked IN', 'ALREADY_CHECKED_IN');
    }
    if (eventType === 'OUT' && (!lastEv || lastEv.event_type === 'OUT')) {
      throw new ConflictError('Cannot check OUT without an active check IN', 'NOT_CHECKED_IN');
    }

    if (eventType === 'OUT' && lastEv) {
      const sessionMins = Math.round((serverNow.getTime() - new Date(lastEv.occurred_at).getTime()) / 60000);
      if (sessionMins > MAX_SESSION_MINUTES) {
        throw new ConflictError(
          'Session exceeded maximum 16 hours; please submit an attendance correction',
          'MAX_SESSION_EXCEEDED'
        );
      }
    }

    const workDate =
      eventType === 'OUT' && lastEv
        ? resolveShiftWorkDate(new Date(lastEv.occurred_at), ctx.timezone, ctx.start_time, Boolean(ctx.crosses_midnight))
        : resolveShiftWorkDate(serverNow, ctx.timezone, ctx.start_time, Boolean(ctx.crosses_midnight));

    await assertPeriodNotLocked(client, workDate);

    const ins = await client.query(
      `INSERT INTO attendance_events (employee_id, event_type, occurred_at, source, client_event_id)
       VALUES ($1, $2, $3, 'WEB', $4) RETURNING *`,
      [actor.employeeId, eventType, serverNow.toISOString(), clientEventId]
    );

    const day = await recomputeAttendanceDay(client, actor.employeeId, workDate);

    await writeAuditLog(client, {
      actorUserId: actor.userId,
      actorRoles: actor.roles,
      action: `ATTENDANCE_PUNCH_${eventType}`,
      entityType: 'attendance_event',
      entityId: ins.rows[0].id as string,
      diff: { work_date: workDate, timezone: ctx.timezone },
      requestId: actor.requestId,
    });

    return { event: ins.rows[0], day, timezone: ctx.timezone, idempotentReplay: false };
  });
}

export async function decideCorrection(
  actor: AuthActor,
  correctionId: string,
  decision: 'APPROVE' | 'REJECT',
  reviewNote: string | null
): Promise<Record<string, unknown>> {
  return withTransaction(async (client) => {
    const corrRes = await client.query<{
      id: string;
      employee_id: string;
      work_date: string;
      requested_type: 'IN' | 'OUT' | 'BOTH';
      requested_in_at: string | null;
      requested_out_at: string | null;
      requires_hr: boolean;
      status: string;
      manager_id: string | null;
    }>(
      `SELECT ac.*, e.manager_id
       FROM attendance_corrections ac
       JOIN employees e ON e.id = ac.employee_id
       WHERE ac.id = $1 FOR UPDATE`,
      [correctionId]
    );
    const corr = corrRes.rows[0];
    if (!corr) throw new NotFoundError('Attendance correction not found');

    if (corr.employee_id === actor.employeeId) {
      throw new ForbiddenError('Cannot approve or reject your own attendance correction', 'SELF_APPROVAL_FORBIDDEN');
    }

    const workDateStr =
      typeof corr.work_date === 'string'
        ? corr.work_date.slice(0, 10)
        : new Date(corr.work_date).toISOString().slice(0, 10);
    await assertPeriodNotLocked(client, workDateStr);

    if (corr.status !== 'PENDING_MANAGER' && corr.status !== 'PENDING_HR') {
      throw new ConflictError(`Correction already resolved (${corr.status})`, 'ALREADY_DECIDED');
    }

    const isHr = actor.permissions.has('attendance:hr:approve');
    const isDirectMgr = corr.manager_id === actor.employeeId && actor.permissions.has('attendance:direct_report:approve');

    if (corr.status === 'PENDING_MANAGER' && !isDirectMgr && !(corr.manager_id === null && isHr)) {
      throw new ForbiddenError('Only the reporting manager can act on this step');
    }
    if (corr.status === 'PENDING_HR' && !isHr) {
      throw new ForbiddenError('HR approval required for this step');
    }

    const nextStatus =
      decision === 'REJECT'
        ? 'REJECTED'
        : corr.status === 'PENDING_MANAGER' && corr.requires_hr
          ? 'PENDING_HR'
          : 'APPROVED';

    const upd = await client.query(
      `UPDATE attendance_corrections
       SET status = $3, reviewed_by = $4, reviewed_at = now(), review_note = $5, updated_at = now()
       WHERE id = $1 AND status = $2 RETURNING *`,
      [correctionId, corr.status, nextStatus, actor.userId, reviewNote]
    );
    if (!upd.rows[0]) {
      throw new ConflictError('Concurrent decision detected on attendance correction', 'CONCURRENCY_CONFLICT');
    }

    if (nextStatus === 'APPROVED') {
      if ((corr.requested_type === 'IN' || corr.requested_type === 'BOTH') && corr.requested_in_at) {
        await client.query(
          `INSERT INTO attendance_events (employee_id, event_type, occurred_at, source, client_event_id, note)
           VALUES ($1, 'IN', $2, 'CORRECTION', $3, 'Approved correction')
           ON CONFLICT (employee_id, client_event_id) DO NOTHING`,
          [corr.employee_id, corr.requested_in_at, `corr-in-${corr.id}`]
        );
      }
      if ((corr.requested_type === 'OUT' || corr.requested_type === 'BOTH') && corr.requested_out_at) {
        await client.query(
          `INSERT INTO attendance_events (employee_id, event_type, occurred_at, source, client_event_id, note)
           VALUES ($1, 'OUT', $2, 'CORRECTION', $3, 'Approved correction')
           ON CONFLICT (employee_id, client_event_id) DO NOTHING`,
          [corr.employee_id, corr.requested_out_at, `corr-out-${corr.id}`]
        );
      }
      await recomputeAttendanceDay(client, corr.employee_id, workDateStr);
    }

    await writeAuditLog(client, {
      actorUserId: actor.userId,
      actorRoles: actor.roles,
      action: `ATTENDANCE_CORRECTION_${nextStatus}`,
      entityType: 'attendance_correction',
      entityId: correctionId,
      diff: { from: corr.status, to: nextStatus },
      requestId: actor.requestId,
    });

    return upd.rows[0];
  });
}

/**
 * Daily attendance close job (never invents times; only flags MISSING_OUT / ABSENT).
 */
export async function runAttendanceDailyClose(workDate: string): Promise<{ processed: number }> {
  const pool = getPool();
  const emps = await pool.query<{ id: string }>(
    `SELECT id FROM employees WHERE status IN ('ACTIVE', 'ON_NOTICE') AND hire_date <= $1::date`,
    [workDate]
  );
  let processed = 0;
  for (const emp of emps.rows) {
    await withTransaction(async (client) => {
      const existing = await client.query<{ locked_at: string | null }>(
        'SELECT locked_at FROM attendance_days WHERE employee_id = $1 AND work_date = $2',
        [emp.id, workDate]
      );
      if (existing.rows[0]?.locked_at) return;
      await recomputeAttendanceDay(client, emp.id, workDate);
      processed++;
    });
  }
  return { processed };
}

export async function assertPeriodOpenForDate(workDate: string): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await assertPeriodNotLocked(client, workDate);
  } finally {
    client.release();
  }
}

export function validateCorrectionTimes(
  requestedType: 'IN' | 'OUT' | 'BOTH',
  inAt?: string | null,
  outAt?: string | null
): void {
  if ((requestedType === 'IN' || requestedType === 'BOTH') && !inAt) {
    throw new ValidationError('requested_in_at is required');
  }
  if ((requestedType === 'OUT' || requestedType === 'BOTH') && !outAt) {
    throw new ValidationError('requested_out_at is required');
  }
}

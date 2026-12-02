import { getPool, withTransaction } from '../db/pool.js';
import { jobLastSuccessTimestamp, outboxDeadLetterTotal } from '../lib/metrics.js';
import { writeAuditLog } from '../repos/auditRepo.js';
import { runAttendanceDailyClose } from './attendanceService.js';
import { runMonthlyLeaveAccrual } from './leaveService.js';
import { buildLeaveIcs, sendSandboxEmail } from './mailService.js';

export type JobName = 'leave_accrual' | 'attendance_close' | 'offboarding_processor' | 'outbox_dispatcher' | 'housekeeping';

/**
 * Daily offboarding processor: transitions ON_NOTICE employees whose last_working_day <= asOfDate
 * to TERMINATED and revokes active sessions idempotently.
 */
export async function runOffboardingProcessor(asOfDate: string): Promise<{ terminatedCount: number }> {
  const pool = getPool();
  const candidates = await pool.query<{ id: string; user_id: string; employee_code: string }>(
    `SELECT id, user_id, employee_code FROM employees
     WHERE status = 'ON_NOTICE' AND last_working_day IS NOT NULL AND last_working_day <= $1::date`,
    [asOfDate]
  );

  let terminatedCount = 0;
  for (const emp of candidates.rows) {
    await withTransaction(async (client) => {
      const upd = await client.query(
        `UPDATE employees SET status = 'TERMINATED', updated_at = now()
         WHERE id = $1 AND status = 'ON_NOTICE' RETURNING id`,
        [emp.id]
      );
      if (upd.rows[0]) {
        await client.query('UPDATE users SET is_active = FALSE, token_version = token_version + 1 WHERE id = $1', [
          emp.user_id,
        ]);
        await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [
          emp.user_id,
        ]);
        await writeAuditLog(client, {
          actorUserId: null,
          actorRoles: ['system_worker'],
          action: 'OFFBOARDING_AUTO_TERMINATED',
          entityType: 'employee',
          entityId: emp.id,
          diff: { employee_code: emp.employee_code, as_of: asOfDate },
        });
        terminatedCount++;
      }
    });
  }
  return { terminatedCount };
}

/**
 * Outbox dispatcher: at-least-once delivery with exponential backoff, max 5 attempts -> DEAD_LETTER.
 */
export async function runOutboxDispatcher(limit = 25): Promise<{ dispatched: number; deadLettered: number }> {
  const pool = getPool();
  const rows = await pool.query<{
    id: string;
    event_type: string;
    dedup_key: string;
    payload_json: Record<string, string>;
    attempts: number;
  }>(
    `SELECT id, event_type, dedup_key, payload_json, attempts
     FROM outbox
     WHERE status = 'PENDING' AND next_attempt_at <= clock_timestamp()
     ORDER BY id ASC LIMIT $1`,
    [limit]
  );

  let dispatched = 0;
  let deadLettered = 0;

  for (const msg of rows.rows) {
    try {
      const p = msg.payload_json;
      if (msg.event_type === 'LEAVE_APPROVED') {
        const ics = buildLeaveIcs({
          uid: p.leave_request_id,
          employeeEmail: p.employee_email,
          employeeName: p.employee_name,
          leaveType: p.leave_type,
          startDate: p.start_date,
          endDate: p.end_date,
        });
        await sendSandboxEmail({
          to: p.employee_email,
          subject: `Leave Approved: ${p.leave_type} (${p.start_date} to ${p.end_date})`,
          text: `Hello ${p.employee_name},\n\nYour ${p.leave_type} request (${p.working_days} working days) from ${p.start_date} to ${p.end_date} has been approved.`,
          icsAttachment: { filename: 'leave-invite.ics', content: ics },
          dedupKey: msg.dedup_key ?? `outbox-${msg.id}`,
        });
      } else if (msg.event_type === 'PAYSLIP_READY') {
        // Note: NO salary amounts included in payslip-ready notification
        await sendSandboxEmail({
          to: p.employee_email,
          subject: `Payslip Ready for ${p.period_code}`,
          text: `Hello ${p.employee_name},\n\nYour payslip (${p.payslip_number}) for period ${p.period_code} is now available in PeopleCore.`,
          dedupKey: msg.dedup_key ?? `outbox-${msg.id}`,
        });
      }

      await pool.query(`UPDATE outbox SET status = 'DISPATCHED', dispatched_at = now() WHERE id = $1`, [msg.id]);
      dispatched++;
    } catch (err) {
      const nextAttempts = msg.attempts + 1;
      const errMsg = err instanceof Error ? err.message.slice(0, 300) : 'Dispatch failure';
      if (nextAttempts >= 5) {
        await pool.query(
          `UPDATE outbox SET status = 'DEAD_LETTER', attempts = $2, last_error = $3 WHERE id = $1`,
          [msg.id, nextAttempts, errMsg]
        );
        deadLettered++;
      } else {
        const backoffSec = Math.pow(2, nextAttempts) * 15;
        await pool.query(
          `UPDATE outbox SET attempts = $2, last_error = $3, next_attempt_at = now() + ($4 || ' seconds')::interval WHERE id = $1`,
          [msg.id, nextAttempts, errMsg, String(backoffSec)]
        );
      }
    }
  }

  const dlRes = await pool.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM outbox WHERE status = 'DEAD_LETTER'`);
  outboxDeadLetterTotal.set(Number(dlRes.rows[0]?.cnt ?? 0));
  return { dispatched, deadLettered };
}

/**
 * Housekeeping: expires idempotency keys > 24h and job_runs > 90d.
 * NEVER deletes payroll, payslips, or audit logs.
 */
export async function runHousekeeping(): Promise<{ expiredIdempotencyKeys: number; prunedJobRuns: number }> {
  const pool = getPool();
  const r1 = await pool.query(`DELETE FROM idempotency_keys WHERE expires_at < now()`);
  const r2 = await pool.query(`DELETE FROM job_runs WHERE started_at < now() - interval '90 days'`);
  return { expiredIdempotencyKeys: r1.rowCount ?? 0, prunedJobRuns: r2.rowCount ?? 0 };
}

/**
 * Idempotent job execution wrapper recorded in job_runs with UNIQUE(job_name, scheduled_for).
 * A double fire for the same schedule key is a no-op.
 */
export async function executeIdempotentJob(
  jobName: JobName,
  scheduledFor: string,
  options?: { force?: boolean }
): Promise<{ status: 'SUCCEEDED' | 'SKIPPED_DUPLICATE' | 'FAILED'; details?: unknown }> {
  const pool = getPool();

  if (options?.force) {
    await pool.query(`DELETE FROM job_runs WHERE job_name = $1 AND scheduled_for = $2`, [jobName, scheduledFor]);
  }

  const claim = await pool.query<{ id: string }>(
    `INSERT INTO job_runs (job_name, scheduled_for, status)
     VALUES ($1, $2, 'RUNNING')
     ON CONFLICT (job_name, scheduled_for) DO NOTHING RETURNING id`,
    [jobName, scheduledFor]
  );
  if (!claim.rows[0]) {
    return { status: 'SKIPPED_DUPLICATE' };
  }
  const runId = claim.rows[0].id;

  try {
    let details: unknown;
    if (jobName === 'leave_accrual') {
      details = await runMonthlyLeaveAccrual(scheduledFor.slice(0, 7));
    } else if (jobName === 'attendance_close') {
      details = await runAttendanceDailyClose(scheduledFor.slice(0, 10));
    } else if (jobName === 'offboarding_processor') {
      details = await runOffboardingProcessor(scheduledFor.slice(0, 10));
    } else if (jobName === 'outbox_dispatcher') {
      details = await runOutboxDispatcher();
    } else {
      details = await runHousekeeping();
    }

    await pool.query(
      `UPDATE job_runs SET status = 'SUCCEEDED', details_json = $2::jsonb, finished_at = now() WHERE id = $1`,
      [runId, JSON.stringify(details)]
    );
    jobLastSuccessTimestamp.set({ job_name: jobName }, Math.floor(Date.now() / 1000));
    return { status: 'SUCCEEDED', details };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Job failed';
    await pool.query(`UPDATE job_runs SET status = 'FAILED', error_message = $2, finished_at = now() WHERE id = $1`, [
      runId,
      msg.slice(0, 400),
    ]);
    throw err;
  }
}

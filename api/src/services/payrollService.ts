import { config } from '../config.js';
import { getPool, withTransaction, type DbClient } from '../db/pool.js';
import { canTransition, PAYROLL_RUN_TRANSITIONS, type PayrollRunStatus } from '../domain/stateMachines.js';
import { ConflictError, ForbiddenError, NotFoundError, UpstreamError, ValidationError } from '../lib/errors.js';
import { canonicalJson, deterministicPaymentRef, sha256Hex } from '../lib/ids.js';
import { writeAuditLog } from '../repos/auditRepo.js';
import type { AuthActor } from '../security/policy.js';

function periodAdvisoryKey(periodId: string): number {
  const hex = sha256Hex(periodId).slice(0, 8);
  return Number.parseInt(hex, 16) & 0x7fffffff;
}

export interface PyPayrollResponse {
  period_code: string;
  snapshot_hash: string;
  calc_hash: string;
  employee_count: number;
  total_gross: string;
  total_deductions: string;
  total_net: string;
  is_synthetic_label: string;
  entries: Array<{
    employee_id: string;
    employee_code: string;
    basis_days: number;
    active_days: number;
    gross_pay: string;
    total_allowances: string;
    overtime_pay: string;
    unpaid_leave_deduction: string;
    tax_deduction: string;
    other_deductions: string;
    net_pay: string;
    prev_net_pay: string | null;
    variance_pct: string | null;
    variance_flag: boolean;
    calc_hash: string;
    lines: Array<{
      code: string;
      label: string;
      line_type: string;
      amount: string;
      formula_note: string;
    }>;
  }>;
}

async function callPythonPayroll(snapshot: Record<string, unknown>, requestId: string): Promise<PyPayrollResponse> {
  const url = `${config.payrollServiceUrl}/calculate`;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-service-token': config.pyServiceToken,
          'x-request-id': requestId,
        },
        body: JSON.stringify(snapshot),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        if (resp.status >= 400 && resp.status < 500) {
          throw new ValidationError(`Payroll calculation rejected snapshot: ${errBody.slice(0, 200)}`);
        }
        throw new UpstreamError(`Python payroll service returned ${resp.status}`);
      }
      return (await resp.json()) as PyPayrollResponse;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (err instanceof ValidationError) throw err;
    }
  }
  throw lastError instanceof Error ? new UpstreamError(lastError.message) : new UpstreamError('Payroll service unavailable');
}

async function buildSnapshotForPeriod(
  client: DbClient,
  period: { id: string; code: string; period_start: string; period_end: string },
  ruleSet: {
    id: string;
    version: number;
    working_days_basis: string;
    overtime_weekday_mult: string;
    overtime_rest_mult: string;
    overtime_holiday_mult: string;
    max_overtime_hours_month: string;
    unpaid_leave_mode: string;
    rounding_mode: string;
    tax_slabs_json: unknown;
    is_synthetic_label: string;
  }
): Promise<{ snapshot: Record<string, unknown>; snapshotHash: string }> {
  const pStart = String(period.period_start).slice(0, 10);
  const pEnd = String(period.period_end).slice(0, 10);

  const empsRes = await client.query<{
    id: string;
    employee_code: string;
    hire_date: string;
    last_working_day: string | null;
    base_salary: string;
    employee_salary_id: string;
  }>(
    `SELECT e.id, e.employee_code, e.hire_date::text, e.last_working_day::text,
            es.base_salary::text, es.id AS employee_salary_id
     FROM employees e
     JOIN LATERAL (
       SELECT id, base_salary FROM employee_salary
       WHERE employee_id = e.id AND effective_from <= $2::date
         AND (effective_to IS NULL OR effective_to >= $1::date)
       ORDER BY effective_from DESC LIMIT 1
     ) es ON TRUE
     WHERE e.status <> 'ONBOARDING'
       AND e.hire_date <= $2::date
       AND (e.last_working_day IS NULL OR e.last_working_day >= $1::date)
     ORDER BY e.employee_code ASC`,
    [pStart, pEnd]
  );

  // Previous finalized run net pays for variance detection (>=10%)
  const prevNetMap = new Map<string, string>();
  const prevRes = await client.query<{ employee_id: string; net_pay: string }>(
    `SELECT pe.employee_id, pe.net_pay::text
     FROM payroll_entries pe
     JOIN payroll_runs pr ON pr.id = pe.run_id
     JOIN payroll_periods pp ON pp.id = pr.period_id
     WHERE pr.status IN ('FINALIZED', 'EXPORTED') AND pp.period_end < $1::date
     ORDER BY pp.period_end DESC`,
    [pStart]
  );
  for (const r of prevRes.rows) {
    if (!prevNetMap.has(r.employee_id)) prevNetMap.set(r.employee_id, r.net_pay);
  }

  const employeesSnapshot = [];
  for (const emp of empsRes.rows) {
    const compsRes = await client.query<{
      code: string;
      name: string;
      component_type: string;
      calc_mode: string;
      amount_or_percent: string;
      cap_amount: string | null;
    }>(
      `SELECT sc.code, sc.name, sc.component_type, sc.calc_mode,
              esc.amount_or_percent::text, sc.cap_amount::text
       FROM employee_salary_components esc
       JOIN salary_components sc ON sc.id = esc.component_id
       WHERE esc.employee_salary_id = $1
       ORDER BY sc.code ASC`,
      [emp.employee_salary_id]
    );

    const otRes = await client.query<{ day_type: string; mins: string }>(
      `SELECT day_type, COALESCE(sum(overtime_minutes), 0)::text AS mins
       FROM attendance_days
       WHERE employee_id = $1 AND work_date BETWEEN $2::date AND $3::date AND locked_at IS NOT NULL
       GROUP BY day_type`,
      [emp.id, pStart, pEnd]
    );
    let wkOt = 0;
    let rsOt = 0;
    let hlOt = 0;
    for (const o of otRes.rows) {
      if (o.day_type === 'WEEKDAY') wkOt = Number(o.mins);
      if (o.day_type === 'REST_DAY') rsOt = Number(o.mins);
      if (o.day_type === 'HOLIDAY') hlOt = Number(o.mins);
    }

    const unpaidRes = await client.query<{ days: string }>(
      `SELECT COALESCE(sum(lr.working_days), 0)::text AS days
       FROM leave_requests lr
       JOIN leave_types lt ON lt.id = lr.leave_type_id
       WHERE lr.employee_id = $1 AND lt.is_paid = FALSE AND lr.status = 'APPROVED'
         AND lr.start_date <= $3::date AND lr.end_date >= $2::date`,
      [emp.id, pStart, pEnd]
    );

    const adjRes = await client.query<{ id: string; amount: string; reason: string }>(
      `SELECT id, amount::text, reason
       FROM payroll_adjustments
       WHERE employee_id = $1 AND target_period_id = $2 AND applied_run_id IS NULL
       ORDER BY created_at ASC`,
      [emp.id, period.id]
    );

    employeesSnapshot.push({
      employee_id: emp.id,
      employee_code: emp.employee_code,
      hire_date: String(emp.hire_date).slice(0, 10),
      last_working_day: emp.last_working_day ? String(emp.last_working_day).slice(0, 10) : null,
      base_salary: emp.base_salary,
      components: compsRes.rows,
      weekday_ot_minutes: wkOt,
      rest_ot_minutes: rsOt,
      holiday_ot_minutes: hlOt,
      unpaid_leave_days: Number(unpaidRes.rows[0]?.days ?? 0).toFixed(2),
      adjustments: adjRes.rows,
      prev_net_pay: prevNetMap.get(emp.id) ?? null,
    });
  }

  const basePayload = {
    period_code: period.code,
    period_start: pStart,
    period_end: pEnd,
    rule_set: {
      version: ruleSet.version,
      working_days_basis: ruleSet.working_days_basis,
      overtime_weekday_mult: String(ruleSet.overtime_weekday_mult),
      overtime_rest_mult: String(ruleSet.overtime_rest_mult),
      overtime_holiday_mult: String(ruleSet.overtime_holiday_mult),
      max_overtime_hours_month: String(ruleSet.max_overtime_hours_month),
      unpaid_leave_mode: ruleSet.unpaid_leave_mode,
      rounding_mode: ruleSet.rounding_mode,
      tax_slabs: ruleSet.tax_slabs_json,
      is_synthetic_label: ruleSet.is_synthetic_label,
    },
    employees: employeesSnapshot,
  };

  const snapshotHash = sha256Hex(canonicalJson(basePayload));
  const snapshot = { ...basePayload, snapshot_hash: snapshotHash };
  return { snapshot, snapshotHash };
}

export async function lockPayrollPeriod(actor: AuthActor, periodId: string) {
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [periodAdvisoryKey(periodId)]);
    const pRes = await client.query<{ id: string; period_start: string; period_end: string; status: string }>(
      'SELECT id, period_start::text, period_end::text, status FROM payroll_periods WHERE id = $1 FOR UPDATE',
      [periodId]
    );
    const period = pRes.rows[0];
    if (!period) throw new NotFoundError('Payroll period not found');
    if (period.status !== 'OPEN') {
      return period; // idempotent if already LOCKED
    }

    const upd = await client.query(
      `UPDATE payroll_periods SET status = 'LOCKED', locked_at = now(), locked_by = $2
       WHERE id = $1 AND status = 'OPEN' RETURNING *`,
      [periodId, actor.userId]
    );

    await client.query(
      `UPDATE attendance_days SET locked_at = now()
       WHERE work_date BETWEEN $1::date AND $2::date AND locked_at IS NULL`,
      [period.period_start.slice(0, 10), period.period_end.slice(0, 10)]
    );

    await writeAuditLog(client, {
      actorUserId: actor.userId,
      actorRoles: actor.roles,
      action: 'PAYROLL_PERIOD_LOCKED',
      entityType: 'payroll_period',
      entityId: periodId,
      requestId: actor.requestId,
    });
    return upd.rows[0];
  });
}

export async function createOrGetPayrollRun(actor: AuthActor, periodId: string, ruleSetId?: string) {
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [periodAdvisoryKey(periodId)]);

    const pRes = await client.query<{ id: string; code: string; period_start: string; period_end: string; status: string }>(
      'SELECT id, code, period_start::text, period_end::text, status FROM payroll_periods WHERE id = $1 FOR UPDATE',
      [periodId]
    );
    const period = pRes.rows[0];
    if (!period) throw new NotFoundError('Payroll period not found');
    if (period.status === 'OPEN') {
      throw new ConflictError('Payroll period must be LOCKED before creating a run', 'PERIOD_NOT_LOCKED');
    }

    // Re-running for the same period returns the existing active run (idempotent!)
    const existing = await client.query(
      `SELECT * FROM payroll_runs WHERE period_id = $1 AND status <> 'CANCELLED' LIMIT 1`,
      [periodId]
    );
    if (existing.rows[0]) {
      return { run: existing.rows[0], created: false };
    }

    const rsRes = ruleSetId
      ? await client.query('SELECT * FROM payroll_rule_sets WHERE id = $1', [ruleSetId])
      : await client.query('SELECT * FROM payroll_rule_sets ORDER BY version DESC LIMIT 1');
    const ruleSet = rsRes.rows[0] as unknown as Parameters<typeof buildSnapshotForPeriod>[2] | undefined;
    if (!ruleSet) throw new NotFoundError('Payroll rule set not found');

    const { snapshot, snapshotHash } = await buildSnapshotForPeriod(client, period, ruleSet);

    const ins = await client.query(
      `INSERT INTO payroll_runs (
         period_id, rule_set_id, status, snapshot_json, snapshot_hash, employee_count, created_by
       ) VALUES ($1, $2, 'DRAFT', $3::jsonb, $4, $5, $6) RETURNING *`,
      [
        periodId,
        ruleSet.id,
        JSON.stringify(snapshot),
        snapshotHash,
        (snapshot.employees as unknown[]).length,
        actor.userId,
      ]
    );

    await writeAuditLog(client, {
      actorUserId: actor.userId,
      actorRoles: actor.roles,
      action: 'PAYROLL_RUN_CREATED',
      entityType: 'payroll_run',
      entityId: ins.rows[0].id as string,
      diff: { period_id: periodId, snapshot_hash: snapshotHash },
      requestId: actor.requestId,
    });

    return { run: ins.rows[0], created: true };
  });
}

/**
 * Two-transaction payroll calculation:
 * tx1: lock + build/read frozen snapshot -> commit
 * HTTP call to stateless py/payroll (outside DB tx)
 * tx2: re-lock, verify status & snapshot_hash unchanged, replace entries + update run
 */
export async function calculatePayrollRun(actor: AuthActor, runId: string) {
  // tx1
  const prep = await withTransaction(async (client) => {
    const runRes = await client.query<{
      id: string;
      period_id: string;
      rule_set_id: string;
      status: PayrollRunStatus;
      snapshot_json: Record<string, unknown> | null;
      snapshot_hash: string | null;
    }>('SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE', [runId]);
    const run = runRes.rows[0];
    if (!run) throw new NotFoundError('Payroll run not found');

    await client.query('SELECT pg_advisory_xact_lock($1)', [periodAdvisoryKey(run.period_id)]);

    if (run.status !== 'DRAFT' && run.status !== 'CALCULATED') {
      throw new ConflictError(`Cannot calculate payroll run in status ${run.status}`, 'RUN_ALREADY_APPROVED');
    }

    const pRes = await client.query<{ id: string; code: string; period_start: string; period_end: string }>(
      'SELECT id, code, period_start::text, period_end::text FROM payroll_periods WHERE id = $1',
      [run.period_id]
    );
    const rsRes = await client.query('SELECT * FROM payroll_rule_sets WHERE id = $1', [run.rule_set_id]);
    const { snapshot, snapshotHash } = await buildSnapshotForPeriod(
      client,
      pRes.rows[0],
      rsRes.rows[0] as unknown as Parameters<typeof buildSnapshotForPeriod>[2]
    );

    await client.query(
      `UPDATE payroll_runs SET snapshot_json = $2::jsonb, snapshot_hash = $3 WHERE id = $1`,
      [runId, JSON.stringify(snapshot), snapshotHash]
    );

    return { periodId: run.period_id, snapshot, snapshotHash };
  });

  // Pure Python calculation OUTSIDE DB tx
  const pyResult = await callPythonPayroll(prep.snapshot, actor.requestId);

  // tx2
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [periodAdvisoryKey(prep.periodId)]);
    const checkRes = await client.query<{ status: string; snapshot_hash: string }>(
      'SELECT status, snapshot_hash FROM payroll_runs WHERE id = $1 FOR UPDATE',
      [runId]
    );
    const current = checkRes.rows[0];
    if (!current || (current.status !== 'DRAFT' && current.status !== 'CALCULATED')) {
      throw new ConflictError('Payroll run status changed during calculation', 'CONCURRENCY_CONFLICT');
    }
    if (current.snapshot_hash !== prep.snapshotHash) {
      throw new ConflictError('Payroll snapshot changed during calculation', 'SNAPSHOT_CONFLICT');
    }

    await client.query('DELETE FROM payroll_entries WHERE run_id = $1', [runId]);

    for (const entry of pyResult.entries) {
      const eRes = await client.query<{ id: string }>(
        `INSERT INTO payroll_entries (
           run_id, employee_id, gross_pay, total_allowances, overtime_pay,
           unpaid_leave_deduction, tax_deduction, other_deductions, net_pay,
           prev_net_pay, variance_pct, variance_flag, calc_hash
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [
          runId,
          entry.employee_id,
          entry.gross_pay,
          entry.total_allowances,
          entry.overtime_pay,
          entry.unpaid_leave_deduction,
          entry.tax_deduction,
          entry.other_deductions,
          entry.net_pay,
          entry.prev_net_pay,
          entry.variance_pct,
          entry.variance_flag,
          entry.calc_hash,
        ]
      );
      const entryId = eRes.rows[0].id;

      for (let i = 0; i < entry.lines.length; i++) {
        const ln = entry.lines[i];
        await client.query(
          `INSERT INTO payroll_lines (entry_id, code, label, line_type, amount, formula_note, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [entryId, ln.code, ln.label, ln.line_type, ln.amount, ln.formula_note, i + 1]
        );
      }
    }

    const upd = await client.query(
      `UPDATE payroll_runs
       SET status = 'CALCULATED',
           calc_hash = $2,
           total_gross = $3,
           total_deductions = $4,
           total_net = $5,
           employee_count = $6,
           calculated_by = $7,
           calculated_at = now()
       WHERE id = $1 AND status IN ('DRAFT', 'CALCULATED') RETURNING *`,
      [
        runId,
        pyResult.calc_hash,
        pyResult.total_gross,
        pyResult.total_deductions,
        pyResult.total_net,
        pyResult.employee_count,
        actor.userId,
      ]
    );

    await writeAuditLog(client, {
      actorUserId: actor.userId,
      actorRoles: actor.roles,
      action: 'PAYROLL_RUN_CALCULATED',
      entityType: 'payroll_run',
      entityId: runId,
      diff: { calc_hash: pyResult.calc_hash, employee_count: pyResult.employee_count },
      requestId: actor.requestId,
    });

    return upd.rows[0];
  });
}

export async function approvePayrollRun(actor: AuthActor, runId: string) {
  return withTransaction(async (client) => {
    const runRes = await client.query<{ id: string; period_id: string; status: string; calculated_by: string | null }>(
      'SELECT id, period_id, status, calculated_by FROM payroll_runs WHERE id = $1 FOR UPDATE',
      [runId]
    );
    const run = runRes.rows[0];
    if (!run) throw new NotFoundError('Payroll run not found');

    await client.query('SELECT pg_advisory_xact_lock($1)', [periodAdvisoryKey(run.period_id)]);

    if (run.calculated_by === actor.userId) {
      throw new ForbiddenError(
        'Maker-checker rule: approver must be a different payroll_specialist than the calculator',
        'MAKER_CHECKER_VIOLATION'
      );
    }

    const upd = await client.query(
      `UPDATE payroll_runs SET status = 'APPROVED', approved_by = $2, approved_at = now()
       WHERE id = $1 AND status = 'CALCULATED' RETURNING *`,
      [runId, actor.userId]
    );
    if (!upd.rows[0]) {
      throw new ConflictError(`Payroll run cannot be approved from status ${run.status}`, 'INVALID_TRANSITION');
    }

    await writeAuditLog(client, {
      actorUserId: actor.userId,
      actorRoles: actor.roles,
      action: 'PAYROLL_RUN_APPROVED',
      entityType: 'payroll_run',
      entityId: runId,
      requestId: actor.requestId,
    });
    return upd.rows[0];
  });
}

export async function finalizePayrollRun(actor: AuthActor, runId: string) {
  return withTransaction(async (client) => {
    const runRes = await client.query<{
      id: string;
      period_id: string;
      status: PayrollRunStatus;
      period_code: string;
    }>(
      `SELECT pr.id, pr.period_id, pr.status, pp.code AS period_code
       FROM payroll_runs pr JOIN payroll_periods pp ON pp.id = pr.period_id
       WHERE pr.id = $1 FOR UPDATE`,
      [runId]
    );
    const run = runRes.rows[0];
    if (!run) throw new NotFoundError('Payroll run not found');

    await client.query('SELECT pg_advisory_xact_lock($1)', [periodAdvisoryKey(run.period_id)]);

    if (run.status === 'FINALIZED' || run.status === 'EXPORTED') {
      return runRes.rows[0]; // idempotent replay
    }
    if (!canTransition(PAYROLL_RUN_TRANSITIONS, run.status, 'FINALIZED')) {
      throw new ConflictError(`Cannot finalize run from status ${run.status}`, 'INVALID_TRANSITION');
    }

    const upd = await client.query(
      `UPDATE payroll_runs SET status = 'FINALIZED', finalized_by = $2, finalized_at = now()
       WHERE id = $1 AND status = 'APPROVED' RETURNING *`,
      [runId, actor.userId]
    );
    if (!upd.rows[0]) {
      throw new ConflictError('Concurrent finalization conflict', 'CONCURRENCY_CONFLICT');
    }

    // Mark adjustments applied
    await client.query(
      `UPDATE payroll_adjustments SET applied_run_id = $1
       WHERE target_period_id = $2 AND applied_run_id IS NULL`,
      [runId, run.period_id]
    );

    const entriesRes = await client.query<{
      id: string;
      employee_id: string;
      gross_pay: string;
      total_deductions: string;
      net_pay: string;
      employee_code: string;
      employee_name: string;
      employee_email: string;
      department_name: string;
      bank_account_ref: string;
    }>(
      `SELECT pe.id, pe.employee_id, pe.gross_pay::text,
              (pe.unpaid_leave_deduction + pe.tax_deduction + pe.other_deductions)::text AS total_deductions,
              pe.net_pay::text, e.employee_code, e.first_name || ' ' || e.last_name AS employee_name,
              e.email AS employee_email, d.name AS department_name, ep.bank_account_ref
       FROM payroll_entries pe
       JOIN employees e ON e.id = pe.employee_id
       JOIN departments d ON d.id = e.department_id
       JOIN employee_private ep ON ep.employee_id = e.id
       WHERE pe.run_id = $1`,
      [runId]
    );

    for (const ent of entriesRes.rows) {
      const linesRes = await client.query(
        'SELECT code, label, line_type, amount::text, formula_note FROM payroll_lines WHERE entry_id = $1 ORDER BY sort_order ASC',
        [ent.id]
      );
      const payslipNumber = `PS-${run.period_code}-${ent.employee_code}`;
      const slipSnapshot = {
        payslip_number: payslipNumber,
        period_code: run.period_code,
        employee_code: ent.employee_code,
        employee_name: ent.employee_name,
        department: ent.department_name,
        gross_pay: ent.gross_pay,
        total_deductions: ent.total_deductions,
        net_pay: ent.net_pay,
        lines: linesRes.rows,
        footer: 'Synthetic data, not a legal payslip',
      };

      await client.query(
        `INSERT INTO payslips (period_id, run_id, employee_id, payslip_number, snapshot_json, gross_pay, total_deductions, net_pay)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
         ON CONFLICT (period_id, employee_id) WHERE voided_at IS NULL DO NOTHING`,
        [
          run.period_id,
          runId,
          ent.employee_id,
          payslipNumber,
          JSON.stringify(slipSnapshot),
          ent.gross_pay,
          ent.total_deductions,
          ent.net_pay,
        ]
      );

      await client.query(
        `INSERT INTO payroll_payments (run_id, employee_id, amount, bank_account_ref, payment_ref, status)
         VALUES ($1, $2, $3, $4, $5, 'PENDING')
         ON CONFLICT (run_id, employee_id) DO NOTHING`,
        [runId, ent.employee_id, ent.net_pay, ent.bank_account_ref, deterministicPaymentRef(run.period_code, ent.employee_code)]
      );

      // Payslip-ready outbox notification carries NO salary amounts
      await client.query(
        `INSERT INTO outbox (event_type, dedup_key, payload_json)
         VALUES ('PAYSLIP_READY', $1, $2::jsonb)
         ON CONFLICT (dedup_key) DO NOTHING`,
        [
          `payslip-ready-${run.period_code}-${ent.employee_id}`,
          JSON.stringify({
            employee_id: ent.employee_id,
            employee_email: ent.employee_email,
            employee_name: ent.employee_name,
            period_code: run.period_code,
            payslip_number: payslipNumber,
          }),
        ]
      );
    }

    await client.query(`UPDATE payroll_periods SET status = 'CLOSED', closed_at = now(), closed_by = $2 WHERE id = $1`, [
      run.period_id,
      actor.userId,
    ]);

    await writeAuditLog(client, {
      actorUserId: actor.userId,
      actorRoles: actor.roles,
      action: 'PAYROLL_RUN_FINALIZED',
      entityType: 'payroll_run',
      entityId: runId,
      diff: { payslips_issued: entriesRes.rows.length },
      requestId: actor.requestId,
    });

    return upd.rows[0];
  });
}

export async function verifyPayrollRun(runId: string, requestId: string) {
  const pool = getPool();
  const rRes = await pool.query<{
    id: string;
    snapshot_json: Record<string, unknown> | null;
    snapshot_hash: string | null;
    calc_hash: string | null;
    total_gross: string;
    total_net: string;
  }>('SELECT id, snapshot_json, snapshot_hash, calc_hash, total_gross::text, total_net::text FROM payroll_runs WHERE id = $1', [
    runId,
  ]);
  const run = rRes.rows[0];
  if (!run || !run.snapshot_json) throw new NotFoundError('Calculated payroll run not found');

  const recomputed = await callPythonPayroll(run.snapshot_json, requestId);
  const hashMatch = recomputed.calc_hash === run.calc_hash;
  const totalsMatch = recomputed.total_gross === run.total_gross && recomputed.total_net === run.total_net;

  return {
    run_id: runId,
    verified: hashMatch && totalsMatch,
    stored_calc_hash: run.calc_hash,
    recomputed_calc_hash: recomputed.calc_hash,
    stored_total_net: run.total_net,
    recomputed_total_net: recomputed.total_net,
  };
}

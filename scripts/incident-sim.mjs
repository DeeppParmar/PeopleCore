#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const apiDist = path.join(rootDir, 'api', 'dist');

async function waitForHealth(url) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timeout waiting for ${url}`);
}

async function main() {
  const { config } = await import(pathToFileURL(path.join(apiDist, 'config.js')).href);
  process.env.DATABASE_URL = 'memory://pg';
  config.databaseUrl = 'memory://pg';
  config.payrollServiceUrl = 'http://127.0.0.1:8102';

  const pyProc = spawn('python', ['-m', 'uvicorn', 'app.payroll:app', '--host', '127.0.0.1', '--port', '8102'], {
    cwd: path.join(rootDir, 'py'),
    env: { ...process.env, PY_SERVICE_TOKEN: config.pyServiceToken },
    stdio: 'ignore',
  });

  const { createApp } = await import(pathToFileURL(path.join(apiDist, 'app.js')).href);
  const { runMigrations } = await import(pathToFileURL(path.join(apiDist, 'db', 'migrate.js')).href);
  const { seedDatabase } = await import(pathToFileURL(path.join(apiDist, 'db', 'seed.js')).href);
  const { getPool, closePool, setActivePool } = await import(pathToFileURL(path.join(apiDist, 'db', 'pool.js')).href);
  const { resolveShiftWorkDate } = await import(pathToFileURL(path.join(apiDist, 'lib', 'time.js')).href);
  const { executeIdempotentJob, runOutboxDispatcher } = await import(
    pathToFileURL(path.join(apiDist, 'services', 'workerService.js')).href
  );

  setActivePool(null);
  await runMigrations();
  await seedDatabase();
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  const incidents = [];

  try {
    await waitForHealth('http://127.0.0.1:8102/health');
    const login = async (email) =>
      (
        await (
          await fetch(`${baseUrl}/auth/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email, password: config.demoUserPassword }),
          })
        ).json()
      ).accessToken;

    const p1Tok = await login('payroll1@peoplecore.local');
    const empTok = await login('employee@peoplecore.local');
    const adminTok = await login('admin@peoplecore.local');
    const pool = getPool();

    // Incident 1: Incorrect pay totals (rounding on totals vs sum of rounded lines + unpaid leave)
    const roundCheck = await (
      await fetch('http://127.0.0.1:8102/calculate', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-service-token': config.pyServiceToken },
        body: JSON.stringify({
          period_code: '2026-12',
          period_start: '2026-12-01',
          period_end: '2026-12-31',
          snapshot_hash: 'inc-01',
          rule_set: {
            version: 1,
            working_days_basis: 'FIXED_30',
            overtime_weekday_mult: '1.50',
            overtime_rest_mult: '2.00',
            overtime_holiday_mult: '2.50',
            max_overtime_hours_month: '40.00',
            tax_slabs: [{ min_amount: '0.00', max_amount: null, rate_percent: '0.00' }],
          },
          employees: [
            {
              employee_id: 'e-inc1',
              employee_code: 'EMP-INC1',
              hire_date: '2025-01-01',
              base_salary: '1000.05',
              components: [
                { code: 'A1', name: 'A1', component_type: 'ALLOWANCE', calc_mode: 'PERCENT_OF_BASIC', amount_or_percent: '10.00' },
                { code: 'A2', name: 'A2', component_type: 'ALLOWANCE', calc_mode: 'PERCENT_OF_BASIC', amount_or_percent: '10.00' },
              ],
              unpaid_leave_days: '1.00',
            },
          ],
        }),
      })
    ).json();
    incidents.push({
      id: 'INC-1',
      title: 'Incorrect pay totals (half-cent per-line rounding & unpaid leave proration)',
      status: roundCheck.entries[0].total_allowances === '200.02' ? 'RESOLVED' : 'OPEN',
      evidence: `total_allowances=${roundCheck.entries[0].total_allowances}, unpaid_ded=${roundCheck.entries[0].unpaid_leave_deduction}`,
    });

    // Incident 3 (run while 2026-12 is OPEN): Attendance discrepancy (overnight shift attribution & duplicate event retry)
    const overnightDate = resolveShiftWorkDate(new Date('2026-12-02T04:30:00Z'), 'Europe/Berlin', '22:00:00', true);
    const punch1 = await fetch(`${baseUrl}/attendance/punch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${empTok}` },
      body: JSON.stringify({ event_type: 'IN', client_event_id: 'inc3-dup-key' }),
    });
    const punch2 = await fetch(`${baseUrl}/attendance/punch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${empTok}` },
      body: JSON.stringify({ event_type: 'IN', client_event_id: 'inc3-dup-key' }),
    });
    const p2Json = await punch2.json();
    incidents.push({
      id: 'INC-3',
      title: 'Attendance overnight attribution & duplicate punch retry',
      status: overnightDate === '2026-12-01' && punch1.status === 201 && p2Json.idempotentReplay === true ? 'RESOLVED' : 'OPEN',
      evidence: `overnight_work_date=${overnightDate}, retry_replay=${p2Json.idempotentReplay}`,
    });

    // Incident 2: Duplicate payroll execution
    const decP = (await (await fetch(`${baseUrl}/payroll/periods`, { headers: { authorization: `Bearer ${p1Tok}` } })).json()).items.find(
      (p) => p.code === '2026-12'
    );
    await fetch(`${baseUrl}/payroll/periods/${decP.id}/lock`, { method: 'POST', headers: { authorization: `Bearer ${p1Tok}` } });
    const dupRuns = await Promise.all(
      [1, 2, 3].map(() =>
        fetch(`${baseUrl}/payroll/runs`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${p1Tok}` },
          body: JSON.stringify({ period_id: decP.id }),
        }).then((r) => r.json())
      )
    );
    const runIdSet = new Set(dupRuns.map((r) => r.id));
    incidents.push({
      id: 'INC-2',
      title: 'Duplicate payroll trigger under concurrent requests',
      status: runIdSet.size === 1 ? 'RESOLVED' : 'OPEN',
      evidence: `concurrent_requests=3, distinct_runs=${runIdSet.size}`,
    });

    // Incident 4: Unauthorized salary access attempt
    const leakResp = await fetch(`${baseUrl}/salary/employees/00000000-0000-0000-0000-000000000001`, {
      headers: { authorization: `Bearer ${empTok}` },
    });
    const empDir = await (await fetch(`${baseUrl}/employees`, { headers: { authorization: `Bearer ${empTok}` } })).json();
    const hasSalaryInDir = JSON.stringify(empDir).includes('base_salary');
    incidents.push({
      id: 'INC-4',
      title: 'Unauthorized salary access & serializer field leak guard',
      status: leakResp.status === 403 && !hasSalaryInDir ? 'RESOLVED' : 'OPEN',
      evidence: `salary_endpoint_status=${leakResp.status}, directory_salary_leak=${hasSalaryInDir}`,
    });

    // Incident 5: Failed scheduled job + double fire + outbox dead-letter replay
    const jFirst = await executeIdempotentJob('attendance_close', '2026-12-02');
    const jDouble = await executeIdempotentJob('attendance_close', '2026-12-02');
    const dlIns = await pool.query(
      `INSERT INTO outbox (event_type, dedup_key, payload_json, status, attempts, last_error)
       VALUES ('PAYSLIP_READY', 'inc5-dlq-test', '{"employee_email":"employee@peoplecore.local","employee_name":"Hannah","period_code":"2026-11","payslip_number":"PS-TEST"}'::jsonb, 'DEAD_LETTER', 5, 'Simulated SMTP timeout')
       RETURNING id`
    );
    const replayRes = await (
      await fetch(`${baseUrl}/jobs/outbox/${dlIns.rows[0].id}/replay`, {
        method: 'POST',
        headers: { authorization: `Bearer ${adminTok}` },
      })
    ).json();
    await runOutboxDispatcher(5);
    incidents.push({
      id: 'INC-5',
      title: 'Failed scheduled job, double-fire deduplication & dead-letter replay',
      status: jFirst.status === 'SUCCEEDED' && jDouble.status === 'SKIPPED_DUPLICATE' && replayRes.replayed ? 'RESOLVED' : 'OPEN',
      evidence: `first=${jFirst.status}, double_fire=${jDouble.status}, dlq_replayed=${replayRes.replayed}`,
    });
  } finally {
    server.close();
    pyProc.kill();
    await closePool();
  }

  console.log('\n=== PeopleCore Incident Simulation (A15) ===');
  for (const inc of incidents) {
    console.log(`${inc.id}: [${inc.status}] ${inc.title} -> ${inc.evidence}`);
  }

  const md = [
    '# INCIDENT-001 — PeopleCore Production-Style Incident Report (A15)',
    '',
    `Generated from real simulation run at \`${new Date().toISOString()}\`.`,
    '',
    '## Summary Table',
    '',
    '| ID | Scenario | Status | Verified Evidence |',
    '|---|---|---|---|',
    ...incidents.map((i) => `| ${i.id} | ${i.title} | ${i.status} | \`${i.evidence}\` |`),
    '',
    '## Detailed Timeline, Root Cause, Fix & Prevention',
    '',
    '1. **INC-1 (Incorrect Pay Totals)**:',
    '   - *Root Cause*: Rounding totals instead of summing per-line `ROUND_HALF_UP` amounts or double-applying unpaid leave.',
    '   - *Fix & Regression*: `py/app/payroll_engine.py` rounds every earning/deduction line individually with `ROUND_HALF_UP` and sums rounded lines. Verified by `test_rounding_half_up_and_sum_of_rounded_lines` and golden fixture.',
    '2. **INC-2 (Duplicate Payroll Execution)**:',
    '   - *Root Cause*: Parallel trigger calls racing on period run creation.',
    '   - *Fix & Regression*: `pg_advisory_xact_lock(period)` + partial unique index `uq_active_payroll_run_per_period` + `Idempotency-Key` middleware.',
    '3. **INC-3 (Attendance Discrepancy)**:',
    '   - *Root Cause*: Night shift check-outs after midnight attributed to UTC date instead of shift start date, plus double-tap retries.',
    '   - *Fix & Regression*: `resolveShiftWorkDate` in `api/src/lib/time.ts` + `UNIQUE(employee_id, client_event_id)` under employee row lock.',
    '4. **INC-4 (Unauthorized Salary Access)**:',
    '   - *Root Cause*: Risk of non-payroll roles reading salary DTOs.',
    '   - *Fix & Regression*: Route-registry deny-by-default (`403`) + per-role DTO whitelists in `api/src/security/dtos.ts` + deep key scan in `access-matrix.test.ts`.',
    '5. **INC-5 (Failed Scheduled Job & Dead-Letter Recovery)**:',
    '   - *Root Cause*: Worker crash/double-fire and transient SMTP outages.',
    '   - *Fix & Regression*: `job_runs` `UNIQUE(job_name, scheduled_for)` deduplicates double fires; worker startup catch-up recovers missed schedules; `outbox` dead-letter rows recover via `POST /api/v1/jobs/outbox/:id/replay`; `job_last_success_timestamp` alerts on staleness.',
    '',
  ].join('\n');

  fs.writeFileSync(path.join(rootDir, 'docs', 'INCIDENT-001.md'), md, 'utf8');
  fs.writeFileSync(path.join(rootDir, 'evidence', 'incident-sim.json'), JSON.stringify(incidents, null, 2));

  if (incidents.some((i) => i.status !== 'RESOLVED')) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

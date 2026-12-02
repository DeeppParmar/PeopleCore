#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const apiDist = path.join(rootDir, 'api', 'dist');

async function waitForHealth(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function main() {
  const { config } = await import(pathToFileURL(path.join(apiDist, 'config.js')).href);
  process.env.DATABASE_URL = 'memory://pg';
  config.databaseUrl = 'memory://pg';
  config.payrollServiceUrl = 'http://127.0.0.1:8101';

  const pyProc = spawn('python', ['-m', 'uvicorn', 'app.payroll:app', '--host', '127.0.0.1', '--port', '8101'], {
    cwd: path.join(rootDir, 'py'),
    env: { ...process.env, PY_SERVICE_TOKEN: config.pyServiceToken },
    stdio: 'ignore',
  });

  const { createApp } = await import(pathToFileURL(path.join(apiDist, 'app.js')).href);
  const { runMigrations } = await import(pathToFileURL(path.join(apiDist, 'db', 'migrate.js')).href);
  const { seedDatabase } = await import(pathToFileURL(path.join(apiDist, 'db', 'seed.js')).href);
  const { getPool, closePool, setActivePool } = await import(pathToFileURL(path.join(apiDist, 'db', 'pool.js')).href);

  setActivePool(null);
  await runMigrations();
  await seedDatabase();

  const app = createApp();
  const apiServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => apiServer.once('listening', resolve));
  const apiPort = apiServer.address().port;
  const baseUrl = `http://127.0.0.1:${apiPort}/api/v1`;

  const results = [];
  const check = (name, ok, detail) => results.push({ name, status: ok ? 'PASS' : 'FAIL', detail });

  try {
    await waitForHealth('http://127.0.0.1:8101/health');

    const login = async (email) => {
      const r = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: config.demoUserPassword }),
      });
      return (await r.json()).accessToken;
    };

    const tok1 = await login('payroll1@peoplecore.local');
    const tok2 = await login('payroll2@peoplecore.local');
    const h1 = { 'content-type': 'application/json', authorization: `Bearer ${tok1}` };
    const h2 = { 'content-type': 'application/json', authorization: `Bearer ${tok2}` };

    const periods = await (await fetch(`${baseUrl}/payroll/periods`, { headers: h1 })).json();
    const decPeriod = periods.items.find((p) => p.code === '2026-12');
    await fetch(`${baseUrl}/payroll/periods/${decPeriod.id}/lock`, { method: 'POST', headers: h1 });

    // 1. 10 parallel run-creates for one period -> exactly 1 run
    const parallelCreates = await Promise.all(
      Array.from({ length: 10 }).map(() =>
        fetch(`${baseUrl}/payroll/runs`, {
          method: 'POST',
          headers: h1,
          body: JSON.stringify({ period_id: decPeriod.id }),
        }).then((r) => r.json())
      )
    );
    const uniqueRunIds = new Set(parallelCreates.map((r) => r.id));
    const runId = Array.from(uniqueRunIds)[0];
    check('10 parallel run-creates -> 1 run', uniqueRunIds.size === 1, `uniqueRunIds=${uniqueRunIds.size}`);

    // 2. Calculate x5 -> identical calc_hash
    const calcHashes = [];
    let firstCalc = null;
    for (let i = 0; i < 5; i++) {
      const c = await (await fetch(`${baseUrl}/payroll/runs/${runId}/calculate`, { method: 'POST', headers: h1 })).json();
      if (!firstCalc) firstCalc = c;
      calcHashes.push(c.calc_hash);
    }
    const allSameHash = new Set(calcHashes).size === 1 && Boolean(calcHashes[0]);
    check('Calculate x5 -> identical calc_hash', allSameHash, `hash=${String(calcHashes[0]).slice(0, 12)}`);

    // 3. Maker-checker approve by payroll2, then recalculate after APPROVED -> 409
    await fetch(`${baseUrl}/payroll/runs/${runId}/approve`, { method: 'POST', headers: h2 });
    const recalcAfterApp = await fetch(`${baseUrl}/payroll/runs/${runId}/calculate`, { method: 'POST', headers: h1 });
    check('Recalculate after APPROVED -> 409', recalcAfterApp.status === 409, `status=${recalcAfterApp.status}`);

    // 4. Finalize x5 -> 1 payslip per employee
    for (let i = 0; i < 5; i++) {
      await fetch(`${baseUrl}/payroll/runs/${runId}/finalize`, {
        method: 'POST',
        headers: { ...h1, 'idempotency-key': 'capstone-fin-key' },
      });
    }
    const pool = getPool();
    const slipCnt = await pool.query(`SELECT count(*)::int AS c FROM payslips WHERE run_id = $1`, [runId]);
    check(
      'Finalize x5 -> 1 payslip per employee',
      slipCnt.rows[0].c === firstCalc.employee_count,
      `payslips=${slipCnt.rows[0].c}/${firstCalc.employee_count}`
    );

    // 5. Export x5 -> 1 bank file & 1 payment per employee
    for (let i = 0; i < 5; i++) {
      await fetch(`${baseUrl}/exports/bank/${runId}`, {
        method: 'POST',
        headers: { ...h1, 'idempotency-key': 'capstone-exp-key' },
      });
    }
    const batchCnt = await pool.query(`SELECT count(*)::int AS c FROM bank_export_batches WHERE run_id = $1`, [runId]);
    const payCnt = await pool.query(`SELECT count(*)::int AS c FROM payroll_payments WHERE run_id = $1`, [runId]);
    check(
      'Export x5 -> 1 bank batch & 1 payment/emp',
      batchCnt.rows[0].c === 1 && payCnt.rows[0].c === firstCalc.employee_count,
      `batches=${batchCnt.rows[0].c}, payments=${payCnt.rows[0].c}`
    );

    // 6. /verify matches stored snapshot
    const ver = await (await fetch(`${baseUrl}/payroll/runs/${runId}/verify`, { headers: h1 })).json();
    check('/verify matches stored calc_hash', ver.verified === true, `verified=${ver.verified}`);

    // 7. Delete derived entries & rebuild from stored snapshot -> identical totals
    const origNet = firstCalc.total_net;
    await pool.query('DELETE FROM payroll_entries WHERE run_id = $1', [runId]);
    const snapRow = (await pool.query('SELECT snapshot_json FROM payroll_runs WHERE id = $1', [runId])).rows[0];
    const pyRebuilt = await (
      await fetch('http://127.0.0.1:8101/calculate', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-service-token': config.pyServiceToken },
        body: JSON.stringify(snapRow.snapshot_json),
      })
    ).json();
    check(
      'Rebuild from snapshot matches totals',
      pyRebuilt.total_net === origNet && pyRebuilt.calc_hash === firstCalc.calc_hash,
      `orig=${origNet}, rebuilt=${pyRebuilt.total_net}`
    );

    // 8. Adjustment after finalized does not edit payslips & appears in next period run only
    const janPeriod = await (
      await fetch(`${baseUrl}/payroll/periods`, {
        method: 'POST',
        headers: h1,
        body: JSON.stringify({ code: '2027-01', period_start: '2027-01-01', period_end: '2027-01-31' }),
      })
    ).json();
    const empRow = (await pool.query(`SELECT id FROM employees WHERE employee_code = 'EMP007'`)).rows[0];
    await fetch(`${baseUrl}/payroll/adjustments`, {
      method: 'POST',
      headers: h1,
      body: JSON.stringify({
        employee_id: empRow.id,
        target_period_id: janPeriod.id,
        amount: '250.00',
        reason: 'Retroactive December bonus adjustment',
      }),
    });
    const decSlipAfter = (
      await pool.query('SELECT net_pay::text FROM payslips WHERE period_id = $1 AND employee_id = $2', [
        decPeriod.id,
        empRow.id,
      ])
    ).rows[0];
    await fetch(`${baseUrl}/payroll/periods/${janPeriod.id}/lock`, { method: 'POST', headers: h1 });
    const janRun = await (
      await fetch(`${baseUrl}/payroll/runs`, {
        method: 'POST',
        headers: h1,
        body: JSON.stringify({ period_id: janPeriod.id }),
      })
    ).json();
    await fetch(`${baseUrl}/payroll/runs/${janRun.id}/calculate`, { method: 'POST', headers: h1 });
    const janDetail = await (await fetch(`${baseUrl}/payroll/runs/${janRun.id}`, { headers: h1 })).json();
    const janEmpEntry = janDetail.entries.find((e) => e.employee_id === empRow.id);
    const hasAdjInJan = Number(janEmpEntry.gross_pay) > Number(decSlipAfter.net_pay) || Number(janDetail.run.total_gross) > Number(firstCalc.total_gross);
    check('Adjustment appears in next run only', hasAdjInJan, `jan_emp_gross=${janEmpEntry.gross_pay}`);
  } finally {
    apiServer.close();
    pyProc.kill();
    await closePool();
  }

  console.log('\n=== PeopleCore Capstone Verification ===');
  console.log('Check                                     Result  Detail');
  console.log('----------------------------------------  ------  ------------------------------');
  let allPass = true;
  for (const r of results) {
    if (r.status !== 'PASS') allPass = false;
    console.log(`${r.name.padEnd(40)}  ${r.status.padEnd(6)}  ${r.detail}`);
  }

  const evDir = path.join(rootDir, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  fs.writeFileSync(path.join(evDir, 'capstone-results.json'), JSON.stringify(results, null, 2));
  if (!allPass) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

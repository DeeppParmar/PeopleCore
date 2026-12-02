#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function waitHealth(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timeout waiting for ${url}`);
}

async function main() {
  const procs = [];
  const env = { ...process.env };
  const envPath = path.join(rootDir, '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m) env[m[1]] = m[2];
    }
  }

  procs.push(
    spawn('python', ['-m', 'uvicorn', 'app.payroll:app', '--host', '127.0.0.1', '--port', '8001'], {
      cwd: path.join(rootDir, 'py'),
      env,
      stdio: 'ignore',
    })
  );
  procs.push(
    spawn('python', ['-m', 'uvicorn', 'app.analytics:app', '--host', '127.0.0.1', '--port', '8002'], {
      cwd: path.join(rootDir, 'py'),
      env,
      stdio: 'ignore',
    })
  );
  procs.push(
    spawn('node', ['dist/index.js'], {
      cwd: path.join(rootDir, 'api'),
      env,
      stdio: 'ignore',
    })
  );
  procs.push(
    spawn('npx', ['next', 'start', '-p', '3000'], {
      cwd: path.join(rootDir, 'web'),
      env,
      shell: true,
      stdio: 'ignore',
    })
  );

  const checks = [];
  const ok = (name, pass, detail) => checks.push({ name, status: pass ? 'PASS' : 'FAIL', detail });

  try {
    await waitHealth('http://127.0.0.1:8001/health');
    await waitHealth('http://127.0.0.1:8002/health');
    await waitHealth('http://127.0.0.1:4000/ready');
    await waitHealth('http://127.0.0.1:3000/api/health');
    ok('All 4 live services healthy', true, '8001, 8002, 4000, 3000');

    // Verify all web routes render 200 OK
    const routes = ['/', '/login', '/attendance', '/leave', '/payslips', '/performance', '/manager', '/hr', '/payroll', '/analytics', '/admin'];
    let all200 = true;
    for (const r of routes) {
      const resp = await fetch(`http://127.0.0.1:3000${r}`);
      if (resp.status !== 200) all200 = false;
    }
    ok('All 11 Next.js routes serve 200 OK', all200, `${routes.length} routes`);

    // Verify OpenAPI /docs and /metrics
    const docsRes = await fetch('http://127.0.0.1:4000/docs/openapi.yaml');
    const metricsRes = await fetch('http://127.0.0.1:4000/metrics');
    ok('OpenAPI /docs and Prometheus /metrics live', docsRes.ok && metricsRes.ok, `docs=${docsRes.status}, metrics=${metricsRes.status}`);

    // Verify role logins + live Analytics FastAPI + Payslips + RBAC
    const login = async (email) => {
      const r = await fetch('http://127.0.0.1:4000/api/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: env.DEMO_USER_PASSWORD || 'PeopleCore!2026' }),
      });
      const body = await r.json();
      if (!r.ok || !body.accessToken) {
        throw new Error(`Login failed for ${email}: ${r.status} ${JSON.stringify(body)}`);
      }
      return body.accessToken;
    };

    const empTok = await login('employee@peoplecore.local');
    const hrTok = await login('hr@peoplecore.local');
    const p1Tok = await login('payroll1@peoplecore.local');
    const adminTok = await login('admin@peoplecore.local');

    const analyticsRes = await fetch('http://127.0.0.1:4000/api/v1/analytics/overview?as_of=2026-12-02', {
      headers: { authorization: `Bearer ${hrTok}` },
    });
    const analyticsJson = await analyticsRes.json();
    ok(
      'Live FastAPI analytics via API',
      analyticsRes.ok && analyticsJson.headcount_active?.formula,
      `headcount=${analyticsJson.headcount_active?.value}`
    );

    const slipsRes = await fetch('http://127.0.0.1:4000/api/v1/payslips', {
      headers: { authorization: `Bearer ${empTok}` },
    });
    const slipsJson = await slipsRes.json();
    ok('Employee own payslips loaded', slipsRes.ok && slipsJson.items.length >= 1, `count=${slipsJson.items.length}`);

    const hrSalaryBlocked = await fetch('http://127.0.0.1:4000/api/v1/payroll/runs', {
      headers: { authorization: `Bearer ${hrTok}` },
    });
    const adminSalaryBlocked = await fetch('http://127.0.0.1:4000/api/v1/salary/employees/' + slipsJson.items[0].employee_id, {
      headers: { authorization: `Bearer ${adminTok}` },
    });
    const adminOtherPayslipBlocked = await fetch('http://127.0.0.1:4000/api/v1/payslips/' + slipsJson.items[0].id, {
      headers: { authorization: `Bearer ${adminTok}` },
    });
    const payrollOtherDocBlocked = await fetch('http://127.0.0.1:4000/api/v1/documents?employee_id=' + slipsJson.items[0].employee_id, {
      headers: { authorization: `Bearer ${p1Tok}` },
    });
    const payrollReviewCycleBlocked = await fetch('http://127.0.0.1:4000/api/v1/performance/cycles', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${p1Tok}` },
      body: JSON.stringify({ name: 'Blocked', period_start: '2027-01-01', period_end: '2027-06-30' }),
    });
    ok(
      'Live least-privilege enforcement',
      hrSalaryBlocked.status === 403 &&
        adminSalaryBlocked.status === 403 &&
        adminOtherPayslipBlocked.status === 404 &&
        payrollOtherDocBlocked.status === 404 &&
        payrollReviewCycleBlocked.status === 403,
      `hr->payroll=${hrSalaryBlocked.status}, admin->salary=${adminSalaryBlocked.status}, admin->otherPayslip=${adminOtherPayslipBlocked.status}, payroll->otherDoc=${payrollOtherDocBlocked.status}, payroll->cycle=${payrollReviewCycleBlocked.status}`
    );
  } finally {
    for (const p of procs) {
      try {
        p.kill();
      } catch {}
    }
    if (process.platform === 'win32') {
      spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(rootDir, 'scripts', 'stop.ps1')], {
        stdio: 'ignore',
      });
    }
  }

  console.log('\n=== PeopleCore Live Stack Verification ===');
  for (const c of checks) {
    console.log(`${c.name.padEnd(38)} ${c.status.padEnd(6)} ${c.detail}`);
  }
  fs.writeFileSync(path.join(rootDir, 'evidence', 'live-verify.json'), JSON.stringify(checks, null, 2));
  if (checks.some((c) => c.status !== 'PASS')) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

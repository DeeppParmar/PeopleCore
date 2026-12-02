import http from 'node:http';
import request from 'supertest';
import { config } from '../config.js';
import { createApp } from '../app.js';
import { closePool, getPool, setActivePool } from '../db/pool.js';
import { runMigrations } from '../db/migrate.js';
import { seedDatabase } from '../db/seed.js';
import { sha256Hex } from '../lib/ids.js';
import { recordPunch } from '../services/attendanceService.js';
import { runMonthlyLeaveAccrual } from '../services/leaveService.js';
import { executeIdempotentJob, runOffboardingProcessor, runOutboxDispatcher } from '../services/workerService.js';
import type { TestHarness } from './harness.js';

export function registerIntegrationSuite(h: TestHarness) {
  h.describe('PeopleCore Integration & Concurrency Suite', () => {
    const app = createApp();
    let pyMockServer: http.Server;

    async function loginAs(email: string) {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email, password: config.demoUserPassword });
      h.expect(res.status, `Login ${email}`).toBe(200);
      return res.body as {
        accessToken: string;
        refreshToken: string;
        user: { id: string; employeeId: string; roles: string[] };
      };
    }

    h.beforeAll(async () => {
      process.env.DATABASE_URL = 'memory://pg';
      config.databaseUrl = 'memory://pg';
      setActivePool(null);
      await runMigrations();
      await seedDatabase();

      pyMockServer = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          if (req.url === '/calculate') {
            const entries = (body.employees ?? []).map((emp: Record<string, unknown>) => {
              const base = Number(emp.base_salary ?? 5000);
              const adjs = (emp.adjustments as Array<{ id: string; amount: string; reason: string }>) ?? [];
              const adjTotal = adjs.reduce((s, a) => s + Number(a.amount), 0);
              const gross = (base + adjTotal).toFixed(2);
              const net = Math.max(0, Number(gross) - 100).toFixed(2);
              return {
                employee_id: emp.employee_id,
                employee_code: emp.employee_code,
                basis_days: 22,
                active_days: 22,
                gross_pay: gross,
                total_allowances: '0.00',
                overtime_pay: '0.00',
                unpaid_leave_deduction: '0.00',
                tax_deduction: '100.00',
                other_deductions: '0.00',
                net_pay: net,
                prev_net_pay: emp.prev_net_pay ?? null,
                variance_pct: null,
                variance_flag: false,
                calc_hash: sha256Hex(`${emp.employee_id}:${net}`),
                lines: [
                  { code: 'BASE', label: 'Base Salary', line_type: 'EARNING', amount: base.toFixed(2), formula_note: 'base' },
                  ...adjs.map((a) => ({
                    code: `ADJ-${a.id.slice(0, 8)}`,
                    label: `Adjustment: ${a.reason}`,
                    line_type: 'ADJUSTMENT',
                    amount: Number(a.amount).toFixed(2),
                    formula_note: 'adj',
                  })),
                  { code: 'TAX', label: 'Synthetic Income Tax', line_type: 'TAX', amount: '100.00', formula_note: 'tax' },
                ],
              };
            });
            const totalGross = entries.reduce((s: number, e: { gross_pay: string }) => s + Number(e.gross_pay), 0).toFixed(2);
            const totalNet = entries.reduce((s: number, e: { net_pay: string }) => s + Number(e.net_pay), 0).toFixed(2);
            const calcHash = sha256Hex(JSON.stringify({ snapshot_hash: body.snapshot_hash, entries }));
            res.setHeader('content-type', 'application/json');
            res.end(
              JSON.stringify({
                period_code: body.period_code,
                snapshot_hash: body.snapshot_hash,
                calc_hash: calcHash,
                employee_count: entries.length,
                total_gross: totalGross,
                total_deductions: (Number(totalGross) - Number(totalNet)).toFixed(2),
                total_net: totalNet,
                is_synthetic_label: 'Synthetic rules - not real tax law',
                entries,
              })
            );
            return;
          }
          if (req.url === '/analyze') {
            res.setHeader('content-type', 'application/json');
            res.end(
              JSON.stringify({
                as_of: body.as_of,
                scope: body.scope,
                headcount_active: { value: body.employees?.length ?? 0, unit: 'employees', formula: 'count', numerator: 1, denominator: 1 },
                attendance_rate: { value: 95, unit: '%', formula: 'att', numerator: 19, denominator: 20 },
                leave_utilization: { value: 20, unit: '%', formula: 'lv', numerator: 3, denominator: 15 },
                trailing_12m_attrition: { value: 2, unit: '%', formula: 'attr', numerator: 1, denominator: 50 },
                by_department: [],
                by_location: [],
                monthly_series: [],
              })
            );
            return;
          }
          res.statusCode = 404;
          res.end();
        });
      });

      await new Promise<void>((resolve) => pyMockServer.listen(0, '127.0.0.1', resolve));
      const addr = pyMockServer.address() as { port: number };
      config.payrollServiceUrl = `http://127.0.0.1:${addr.port}`;
      config.analyticsServiceUrl = `http://127.0.0.1:${addr.port}`;
    });

    h.afterAll(async () => {
      await new Promise<void>((resolve) => pyMockServer.close(() => resolve()));
      await closePool();
    });

    h.it('enforces refresh rotation, reuse family revocation, role-change revocation, and login lockout', async () => {
      const empAuth = await loginAs('employee@peoplecore.local');
      const r1 = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: empAuth.refreshToken });
      h.expect(r1.status).toBe(200);
      const rReuse = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: empAuth.refreshToken });
      h.expect(rReuse.status).toBe(401);
      const rAfterReuse = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: r1.body.refreshToken });
      h.expect(rAfterReuse.status).toBe(401);

      const adminAuth = await loginAs('admin@peoplecore.local');
      const empFresh = await loginAs('employee@peoplecore.local');
      const roleUpd = await request(app)
        .put(`/api/v1/admin/users/${empFresh.user.id}/roles`)
        .set('authorization', `Bearer ${adminAuth.accessToken}`)
        .send({ roles: ['employee'] });
      h.expect(roleUpd.status).toBe(200);
      const afterRevoke = await request(app).get('/api/v1/me').set('authorization', `Bearer ${empFresh.accessToken}`);
      h.expect(afterRevoke.status).toBe(401);

      const pool = getPool();
      const targetUser = await pool.query<{ email: string }>(
        `SELECT email FROM users WHERE email LIKE '%@peoplecore.local' AND email NOT IN ('employee@peoplecore.local', 'manager@peoplecore.local', 'hr@peoplecore.local', 'admin@peoplecore.local', 'payroll1@peoplecore.local', 'payroll2@peoplecore.local') LIMIT 1`
      );
      const targetEmail = targetUser.rows[0].email;
      for (let i = 0; i < 5; i++) {
        const bad = await request(app).post('/api/v1/auth/login').send({ email: targetEmail, password: 'WrongPassword!' });
        h.expect(bad.status).toBe(401);
      }
      const locked = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: targetEmail, password: config.demoUserPassword });
      h.expect(locked.status).toBe(403);
      h.expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
      await pool.query('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE email = $1', [targetEmail]);
    });

    h.it('enforces employee lifecycle prerequisites, manager cycle prevention, and offboarding job', async () => {
      const hr = await loginAs('hr@peoplecore.local');
      const pool = getPool();

      const emp58 = (await pool.query<{ id: string }>(`SELECT id FROM employees WHERE employee_code = 'EMP058'`)).rows[0].id;
      const actFail = await request(app)
        .post(`/api/v1/employees/${emp58}/transition`)
        .set('authorization', `Bearer ${hr.accessToken}`)
        .send({ target_status: 'ACTIVE' });
      h.expect(actFail.status).toBe(400);

      const ceo = (await pool.query<{ id: string }>(`SELECT id FROM employees WHERE employee_code = 'EMP001'`)).rows[0].id;
      const mgr = (await pool.query<{ id: string }>(`SELECT id FROM employees WHERE employee_code = 'EMP006'`)).rows[0].id;
      const cycleRes = await request(app)
        .patch(`/api/v1/employees/${ceo}`)
        .set('authorization', `Bearer ${hr.accessToken}`)
        .send({ manager_id: mgr });
      h.expect(cycleRes.status).toBe(400);
      h.expect(cycleRes.body.error.code).toBe('MANAGER_CYCLE');

      const emp59 = (await pool.query<{ id: string }>(`SELECT id FROM employees WHERE employee_code = 'EMP059'`)).rows[0].id;
      const offRes = await runOffboardingProcessor('2026-12-31');
      h.expect(offRes.terminatedCount).toBe(1);
      const emp59After = (await pool.query<{ status: string }>('SELECT status FROM employees WHERE id = $1', [emp59])).rows[0];
      h.expect(emp59After.status).toBe('TERMINATED');
    });

    h.it('enforces attendance punch alternation, DST duration, idempotent client_event_id, corrections, and period lock', async () => {
      const emp = await loginAs('employee@peoplecore.local');
      const mgr = await loginAs('manager@peoplecore.local');

      const p1 = await request(app)
        .post('/api/v1/attendance/punch')
        .set('authorization', `Bearer ${emp.accessToken}`)
        .send({ event_type: 'IN', client_event_id: 'idem-punch-01' });
      h.expect(p1.status).toBe(201);

      const p1Retry = await request(app)
        .post('/api/v1/attendance/punch')
        .set('authorization', `Bearer ${emp.accessToken}`)
        .send({ event_type: 'IN', client_event_id: 'idem-punch-01' });
      h.expect(p1Retry.status).toBe(200);
      h.expect(p1Retry.body.idempotentReplay).toBe(true);

      const doubleIn = await request(app)
        .post('/api/v1/attendance/punch')
        .set('authorization', `Bearer ${emp.accessToken}`)
        .send({ event_type: 'IN', client_event_id: 'idem-punch-02' });
      h.expect(doubleIn.status).toBe(409);

      const pOut = await request(app)
        .post('/api/v1/attendance/punch')
        .set('authorization', `Bearer ${emp.accessToken}`)
        .send({ event_type: 'OUT', client_event_id: 'idem-punch-03' });
      h.expect(pOut.status).toBe(201);

      // Europe/Berlin March DST changeover (2026-03-29): test on EMP020 (clean chronological history)
      const pool = getPool();
      const emp20Res = await pool.query<{ id: string; user_id: string }>(
        `SELECT id, user_id FROM employees WHERE employee_code = 'EMP020'`
      );
      const dstActor = {
        userId: emp20Res.rows[0].user_id,
        employeeId: emp20Res.rows[0].id,
        email: 'emp20@peoplecore.local',
        roles: ['employee' as const],
        permissions: new Set(['attendance:self:punch' as const]),
        requestId: 'dst-test',
      };
      // Set EMP020 location to BER (Europe/Berlin) for DST test
      await pool.query(
        `UPDATE employees SET location_id = (SELECT id FROM locations WHERE code = 'BER') WHERE id = $1`,
        [dstActor.employeeId]
      );
      await recordPunch(dstActor, 'IN', 'dst-in-2026', new Date('2026-03-29T00:00:00Z'));
      const dstOut = await recordPunch(dstActor, 'OUT', 'dst-out-2026', new Date('2026-03-29T06:00:00Z'));
      h.expect((dstOut.day as { worked_minutes: number }).worked_minutes).toBe(300);

      const lockedCorr = await request(app)
        .post('/api/v1/attendance/corrections')
        .set('authorization', `Bearer ${emp.accessToken}`)
        .send({
          work_date: '2026-11-05',
          requested_type: 'OUT',
          requested_out_at: '2026-11-05T18:00:00Z',
          reason: 'Trying locked period correction',
        });
      h.expect(lockedCorr.status).toBe(409);
      h.expect(lockedCorr.body.error.code).toBe('PERIOD_LOCKED');

      const corrList = await request(app)
        .get('/api/v1/attendance/corrections?scope=team')
        .set('authorization', `Bearer ${mgr.accessToken}`);
      const pendingCorr = corrList.body.items.find((c: { status: string }) => c.status === 'PENDING_MANAGER');
      h.expect(pendingCorr).toBeDefined();

      const selfDecide = await request(app)
        .post(`/api/v1/attendance/corrections/${pendingCorr.id}/decide`)
        .set('authorization', `Bearer ${emp.accessToken}`)
        .send({ decision: 'APPROVE' });
      h.expect(selfDecide.status).toBe(403);

      const mgrApprove = await request(app)
        .post(`/api/v1/attendance/corrections/${pendingCorr.id}/decide`)
        .set('authorization', `Bearer ${mgr.accessToken}`)
        .send({ decision: 'APPROVE', note: 'Verified commute' });
      h.expect(mgrApprove.status).toBe(200);
      h.expect(mgrApprove.body.status).toBe('APPROVED');
    });

    h.it('enforces leave overlap EXCLUDE constraint, concurrent approval conflict, balance release, and leap-day accrual', async () => {
      const emp = await loginAs('employee@peoplecore.local');
      const mgr = await loginAs('manager@peoplecore.local');

      const types = await request(app).get('/api/v1/leave/types').set('authorization', `Bearer ${emp.accessToken}`);
      const annualId = types.body.items.find((t: { code: string }) => t.code === 'ANNUAL').id;

      const prev = await request(app)
        .get(`/api/v1/leave/preview?leave_type_id=${annualId}&start_date=2026-12-21&end_date=2026-12-27`)
        .set('authorization', `Bearer ${emp.accessToken}`);
      h.expect(prev.status).toBe(200);
      h.expect(prev.body.workingDays).toBe(4);

      const [l1, l2] = await Promise.all([
        request(app)
          .post('/api/v1/leave/requests')
          .set('authorization', `Bearer ${emp.accessToken}`)
          .send({ leave_type_id: annualId, start_date: '2026-12-21', end_date: '2026-12-22', reason: 'Year-end break' }),
        request(app)
          .post('/api/v1/leave/requests')
          .set('authorization', `Bearer ${emp.accessToken}`)
          .send({ leave_type_id: annualId, start_date: '2026-12-22', end_date: '2026-12-23', reason: 'Concurrent overlap' }),
      ]);
      h.expect([l1.status, l2.status].sort()).toEqual([201, 409]);

      const winnerId = l1.status === 201 ? l1.body.id : l2.body.id;

      const [a1, a2] = await Promise.all([
        request(app)
          .post(`/api/v1/leave/requests/${winnerId}/decide`)
          .set('authorization', `Bearer ${mgr.accessToken}`)
          .send({ decision: 'APPROVE' }),
        request(app)
          .post(`/api/v1/leave/requests/${winnerId}/decide`)
          .set('authorization', `Bearer ${mgr.accessToken}`)
          .send({ decision: 'APPROVE' }),
      ]);
      h.expect([a1.status, a2.status].sort()).toEqual([200, 409]);

      const disp = await runOutboxDispatcher(20);
      h.expect(disp.dispatched).toBeGreaterThanOrEqual(1);

      const canRes = await request(app)
        .post(`/api/v1/leave/requests/${winnerId}/cancel`)
        .set('authorization', `Bearer ${emp.accessToken}`);
      h.expect(canRes.status).toBe(200);
      h.expect(canRes.body.status).toBe('CANCELLED');

      const acc1 = await runMonthlyLeaveAccrual('2028-02');
      const acc2 = await runMonthlyLeaveAccrual('2028-02');
      h.expect(acc1.accruedCount).toBeGreaterThan(0);
      h.expect(acc2.accruedCount).toBe(0);
    });

    h.it('enforces payroll two-tx flow, maker-checker, verify, bank export, and document magic bytes', async () => {
      const p1 = await loginAs('payroll1@peoplecore.local');
      const p2 = await loginAs('payroll2@peoplecore.local');
      const hr = await loginAs('hr@peoplecore.local');
      const admin = await loginAs('admin@peoplecore.local');
      const pool = getPool();

      const periods = await request(app).get('/api/v1/payroll/periods').set('authorization', `Bearer ${p1.accessToken}`);
      const decPeriod = periods.body.items.find((p: { code: string }) => p.code === '2026-12');
      h.expect(decPeriod.status).toBe('OPEN');

      const lockRes = await request(app)
        .post(`/api/v1/payroll/periods/${decPeriod.id}/lock`)
        .set('authorization', `Bearer ${p1.accessToken}`);
      h.expect(lockRes.status).toBe(200);

      const runCreates = await Promise.all(
        Array.from({ length: 5 }).map(() =>
          request(app)
            .post('/api/v1/payroll/runs')
            .set('authorization', `Bearer ${p1.accessToken}`)
            .send({ period_id: decPeriod.id })
        )
      );
      const runIds = new Set(runCreates.map((r) => r.body.id));
      h.expect(runIds.size).toBe(1);
      const runId = Array.from(runIds)[0];

      const calcRes = await request(app)
        .post(`/api/v1/payroll/runs/${runId}/calculate`)
        .set('authorization', `Bearer ${p1.accessToken}`);
      h.expect(calcRes.status).toBe(200);
      h.expect(calcRes.body.status).toBe('CALCULATED');

      const verRes = await request(app)
        .get(`/api/v1/payroll/runs/${runId}/verify`)
        .set('authorization', `Bearer ${p1.accessToken}`);
      h.expect(verRes.status).toBe(200);
      h.expect(verRes.body.verified).toBe(true);

      const selfApp = await request(app)
        .post(`/api/v1/payroll/runs/${runId}/approve`)
        .set('authorization', `Bearer ${p1.accessToken}`);
      h.expect(selfApp.status).toBe(403);
      h.expect(selfApp.body.error.code).toBe('MAKER_CHECKER_VIOLATION');

      const appRes = await request(app)
        .post(`/api/v1/payroll/runs/${runId}/approve`)
        .set('authorization', `Bearer ${p2.accessToken}`);
      h.expect(appRes.status).toBe(200);

      const recalcFail = await request(app)
        .post(`/api/v1/payroll/runs/${runId}/calculate`)
        .set('authorization', `Bearer ${p1.accessToken}`);
      h.expect(recalcFail.status).toBe(409);

      const finRes = await request(app)
        .post(`/api/v1/payroll/runs/${runId}/finalize`)
        .set('authorization', `Bearer ${p1.accessToken}`);
      h.expect(finRes.status).toBe(200);
      h.expect(finRes.body.status).toBe('FINALIZED');

      const expRes = await request(app)
        .post(`/api/v1/exports/bank/${runId}`)
        .set('authorization', `Bearer ${p1.accessToken}`);
      h.expect(expRes.status).toBe(201);
      h.expect(expRes.body.format).toBe('MOCKBANK v1');

      const dlUrlRes = await request(app)
        .get(`/api/v1/exports/bank/${runId}/download`)
        .set('authorization', `Bearer ${p1.accessToken}`);
      h.expect(dlUrlRes.status).toBe(200);
      h.expect(dlUrlRes.body.url).toContain('local-download');

      const badUpload = await request(app)
        .post('/api/v1/documents')
        .set('authorization', `Bearer ${hr.accessToken}`)
        .attach('file', Buffer.from('MZ-not-a-pdf'), 'bad.pdf');
      h.expect(badUpload.status).toBe(400);

      const goodUpload = await request(app)
        .post('/api/v1/documents')
        .set('authorization', `Bearer ${hr.accessToken}`)
        .attach('file', Buffer.from('%PDF-1.4\n%Synthetic PeopleCore Document\n'), 'id-proof.pdf');
      h.expect(goodUpload.status).toBe(201);

      const docDl = await request(app)
        .get(`/api/v1/documents/${goodUpload.body.id}/download-url`)
        .set('authorization', `Bearer ${hr.accessToken}`);
      h.expect(docDl.status).toBe(200);

      const j1 = await executeIdempotentJob('housekeeping', '2026-12-02');
      const j2 = await executeIdempotentJob('housekeeping', '2026-12-02');
      h.expect(j1.status).toBe('SUCCEEDED');
      h.expect(j2.status).toBe('SKIPPED_DUPLICATE');

      const accessLogs = await request(app)
        .get('/api/v1/audit/access-logs')
        .set('authorization', `Bearer ${admin.accessToken}`);
      h.expect(accessLogs.status).toBe(200);
      h.expect(accessLogs.body.items.length).toBeGreaterThanOrEqual(2);

      const salLogs = await pool.query<{ diff_json: Record<string, unknown> }>(
        `SELECT diff_json FROM audit_log WHERE entity_type = 'employee_salary'`
      );
      for (const row of salLogs.rows) {
        if (/\d+\.\d{2}/.test(JSON.stringify(row.diff_json))) {
          throw new Error('Salary amount leaked in audit_log');
        }
      }
    });
  });
}

if (typeof (globalThis as Record<string, unknown>).describe === 'function') {
  const g = globalThis as unknown as {
    describe: TestHarness['describe'];
    it: TestHarness['it'];
    beforeAll: TestHarness['beforeAll'];
    afterAll: TestHarness['afterAll'];
    expect: (a: unknown) => {
      toBe: (e: unknown) => void;
      not: { toBe: (e: unknown) => void };
      toEqual: (e: unknown) => void;
      toBeDefined: () => void;
      toBeGreaterThan: (n: number) => void;
      toBeGreaterThanOrEqual: (n: number) => void;
      toContain: (s: string) => void;
      toMatch: (r: RegExp) => void;
      toThrow: () => void;
    };
  };
  registerIntegrationSuite({
    describe: g.describe,
    it: g.it,
    beforeAll: g.beforeAll,
    afterAll: g.afterAll,
    expect: (a) => {
      const ex = g.expect(a);
      return { ...ex, notToBe: (e) => ex.not.toBe(e) };
    },
  });
}

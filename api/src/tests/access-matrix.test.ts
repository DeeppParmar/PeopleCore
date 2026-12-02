import request from 'supertest';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { createApp } from '../app.js';
import { closePool, getPool, setActivePool } from '../db/pool.js';
import { runMigrations } from '../db/migrate.js';
import { seedDatabase } from '../db/seed.js';
import { getPermissionsForRoles, hasAnyPermission, ROLES, ROUTE_REGISTRY, type Role } from '../security/permissions.js';
import type { TestHarness } from './harness.js';

const FORBIDDEN_SALARY_KEYS = new Set([
  'base_salary',
  'gross_pay',
  'net_pay',
  'tax_deduction',
  'overtime_pay',
  'unpaid_leave_deduction',
  'total_gross',
  'total_net',
]);

function deepScanKeys(obj: unknown, pathSoFar = ''): string[] {
  const hits: string[] = [];
  if (!obj || typeof obj !== 'object') return hits;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => hits.push(...deepScanKeys(item, `${pathSoFar}[${idx}]`)));
    return hits;
  }
  for (const [k, v] of Object.entries(obj)) {
    const nextPath = pathSoFar ? `${pathSoFar}.${k}` : k;
    if (FORBIDDEN_SALARY_KEYS.has(k)) hits.push(nextPath);
    hits.push(...deepScanKeys(v, nextPath));
  }
  return hits;
}

export function registerAccessMatrixSuite(h: TestHarness) {
  h.describe('RBAC Route Registry Matrix & Salary Visibility Isolation', () => {
    const app = createApp();
    const tokensByRole: Partial<Record<Role, string>> = {};

    h.beforeAll(async () => {
      process.env.DATABASE_URL = 'memory://pg';
      config.databaseUrl = 'memory://pg';
      setActivePool(null);
      await runMigrations();
      await seedDatabase();

      const pool = getPool();
      const roleEmailMap: Record<Role, string> = {
        employee: 'employee@peoplecore.local',
        manager: 'manager@peoplecore.local',
        hr_officer: 'hr@peoplecore.local',
        payroll_specialist: 'payroll1@peoplecore.local',
        administrator: 'admin@peoplecore.local',
      };

      for (const role of ROLES) {
        const r = await pool.query<{ id: string; employee_id: string; email: string; token_version: number }>(
          `SELECT u.id, e.id AS employee_id, u.email, u.token_version
           FROM users u JOIN employees e ON e.user_id = u.id WHERE u.email = $1`,
          [roleEmailMap[role]]
        );
        const u = r.rows[0];
        tokensByRole[role] = jwt.sign(
          { sub: u.id, empId: u.employee_id, email: u.email, tv: u.token_version },
          config.jwtSecret,
          { expiresIn: 900 }
        );
      }
    });

    h.afterAll(async () => {
      await closePool();
    });

    h.it('verifies every route in ROUTE_REGISTRY x all 5 roles + unauthenticated', async () => {
      h.expect(ROUTE_REGISTRY.length).toBeGreaterThanOrEqual(50);
      const dummyId = '00000000-0000-0000-0000-000000000099';

      for (const route of ROUTE_REGISTRY) {
        const concretePath = route.path.replace(/:[a-zA-Z0-9_]+/g, dummyId);
        const method = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';

        if (route.permission !== null) {
          const unauthRes = await request(app)[method](concretePath).send({});
          h.expect(unauthRes.status, `Unauth ${route.id}`).toBe(401);
        }

        for (const role of ROLES) {
          if (route.permission === null) continue;
          const effectiveRoles: Role[] = role === 'employee' ? ['employee'] : ['employee', role];
          const perms = getPermissionsForRoles(effectiveRoles);
          const allowed = hasAnyPermission(perms, route.permission);
          const agent = request(app);
          const res = await agent[method](concretePath)
            .set('authorization', `Bearer ${tokensByRole[role]}`)
            .send({});

          if (!allowed) {
            h.expect(res.status, `Forbidden ${route.id} for role ${role}`).toBe(403);
          } else {
            h.expect(res.status, `Allowed ${route.id} for role ${role}`).notToBe(401);
            h.expect(res.status, `Allowed ${route.id} for role ${role}`).notToBe(403);
          }
        }
      }
    });

    h.it('deep-scans non-payroll endpoints to prove salary fields never leak', async () => {
      for (const role of ['employee', 'manager', 'hr_officer', 'administrator'] as Role[]) {
        const tok = tokensByRole[role]!;
        for (const ep of ['/api/v1/me', '/api/v1/employees']) {
          const res = await request(app).get(ep).set('authorization', `Bearer ${tok}`);
          h.expect(res.status).toBe(200);
          h.expect(deepScanKeys(res.body)).toEqual([]);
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
  registerAccessMatrixSuite({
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

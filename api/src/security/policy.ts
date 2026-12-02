import type { DbClient } from '../db/pool.js';
import { NotFoundError } from '../lib/errors.js';
import type { Role, Permission } from './permissions.js';

export interface AuthActor {
  userId: string;
  employeeId: string;
  email: string;
  roles: Role[];
  permissions: Set<Permission>;
  requestId: string;
}

export async function isDirectReport(db: DbClient, managerEmployeeId: string, targetEmployeeId: string): Promise<boolean> {
  const res = await db.query<{ ok: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM employees WHERE id = $1 AND manager_id = $2) AS ok',
    [targetEmployeeId, managerEmployeeId]
  );
  return Boolean(res.rows[0]?.ok);
}

export async function getDirectReportIds(db: DbClient, managerEmployeeId: string): Promise<string[]> {
  const res = await db.query<{ id: string }>('SELECT id FROM employees WHERE manager_id = $1', [managerEmployeeId]);
  return res.rows.map((r) => r.id);
}

/**
 * Shared resource access check. Records an actor may not see MUST return 404 (not 403) to avoid existence leaks.
 */
export async function assertCanAccessEmployee(
  db: DbClient,
  actor: AuthActor,
  targetEmployeeId: string,
  options: { allowAllWith?: Permission[]; allowDirectReportWith?: Permission[] }
): Promise<'self' | 'direct_report' | 'any'> {
  if (actor.employeeId === targetEmployeeId) {
    return 'self';
  }
  if (options.allowAllWith && options.allowAllWith.some((p) => actor.permissions.has(p))) {
    return 'any';
  }
  if (options.allowDirectReportWith && options.allowDirectReportWith.some((p) => actor.permissions.has(p))) {
    const direct = await isDirectReport(db, actor.employeeId, targetEmployeeId);
    if (direct) return 'direct_report';
  }
  throw new NotFoundError('Record not found');
}

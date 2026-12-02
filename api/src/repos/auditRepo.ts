import type { DbClient } from '../db/pool.js';
import type { AuthActor } from '../security/policy.js';

export async function writeAuditLog(
  db: DbClient,
  params: {
    actorUserId: string | null;
    actorRoles: string[];
    action: string;
    entityType: string;
    entityId: string;
    diff?: Record<string, unknown> | null;
    requestId?: string;
  }
): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (actor_user_id, actor_roles, action, entity_type, entity_id, diff_json, request_id)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [
      params.actorUserId,
      params.actorRoles,
      params.action,
      params.entityType,
      params.entityId,
      params.diff ? JSON.stringify(params.diff) : null,
      params.requestId ?? null,
    ]
  );
}

/**
 * Salary audit rule: NEVER log salary values, only { field, changed: true }.
 */
export async function writeSalaryAuditLog(
  db: DbClient,
  actor: AuthActor,
  employeeId: string,
  changedFields: string[]
): Promise<void> {
  const sanitized: Record<string, { changed: true }> = {};
  for (const field of changedFields) {
    sanitized[field] = { changed: true };
  }
  await writeAuditLog(db, {
    actorUserId: actor.userId,
    actorRoles: actor.roles,
    action: 'SALARY_UPDATED',
    entityType: 'employee_salary',
    entityId: employeeId,
    diff: sanitized,
    requestId: actor.requestId,
  });
}

export async function writeAccessAuditLog(
  db: DbClient,
  actor: AuthActor,
  params: {
    resourceType: 'salary' | 'payslip' | 'review' | 'document' | 'bank_export';
    resourceId: string;
    employeeId?: string | null;
    action: string;
  }
): Promise<void> {
  await db.query(
    `INSERT INTO audit_access_log (actor_user_id, actor_roles, resource_type, resource_id, employee_id, action, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      actor.userId,
      actor.roles,
      params.resourceType,
      params.resourceId,
      params.employeeId ?? null,
      params.action,
      actor.requestId,
    ]
  );
}

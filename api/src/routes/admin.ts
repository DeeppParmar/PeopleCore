import { Router } from 'express';
import { z } from 'zod';
import { getPool, withTransaction } from '../db/pool.js';
import { NotFoundError, ValidationError } from '../lib/errors.js';
import { uuidSchema } from '../lib/ids.js';
import { requireRoute } from '../middleware/auth.js';
import { writeAuditLog } from '../repos/auditRepo.js';
import { ROLES, type Role } from '../security/permissions.js';

export const adminRouter = Router();

adminRouter.get('/users', requireRoute('admin.users.list'), async (req, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const offset = Math.max(Number(req.query.cursor ?? 0), 0);
    const pool = getPool();
    const rows = await pool.query<{
      id: string;
      email: string;
      is_active: boolean;
      locked_until: string | null;
      employee_id: string;
      employee_code: string;
      full_name: string;
      employee_status: string;
      roles: Role[];
    }>(
      `SELECT u.id, u.email, u.is_active, u.locked_until,
              e.id AS employee_id, e.employee_code,
              e.first_name || ' ' || e.last_name AS full_name,
              e.status AS employee_status,
              COALESCE(array_agg(ur.role ORDER BY ur.role) FILTER (WHERE ur.role IS NOT NULL), ARRAY[]::text[]) AS roles
       FROM users u
       JOIN employees e ON e.user_id = u.id
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       GROUP BY u.id, e.id
       ORDER BY e.employee_code ASC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    res.json({
      items: rows.rows,
      nextCursor: rows.rows.length === limit ? String(offset + limit) : null,
    });
  } catch (err) {
    next(err);
  }
});

const rolesBodySchema = z.object({
  roles: z.array(z.enum(ROLES)).min(1),
});

adminRouter.put('/users/:id/roles', requireRoute('admin.users.roles'), async (req, res, next) => {
  try {
    const userId = uuidSchema.parse(req.params.id);
    const body = rolesBodySchema.parse(req.body);
    const uniqueRoles = Array.from(new Set(body.roles));
    if (!uniqueRoles.includes('employee')) {
      throw new ValidationError('Every user must retain the base employee role');
    }

    const actor = req.actor!;
    const updated = await withTransaction(async (client) => {
      const exists = await client.query<{ id: string }>('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
      if (!exists.rows[0]) throw new NotFoundError('User not found');

      const prevRoles = (await client.query<{ role: string }>('SELECT role FROM user_roles WHERE user_id = $1', [userId])).rows.map(
        (r) => r.role
      );

      await client.query('DELETE FROM user_roles WHERE user_id = $1', [userId]);
      for (const role of uniqueRoles) {
        await client.query('INSERT INTO user_roles (user_id, role) VALUES ($1, $2)', [userId, role]);
      }

      // Revoke active sessions immediately on role change
      await client.query('UPDATE users SET token_version = token_version + 1, updated_at = now() WHERE id = $1', [userId]);
      await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);

      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'USER_ROLES_UPDATED',
        entityType: 'user',
        entityId: userId,
        diff: { previousRoles: prevRoles, newRoles: uniqueRoles },
        requestId: actor.requestId,
      });

      return { userId, roles: uniqueRoles };
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/config', requireRoute('admin.config.get'), async (_req, res, next) => {
  try {
    const pool = getPool();
    const rows = await pool.query<{ key: string; value_json: unknown; updated_at: string }>(
      'SELECT key, value_json, updated_at FROM system_config ORDER BY key ASC'
    );
    res.json({ items: rows.rows });
  } catch (err) {
    next(err);
  }
});

adminRouter.put('/config/:key', requireRoute('admin.config.put'), async (req, res, next) => {
  try {
    const key = z.string().min(2).max(64).parse(req.params.key);
    const value = z.record(z.unknown()).parse(req.body);
    const actor = req.actor!;
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO system_config (key, value_json, updated_at) VALUES ($1, $2::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = now()`,
        [key, JSON.stringify(value)]
      );
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'SYSTEM_CONFIG_UPDATED',
        entityType: 'system_config',
        entityId: key,
        diff: { key, value },
        requestId: actor.requestId,
      });
    });
    res.json({ key, value });
  } catch (err) {
    next(err);
  }
});

export const auditRouter = Router();

auditRouter.get('/logs', requireRoute('audit.logs.list'), async (req, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const offset = Math.max(Number(req.query.cursor ?? 0), 0);
    const entityType = typeof req.query.entity_type === 'string' && req.query.entity_type ? req.query.entity_type : null;
    const pool = getPool();
    const rows = await pool.query(
      `SELECT id, actor_user_id, actor_roles, action, entity_type, entity_id, diff_json, request_id, created_at
       FROM audit_log
       WHERE ($1::text IS NULL OR entity_type = $1)
       ORDER BY id DESC
       LIMIT $2 OFFSET $3`,
      [entityType, limit, offset]
    );
    res.json({
      items: rows.rows,
      nextCursor: rows.rows.length === limit ? String(offset + limit) : null,
    });
  } catch (err) {
    next(err);
  }
});

auditRouter.get('/access-logs', requireRoute('audit.access.list'), async (req, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const offset = Math.max(Number(req.query.cursor ?? 0), 0);
    const resourceType =
      typeof req.query.resource_type === 'string' && req.query.resource_type ? req.query.resource_type : null;
    const pool = getPool();
    const rows = await pool.query(
      `SELECT id, actor_user_id, actor_roles, resource_type, resource_id, employee_id, action, request_id, created_at
       FROM audit_access_log
       WHERE ($1::text IS NULL OR resource_type = $1)
       ORDER BY id DESC
       LIMIT $2 OFFSET $3`,
      [resourceType, limit, offset]
    );
    res.json({
      items: rows.rows,
      nextCursor: rows.rows.length === limit ? String(offset + limit) : null,
    });
  } catch (err) {
    next(err);
  }
});

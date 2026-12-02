import { Router } from 'express';
import { z } from 'zod';
import { getPool, withTransaction } from '../db/pool.js';
import { NotFoundError } from '../lib/errors.js';
import { requireRoute } from '../middleware/auth.js';
import { writeAuditLog } from '../repos/auditRepo.js';
import { serializeDirectoryEmployee, type RawEmployeeRow } from '../security/dtos.js';

export const meRouter = Router();

meRouter.get('/', requireRoute('me.get'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const pool = getPool();
    const empRes = await pool.query<RawEmployeeRow>(
      `SELECT e.*, d.name AS department_name, l.name AS location_name, l.timezone AS location_timezone,
              m.first_name || ' ' || m.last_name AS manager_name,
              p.dob::text, p.personal_phone, p.address, p.bank_account_ref
       FROM employees e
       JOIN departments d ON d.id = e.department_id
       JOIN locations l ON l.id = e.location_id
       LEFT JOIN employees m ON m.id = e.manager_id
       LEFT JOIN employee_private p ON p.employee_id = e.id
       WHERE e.id = $1`,
      [actor.employeeId]
    );
    const emp = empRes.rows[0];
    if (!emp) throw new NotFoundError('Employee profile not found');

    const reportsRes = await pool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM employees WHERE manager_id = $1 AND status <> 'TERMINATED'`,
      [actor.employeeId]
    );

    res.json({
      user: {
        id: actor.userId,
        employeeId: actor.employeeId,
        email: actor.email,
        roles: actor.roles,
        permissions: Array.from(actor.permissions),
        directReportCount: Number(reportsRes.rows[0]?.cnt ?? 0),
      },
      employee: serializeDirectoryEmployee(emp, actor),
    });
  } catch (err) {
    next(err);
  }
});

const updatePrivateSchema = z.object({
  personal_phone: z.string().min(5).max(40).optional(),
  address: z.string().min(3).max(200).optional(),
});

meRouter.patch('/private', requireRoute('me.update_private'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const body = updatePrivateSchema.parse(req.body);
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE employee_private
         SET personal_phone = COALESCE($2, personal_phone),
             address = COALESCE($3, address),
             updated_at = now()
         WHERE employee_id = $1`,
        [actor.employeeId, body.personal_phone ?? null, body.address ?? null]
      );
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'EMPLOYEE_PRIVATE_UPDATED',
        entityType: 'employee_private',
        entityId: actor.employeeId,
        diff: { updatedFields: Object.keys(body) },
        requestId: actor.requestId,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

import { Router } from 'express';
import { getPool, withTransaction } from '../db/pool.js';
import { ConflictError, NotFoundError } from '../lib/errors.js';
import { sha256Hex, uuidSchema } from '../lib/ids.js';
import { fromCents, toCents } from '../lib/money.js';
import { requireRoute } from '../middleware/auth.js';
import { runWithIdempotency } from '../middleware/idempotency.js';
import { writeAccessAuditLog, writeAuditLog } from '../repos/auditRepo.js';
import { createPresignedDownloadUrl, putObject } from '../services/storageService.js';

export const exportsRouter = Router();

/**
 * MOCKBANK v1 CSV export: idempotent per runId, synthetic account tokens only.
 */
exportsRouter.post('/bank/:runId', requireRoute('exports.bank.create'), async (req, res, next) => {
  try {
    const runId = uuidSchema.parse(req.params.runId);
    const actor = req.actor!;

    await runWithIdempotency(req, res, `export:bank:${runId}`, { runId }, async () => {
      const batch = await withTransaction(async (client) => {
        const runRes = await client.query<{ id: string; status: string; period_code: string }>(
          `SELECT pr.id, pr.status, pp.code AS period_code
           FROM payroll_runs pr JOIN payroll_periods pp ON pp.id = pr.period_id
           WHERE pr.id = $1 FOR UPDATE`,
          [runId]
        );
        const run = runRes.rows[0];
        if (!run) throw new NotFoundError('Payroll run not found');

        const existing = await client.query('SELECT * FROM bank_export_batches WHERE run_id = $1', [runId]);
        if (existing.rows[0]) {
          return { batch: existing.rows[0], created: false };
        }

        if (run.status !== 'FINALIZED' && run.status !== 'EXPORTED') {
          throw new ConflictError('Payroll run must be FINALIZED before bank export', 'INVALID_TRANSITION');
        }

        const payRes = await client.query<{
          payment_ref: string;
          employee_code: string;
          bank_account_ref: string;
          amount: string;
        }>(
          `SELECT pp.payment_ref, e.employee_code, pp.bank_account_ref, pp.amount::text
           FROM payroll_payments pp
           JOIN employees e ON e.id = pp.employee_id
           WHERE pp.run_id = $1
           ORDER BY e.employee_code ASC`,
          [runId]
        );

        let totalCents = 0;
        const lines: string[] = [
          '# MOCKBANK v1 - NOT A REAL BANKING INSTRUCTION - SYNTHETIC SANDBOX DATA',
          'payment_ref,employee_code,bank_account_ref,amount,currency',
        ];

        for (const p of payRes.rows) {
          totalCents += toCents(p.amount);
          lines.push(`${p.payment_ref},${p.employee_code},${p.bank_account_ref},${p.amount},USD`);
        }

        const totalAmount = fromCents(totalCents);
        const controlHash = sha256Hex(lines.join('\n'));
        lines.push(`# TRAILER,record_count=${payRes.rows.length},total_amount=${totalAmount},control_hash=${controlHash}`);

        const csvContent = lines.join('\n') + '\n';
        const objectKey = `bank-exports/${run.period_code}/mockbank-${runId}.csv`;
        await putObject(objectKey, Buffer.from(csvContent, 'utf8'), 'text/csv');

        const ins = await client.query(
          `INSERT INTO bank_export_batches (run_id, format, object_key, record_count, total_amount, control_hash, created_by)
           VALUES ($1, 'MOCKBANK v1', $2, $3, $4, $5, $6) RETURNING *`,
          [runId, objectKey, payRes.rows.length, totalAmount, controlHash, actor.userId]
        );

        await client.query(`UPDATE payroll_runs SET status = 'EXPORTED', exported_by = $2, exported_at = now() WHERE id = $1`, [
          runId,
          actor.userId,
        ]);
        await client.query(`UPDATE payroll_payments SET status = 'EXPORTED', updated_at = now() WHERE run_id = $1`, [runId]);

        await writeAuditLog(client, {
          actorUserId: actor.userId,
          actorRoles: actor.roles,
          action: 'BANK_EXPORT_CREATED',
          entityType: 'bank_export_batch',
          entityId: ins.rows[0].id as string,
          diff: { run_id: runId, record_count: payRes.rows.length, total_amount: totalAmount, mock: true },
          requestId: actor.requestId,
        });

        return { batch: ins.rows[0], created: true };
      });

      return { status: batch.created ? 201 : 200, body: batch.batch };
    });
  } catch (err) {
    next(err);
  }
});

exportsRouter.get('/bank/:runId/download', requireRoute('exports.bank.download'), async (req, res, next) => {
  try {
    const runId = uuidSchema.parse(req.params.runId);
    const actor = req.actor!;
    const pool = getPool();
    const client = await pool.connect();
    try {
      const r = await client.query<{ id: string; object_key: string; control_hash: string; record_count: number; total_amount: string }>(
        'SELECT id, object_key, control_hash, record_count, total_amount::text FROM bank_export_batches WHERE run_id = $1',
        [runId]
      );
      const batch = r.rows[0];
      if (!batch) throw new NotFoundError('Bank export batch not found for this run');

      const baseUrl = `${req.protocol}://${req.get('host')}`;
      const signed = await createPresignedDownloadUrl(batch.object_key, baseUrl);

      await writeAccessAuditLog(client, actor, {
        resourceType: 'bank_export',
        resourceId: batch.id,
        action: 'DOWNLOAD_BANK_EXPORT_URL',
      });

      res.json({
        batch_id: batch.id,
        format: 'MOCKBANK v1',
        record_count: batch.record_count,
        total_amount: batch.total_amount,
        control_hash: batch.control_hash,
        ...signed,
      });
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

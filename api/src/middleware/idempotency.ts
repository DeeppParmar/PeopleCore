import type { Request, Response } from 'express';
import { getPool } from '../db/pool.js';
import { ConflictError } from '../lib/errors.js';
import { canonicalJson, sha256Hex } from '../lib/ids.js';

export async function runWithIdempotency<T>(
  req: Request,
  res: Response,
  scope: string,
  payloadForHash: unknown,
  handler: () => Promise<{ status: number; body: T }>
): Promise<void> {
  const key = req.header('idempotency-key')?.trim();
  if (!key) {
    const result = await handler();
    res.status(result.status).json(result.body);
    return;
  }

  const pool = getPool();
  const reqHash = sha256Hex(canonicalJson(payloadForHash));
  const existing = await pool.query<{
    request_hash: string;
    status_code: number;
    response_json: T;
    expires_at: string;
  }>(
    `SELECT request_hash, status_code, response_json, expires_at
     FROM idempotency_keys
     WHERE scope = $1 AND key = $2 AND expires_at > now()`,
    [scope, key]
  );

  if (existing.rows[0]) {
    if (existing.rows[0].request_hash !== reqHash) {
      throw new ConflictError('Idempotency-Key reused with different request payload', 'IDEMPOTENCY_CONFLICT');
    }
    res.status(existing.rows[0].status_code).json(existing.rows[0].response_json);
    return;
  }

  const result = await handler();
  await pool.query(
    `INSERT INTO idempotency_keys (scope, key, request_hash, status_code, response_json, expires_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, now() + interval '24 hours')
     ON CONFLICT (scope, key) DO NOTHING`,
    [scope, key, reqHash, result.status, JSON.stringify(result.body)]
  );
  res.status(result.status).json(result.body);
}

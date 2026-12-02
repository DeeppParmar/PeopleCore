import argon2 from 'argon2';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { getPool, withTransaction } from '../db/pool.js';
import { ForbiddenError, UnauthorizedError } from '../lib/errors.js';
import { sha256Hex } from '../lib/ids.js';
import { writeAuditLog } from '../repos/auditRepo.js';
import { getPermissionsForRoles, type Role } from '../security/permissions.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const ACCESS_TOKEN_TTL_SEC = 15 * 60;
const REFRESH_TOKEN_TTL_DAYS = 7;

function signAccessToken(userId: string, employeeId: string, email: string, tokenVersion: number): string {
  return jwt.sign({ sub: userId, empId: employeeId, email, tv: tokenVersion }, config.jwtSecret, {
    expiresIn: ACCESS_TOKEN_TTL_SEC,
  });
}

function generateRefreshToken(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export async function loginWithPassword(
  email: string,
  password: string,
  requestId: string
): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: { id: string; employeeId: string; email: string; roles: Role[]; permissions: string[] };
}> {
  const pool = getPool();
  const normalizedEmail = email.trim().toLowerCase();

  const res = await pool.query<{
    id: string;
    email: string;
    password_hash: string;
    is_active: boolean;
    failed_login_attempts: number;
    locked_until: string | null;
    token_version: number;
    employee_id: string;
    employee_status: string;
  }>(
    `SELECT u.id, u.email, u.password_hash, u.is_active, u.failed_login_attempts, u.locked_until,
            u.token_version, e.id AS employee_id, e.status AS employee_status
     FROM users u
     JOIN employees e ON e.user_id = u.id
     WHERE lower(u.email) = $1`,
    [normalizedEmail]
  );

  const user = res.rows[0];
  if (!user) {
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (!user.is_active || user.employee_status === 'TERMINATED') {
    throw new ForbiddenError('Account is inactive or terminated', 'ACCOUNT_INACTIVE');
  }

  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    throw new ForbiddenError('Account temporarily locked due to repeated failed logins', 'ACCOUNT_LOCKED');
  }

  const valid = await argon2.verify(user.password_hash, password);
  if (!valid) {
    const nextAttempts = user.failed_login_attempts + 1;
    const shouldLock = nextAttempts >= MAX_FAILED_ATTEMPTS;
    await pool.query(
      `UPDATE users
       SET failed_login_attempts = $2,
           locked_until = CASE WHEN $3 THEN now() + interval '${LOCKOUT_MINUTES} minutes' ELSE NULL END,
           updated_at = now()
       WHERE id = $1`,
      [user.id, nextAttempts, shouldLock]
    );
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const rolesRes = await pool.query<{ role: Role }>('SELECT role FROM user_roles WHERE user_id = $1', [user.id]);
  const roles = rolesRes.rows.map((r) => r.role);
  const permissions = Array.from(getPermissionsForRoles(roles));

  const rawRefresh = generateRefreshToken();
  const refreshHash = sha256Hex(rawRefresh);
  const familyId = crypto.randomUUID();

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1`,
      [user.id]
    );
    await client.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at)
       VALUES ($1, $2, $3, now() + interval '${REFRESH_TOKEN_TTL_DAYS} days')`,
      [user.id, refreshHash, familyId]
    );
    await writeAuditLog(client, {
      actorUserId: user.id,
      actorRoles: roles,
      action: 'LOGIN_SUCCESS',
      entityType: 'user',
      entityId: user.id,
      requestId,
    });
  });

  const accessToken = signAccessToken(user.id, user.employee_id, user.email, user.token_version);
  return {
    accessToken,
    refreshToken: rawRefresh,
    expiresIn: ACCESS_TOKEN_TTL_SEC,
    user: { id: user.id, employeeId: user.employee_id, email: user.email, roles, permissions },
  };
}

export async function rotateRefreshToken(
  rawToken: string,
  requestId: string
): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
  const tokenHash = sha256Hex(rawToken);
  const pool = getPool();

  const result = await withTransaction(async (client) => {
    const tokRes = await client.query<{
      id: string;
      user_id: string;
      family_id: string;
      expires_at: string;
      revoked_at: string | null;
      replaced_by_hash: string | null;
    }>('SELECT * FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE', [tokenHash]);

    const tok = tokRes.rows[0];
    if (!tok) {
      throw new UnauthorizedError('Invalid refresh token', 'INVALID_REFRESH_TOKEN');
    }

    // Reuse detection: return marker so we commit family revocation outside rolled-back tx
    if (tok.revoked_at !== null || tok.replaced_by_hash !== null) {
      await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [
        tok.family_id,
      ]);
      await writeAuditLog(client, {
        actorUserId: tok.user_id,
        actorRoles: [],
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        entityType: 'user',
        entityId: tok.user_id,
        diff: { familyId: tok.family_id },
        requestId,
      });
      return { reuseDetected: true as const };
    }

    if (new Date(tok.expires_at).getTime() <= Date.now()) {
      throw new UnauthorizedError('Refresh token expired', 'TOKEN_EXPIRED');
    }

    const userRes = await client.query<{
      id: string;
      email: string;
      is_active: boolean;
      token_version: number;
      employee_id: string;
    }>(
      `SELECT u.id, u.email, u.is_active, u.token_version, e.id AS employee_id
       FROM users u JOIN employees e ON e.user_id = u.id WHERE u.id = $1`,
      [tok.user_id]
    );
    const user = userRes.rows[0];
    if (!user || !user.is_active) {
      throw new UnauthorizedError('User inactive', 'ACCOUNT_INACTIVE');
    }

    const nextRaw = generateRefreshToken();
    const nextHash = sha256Hex(nextRaw);

    await client.query('UPDATE refresh_tokens SET revoked_at = now(), replaced_by_hash = $2 WHERE id = $1', [
      tok.id,
      nextHash,
    ]);
    await client.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at)
       VALUES ($1, $2, $3, now() + interval '${REFRESH_TOKEN_TTL_DAYS} days')`,
      [user.id, nextHash, tok.family_id]
    );

    const accessToken = signAccessToken(user.id, user.employee_id, user.email, user.token_version);
    return { reuseDetected: false as const, accessToken, refreshToken: nextRaw, expiresIn: ACCESS_TOKEN_TTL_SEC };
  });

  if (result.reuseDetected) {
    await pool.query('SELECT 1'); // revocation already committed above
    throw new UnauthorizedError('Refresh token reuse detected; session family revoked', 'TOKEN_REUSE');
  }
  return { accessToken: result.accessToken, refreshToken: result.refreshToken, expiresIn: result.expiresIn };
}

export async function revokeUserSessions(userId: string): Promise<void> {
  const pool = getPool();
  await pool.query('UPDATE users SET token_version = token_version + 1, updated_at = now() WHERE id = $1', [userId]);
  await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
}

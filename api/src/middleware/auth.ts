import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { ForbiddenError, UnauthorizedError } from '../lib/errors.js';
import {
  getPermissionsForRoles,
  hasAnyPermission,
  ROUTE_REGISTRY,
  type Role,
} from '../security/permissions.js';
import type { AuthActor } from '../security/policy.js';

declare module 'express-serve-static-core' {
  interface Request {
    actor?: AuthActor;
    matchedRouteId?: string;
  }
}

interface JwtPayload {
  sub: string;
  empId: string;
  email: string;
  tv: number;
}

const routeById = new Map(ROUTE_REGISTRY.map((r) => [r.id, r]));

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.header('authorization');
    if (!header || !header.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing bearer token');
    }
    const token = header.slice(7).trim();
    let decoded: JwtPayload;
    try {
      decoded = jwt.verify(token, config.jwtSecret) as JwtPayload;
    } catch {
      throw new UnauthorizedError('Invalid or expired token');
    }

    const pool = getPool();
    const userRes = await pool.query<{
      id: string;
      email: string;
      is_active: boolean;
      token_version: number;
      employee_id: string;
    }>(
      `SELECT u.id, u.email, u.is_active, u.token_version, e.id AS employee_id
       FROM users u
       JOIN employees e ON e.user_id = u.id
       WHERE u.id = $1`,
      [decoded.sub]
    );

    const user = userRes.rows[0];
    if (!user || !user.is_active || user.token_version !== decoded.tv) {
      throw new UnauthorizedError('Session has been revoked');
    }

    const rolesRes = await pool.query<{ role: Role }>('SELECT role FROM user_roles WHERE user_id = $1', [user.id]);
    const roles = rolesRes.rows.map((r) => r.role);
    const permissions = getPermissionsForRoles(roles);

    req.actor = {
      userId: user.id,
      employeeId: user.employee_id,
      email: user.email,
      roles,
      permissions,
      requestId: req.requestId,
    };
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Enforces that every route is declared in ROUTE_REGISTRY and the caller holds the required permission.
 * Deny by default.
 */
export function requireRoute(routeId: string) {
  const def = routeById.get(routeId);
  if (!def) {
    throw new Error(`Route "${routeId}" is missing from ROUTE_REGISTRY`);
  }

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    req.matchedRouteId = routeId;
    if (def.permission === null) {
      next();
      return;
    }
    await authenticate(req, res, (authErr?: unknown) => {
      if (authErr) {
        next(authErr);
        return;
      }
      if (!req.actor || !hasAnyPermission(req.actor.permissions, def.permission)) {
        next(new ForbiddenError('Insufficient permissions for this operation'));
        return;
      }
      next();
    });
  };
}

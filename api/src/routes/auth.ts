import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { sha256Hex } from '../lib/ids.js';
import { requireRoute } from '../middleware/auth.js';
import { loginWithPassword, rotateRefreshToken } from '../services/authService.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts', requestId: 'rate-limit' } },
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

authRouter.post('/login', loginLimiter, requireRoute('auth.login'), async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const result = await loginWithPassword(body.email, body.password, req.requestId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', requireRoute('auth.refresh'), async (req, res, next) => {
  try {
    const body = refreshSchema.parse(req.body);
    const result = await rotateRefreshToken(body.refreshToken, req.requestId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', requireRoute('auth.logout'), async (req, res, next) => {
  try {
    const body = refreshSchema.partial().parse(req.body ?? {});
    const pool = getPool();
    if (body.refreshToken) {
      const hash = sha256Hex(body.refreshToken);
      await pool.query(
        `UPDATE refresh_tokens SET revoked_at = now()
         WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)
           AND revoked_at IS NULL`,
        [hash]
      );
    } else if (req.actor) {
      await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [
        req.actor.userId,
      ]);
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

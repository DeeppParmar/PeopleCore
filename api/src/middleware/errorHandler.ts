import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

interface PgLikeError {
  code?: string;
  constraint?: string;
  message?: string;
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = req.requestId || 'unknown';

  if (err instanceof AppError) {
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        requestId,
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    const msg = err.errors.map((e) => `${e.path.join('.') || 'body'}: ${e.message}`).join('; ');
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: msg,
        requestId,
      },
    });
    return;
  }

  const pgErr = err as PgLikeError;
  if (pgErr?.code === '23505') {
    res.status(409).json({
      error: {
        code: 'DUPLICATE_CONFLICT',
        message: 'A conflicting record already exists',
        requestId,
      },
    });
    return;
  }
  if (pgErr?.code === '23P01') {
    res.status(409).json({
      error: {
        code: 'OVERLAP_CONFLICT',
        message: 'Date or schedule range overlaps an existing active record',
        requestId,
      },
    });
    return;
  }
  if (pgErr?.code === '23514') {
    res.status(400).json({
      error: {
        code: 'CONSTRAINT_VIOLATION',
        message: 'Operation violates a domain data constraint',
        requestId,
      },
    });
    return;
  }
  if (pgErr?.code === '23503') {
    res.status(400).json({
      error: {
        code: 'INVALID_REFERENCE',
        message: 'Referenced record does not exist',
        requestId,
      },
    });
    return;
  }

  logger.error({ requestId, errName: err instanceof Error ? err.name : 'UnknownError' }, 'unhandled_error');
  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected internal error occurred',
      requestId,
    },
  });
}

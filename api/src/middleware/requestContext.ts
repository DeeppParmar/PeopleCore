import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import { logger } from '../lib/logger.js';
import { httpRequestDuration, httpRequestsTotal } from '../lib/metrics.js';

declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
  }
}

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const requestId = incoming && incoming.trim().length > 0 && incoming.length <= 128 ? incoming.trim() : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);

  const startNs = process.hrtime.bigint();
  res.on('finish', () => {
    const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
    const routeLabel = req.route?.path ? `${req.baseUrl}${req.route.path}` : req.path;
    const statusLabel = String(res.statusCode);
    httpRequestsTotal.inc({ method: req.method, route: routeLabel, status: statusLabel });
    httpRequestDuration.observe({ method: req.method, route: routeLabel, status: statusLabel }, durationSec);
    logger.info(
      {
        requestId,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Math.round(durationSec * 1000),
      },
      'http_request'
    );
  });

  next();
}

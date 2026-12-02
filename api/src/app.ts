import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import helmet from 'helmet';
import { config, REPO_ROOT } from './config.js';
import { getPool } from './db/pool.js';
import { metricsRegistry } from './lib/metrics.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requestContextMiddleware } from './middleware/requestContext.js';
import { adminRouter, auditRouter } from './routes/admin.js';
import { analyticsRouter } from './routes/analytics.js';
import { attendanceRouter } from './routes/attendance.js';
import { authRouter } from './routes/auth.js';
import { documentsRouter } from './routes/documents.js';
import { employeesRouter } from './routes/employees.js';
import { exportsRouter } from './routes/exports.js';
import { jobsRouter } from './routes/jobs.js';
import { leaveRouter } from './routes/leave.js';
import { meRouter } from './routes/me.js';
import { departmentsRouter, holidaysRouter, locationsRouter, shiftsRouter } from './routes/org.js';
import { payrollRouter } from './routes/payroll.js';
import { payslipsRouter } from './routes/payslips.js';
import { performanceRouter } from './routes/performance.js';
import { salaryRouter } from './routes/salary.js';

export function createApp() {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '2mb' }));
  app.use(requestContextMiddleware);

  // Liveness
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'peoplecore-api', env: config.appEnv });
  });

  // Readiness (DB + optional Redis probe)
  app.get('/ready', async (_req, res) => {
    try {
      const pool = getPool();
      await pool.query('SELECT 1');
      res.json({ status: 'ok', db: 'connected' });
    } catch {
      res.status(503).json({ status: 'degraded', db: 'disconnected' });
    }
  });

  app.get('/metrics', async (_req, res) => {
    res.setHeader('content-type', metricsRegistry.contentType);
    res.send(await metricsRegistry.metrics());
  });

  // Serve OpenAPI spec + lightweight Swagger UI at /docs
  app.get('/docs/openapi.yaml', (_req, res) => {
    const specPath = path.join(REPO_ROOT, 'docs', 'openapi.yaml');
    if (!fs.existsSync(specPath)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'OpenAPI spec not generated yet' } });
      return;
    }
    res.setHeader('content-type', 'text/yaml; charset=utf-8');
    res.sendFile(specPath);
  });

  app.get('/docs', (_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><head><title>PeopleCore API Docs</title>
<link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"/></head>
<body><div id="swagger-ui"></div>
<script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({url:'/docs/openapi.yaml',dom_id:'#swagger-ui'});</script></body></html>`);
  });

  const v1 = express.Router();
  v1.use('/auth', authRouter);
  v1.use('/me', meRouter);
  v1.use('/employees', employeesRouter);
  v1.use('/departments', departmentsRouter);
  v1.use('/locations', locationsRouter);
  v1.use('/shifts', shiftsRouter);
  v1.use('/holidays', holidaysRouter);
  v1.use('/attendance', attendanceRouter);
  v1.use('/leave', leaveRouter);
  v1.use('/salary', salaryRouter);
  v1.use('/payroll', payrollRouter);
  v1.use('/payslips', payslipsRouter);
  v1.use('/exports', exportsRouter);
  v1.use('/performance', performanceRouter);
  v1.use('/documents', documentsRouter);
  v1.use('/analytics', analyticsRouter);
  v1.use('/admin', adminRouter);
  v1.use('/audit', auditRouter);
  v1.use('/jobs', jobsRouter);

  app.use('/api/v1', v1);

  app.use((req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: 'Endpoint not found', requestId: req.requestId ?? 'unknown' },
    });
  });

  app.use(errorHandler);
  return app;
}

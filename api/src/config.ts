import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(REPO_ROOT, '.env') });

function readSecretOrEnv(envName: string, fileEnvName: string, fallback = ''): string {
  const filePath = process.env[fileEnvName];
  if (filePath && fs.existsSync(filePath)) {
    return fs.readFileSync(filePath, 'utf8').trim();
  }
  return (process.env[envName] ?? fallback).trim();
}

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  appEnv: process.env.APP_ENV ?? 'local',
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: readSecretOrEnv('DATABASE_URL', 'DATABASE_URL_FILE', 'pglite://./.local-pglite'),
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  payrollServiceUrl: process.env.PAYROLL_SERVICE_URL ?? 'http://localhost:8001',
  analyticsServiceUrl: process.env.ANALYTICS_SERVICE_URL ?? 'http://localhost:8002',
  jwtSecret: readSecretOrEnv('JWT_SECRET', 'JWT_SECRET_FILE', 'local-dev-jwt-secret-change-in-prod-min-32-chars'),
  jwtRefreshSecret: readSecretOrEnv(
    'JWT_REFRESH_SECRET',
    'JWT_REFRESH_SECRET_FILE',
    'local-dev-refresh-secret-change-in-prod-32'
  ),
  pyServiceToken: readSecretOrEnv(
    'PY_SERVICE_TOKEN',
    'PY_SERVICE_TOKEN_FILE',
    'local-dev-py-service-token-32-chars'
  ),
  minioEndpoint: process.env.MINIO_ENDPOINT ?? 'http://localhost:9000',
  minioBucket: process.env.MINIO_BUCKET ?? 'peoplecore-private',
  minioAccessKey: process.env.MINIO_ACCESS_KEY ?? 'minioadmin',
  minioSecretKey: readSecretOrEnv('MINIO_SECRET_KEY', 'MINIO_SECRET_KEY_FILE', 'minioadmin123'),
  smtpHost: process.env.SMTP_HOST ?? 'localhost',
  smtpPort: Number(process.env.SMTP_PORT ?? 1025),
  smtpFrom: process.env.SMTP_FROM ?? 'no-reply@peoplecore.local',
  orgCurrency: 'USD' as const,
  hrLeaveThresholdDays: Number(process.env.DEFAULT_HR_LEAVE_THRESHOLD_DAYS ?? 5),
  demoUserPassword: process.env.DEMO_USER_PASSWORD ?? 'PeopleCore!2026',
  localStorageDir: path.join(REPO_ROOT, '.local-storage'),
  localMailDir: path.join(REPO_ROOT, '.local-mail'),
};

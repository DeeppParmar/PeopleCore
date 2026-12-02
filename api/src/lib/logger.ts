import pino from 'pino';
import { config } from '../config.js';

export const logger = pino({
  level: config.nodeEnv === 'test' ? 'silent' : 'info',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.body.password',
      'req.body.refreshToken',
      '*.password',
      '*.password_hash',
      '*.bank_account_ref',
      '*.base_salary',
      '*.net_pay',
      '*.gross_pay',
      '*.token',
    ],
    censor: '[REDACTED]',
  },
  base: { service: 'peoplecore-api', env: config.appEnv },
});

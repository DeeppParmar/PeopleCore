import crypto from 'node:crypto';
import { z } from 'zod';

export const uuidSchema = z.string().uuid();

export function newId(): string {
  return crypto.randomUUID();
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalJson).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',') + '}';
}

export function deterministicPaymentRef(periodCode: string, employeeCode: string): string {
  return `PAY-${periodCode}-${employeeCode}`;
}

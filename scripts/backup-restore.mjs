#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backupsDir = path.join(rootDir, 'backups');
const apiDist = path.join(rootDir, 'api', 'dist');

const TABLES_TO_BACKUP = [
  'users',
  'user_roles',
  'locations',
  'departments',
  'employees',
  'employee_private',
  'shifts',
  'shift_assignments',
  'holidays',
  'attendance_events',
  'attendance_days',
  'attendance_corrections',
  'leave_types',
  'leave_balances',
  'leave_ledger',
  'leave_requests',
  'leave_approvals',
  'salary_components',
  'employee_salary',
  'employee_salary_components',
  'salary_history',
  'payroll_rule_sets',
  'payroll_periods',
  'payroll_runs',
  'payroll_entries',
  'payroll_lines',
  'payslips',
  'payroll_adjustments',
  'payroll_payments',
  'bank_export_batches',
  'review_cycles',
  'reviews',
  'onboarding_templates',
  'onboarding_tasks',
  'documents',
  'audit_log',
  'audit_access_log',
  'system_config',
];

function getEncryptionKey() {
  const keyFile = path.join(rootDir, 'secrets', 'backup_key.txt');
  const raw = fs.existsSync(keyFile)
    ? fs.readFileSync(keyFile, 'utf8').trim()
    : process.env.BACKUP_ENCRYPTION_KEY || 'local-dev-backup-key-32-chars-aes256';
  return crypto.createHash('sha256').update(raw).digest();
}

function encryptBuffer(plainBuf) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', getEncryptionKey(), iv);
  return Buffer.concat([iv, cipher.update(plainBuf), cipher.final()]);
}

function decryptBuffer(encBuf) {
  const iv = encBuf.subarray(0, 16);
  const body = encBuf.subarray(16);
  const decipher = crypto.createDecipheriv('aes-256-cbc', getEncryptionKey(), iv);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

function enforceRetention() {
  const dailyDir = path.join(backupsDir, 'daily');
  if (!fs.existsSync(dailyDir)) return;
  const files = fs
    .readdirSync(dailyDir)
    .filter((f) => f.endsWith('.enc'))
    .sort()
    .reverse();
  // Retain 7 daily backups
  for (const old of files.slice(7)) {
    fs.unlinkSync(path.join(dailyDir, old));
  }
  const weeklyDir = path.join(backupsDir, 'weekly');
  if (fs.existsSync(weeklyDir)) {
    const wFiles = fs
      .readdirSync(weeklyDir)
      .filter((f) => f.endsWith('.enc'))
      .sort()
      .reverse();
    // Retain 4 weekly backups
    for (const old of wFiles.slice(4)) {
      fs.unlinkSync(path.join(weeklyDir, old));
    }
  }
}

async function doBackup() {
  const { getPool, closePool } = await import(pathToFileURL(path.join(apiDist, 'db', 'pool.js')).href);
  const pool = getPool();
  const snapshot = { createdAt: new Date().toISOString(), tables: {}, storageFiles: {} };

  for (const t of TABLES_TO_BACKUP) {
    const res = await pool.query(`SELECT * FROM ${t}`);
    snapshot.tables[t] = res.rows;
  }

  const storageDir = path.join(rootDir, '.local-storage');
  if (fs.existsSync(storageDir)) {
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else {
          const rel = path.relative(storageDir, full).replace(/\\/g, '/');
          snapshot.storageFiles[rel] = fs.readFileSync(full).toString('base64');
        }
      }
    };
    walk(storageDir);
  }

  const payrollCheck = await pool.query(
    `SELECT count(*)::int AS runs, COALESCE(sum(total_net), 0)::text AS net_sum FROM payroll_runs WHERE status IN ('FINALIZED', 'EXPORTED')`
  );
  snapshot.checksum = payrollCheck.rows[0];

  const payload = Buffer.from(JSON.stringify(snapshot), 'utf8');
  const encrypted = encryptBuffer(payload);

  const dailyDir = path.join(backupsDir, 'daily');
  const weeklyDir = path.join(backupsDir, 'weekly');
  fs.mkdirSync(dailyDir, { recursive: true });
  fs.mkdirSync(weeklyDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(dailyDir, `peoplecore-${stamp}.json.enc`);
  fs.writeFileSync(backupFile, encrypted);
  fs.writeFileSync(path.join(backupsDir, 'latest.json.enc'), encrypted);
  if (new Date().getUTCDay() === 0 || fs.readdirSync(weeklyDir).length === 0) {
    fs.writeFileSync(path.join(weeklyDir, `peoplecore-weekly-${stamp}.json.enc`), encrypted);
  }
  enforceRetention();

  await closePool();
  console.log(`Encrypted backup written: ${backupFile} (${encrypted.length} bytes)`);
  console.log(`Live checksum: runs=${snapshot.checksum.runs}, net_sum=${snapshot.checksum.net_sum}`);
}

async function doRestoreAndVerify() {
  const latestPath = path.join(backupsDir, 'latest.json.enc');
  if (!fs.existsSync(latestPath)) {
    throw new Error('No encrypted backup found at backups/latest.json.enc. Run backup.bat first.');
  }

  const decrypted = JSON.parse(decryptBuffer(fs.readFileSync(latestPath)).toString('utf8'));
  const { config } = await import(pathToFileURL(path.join(apiDist, 'config.js')).href);
  const { getPool, closePool, setActivePool } = await import(pathToFileURL(path.join(apiDist, 'db', 'pool.js')).href);
  const { runMigrations } = await import(pathToFileURL(path.join(apiDist, 'db', 'migrate.js')).href);

  // Restore into a completely fresh scratch in-memory Postgres/PGlite database
  process.env.DATABASE_URL = 'memory://pg';
  config.databaseUrl = 'memory://pg';
  setActivePool(null);
  await runMigrations();

  const scratchPool = getPool();
  // Temporarily disable append-only triggers? No — our rows are inserted fresh, not updated/deleted!
  for (const table of TABLES_TO_BACKUP) {
    const rows = decrypted.tables[table] ?? [];
    if (rows.length === 0) continue;
    for (const row of rows) {
      const cols = Object.keys(row);
      const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
      const values = cols.map((c) => {
        const v = row[c];
        if (v !== null && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)) {
          return JSON.stringify(v);
        }
        return v;
      });
      await scratchPool.query(
        `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
        values
      );
    }
  }

  const empCnt = (await scratchPool.query(`SELECT count(*)::int AS c FROM employees`)).rows[0].c;
  const slipCnt = (await scratchPool.query(`SELECT count(*)::int AS c FROM payslips`)).rows[0].c;
  const payCheck = (
    await scratchPool.query(
      `SELECT count(*)::int AS runs, COALESCE(sum(total_net), 0)::text AS net_sum FROM payroll_runs WHERE status IN ('FINALIZED', 'EXPORTED')`
    )
  ).rows[0];

  const match =
    empCnt === (decrypted.tables.employees ?? []).length &&
    slipCnt === (decrypted.tables.payslips ?? []).length &&
    payCheck.runs === decrypted.checksum.runs &&
    payCheck.net_sum === decrypted.checksum.net_sum;

  await closePool();

  const evDir = path.join(rootDir, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const report = {
    verified: match,
    restoredEmployees: empCnt,
    restoredPayslips: slipCnt,
    liveChecksum: decrypted.checksum,
    restoredChecksum: payCheck,
    verifiedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(evDir, 'backup-restore-verify.json'), JSON.stringify(report, null, 2));
  console.log(`Restore verification: ${match ? 'PASS' : 'FAIL'} (employees=${empCnt}, payslips=${slipCnt}, net_sum=${payCheck.net_sum})`);
  if (!match) process.exit(1);
}

const cmd = process.argv[2];
if (cmd === 'backup') {
  doBackup().catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else if (cmd === 'restore') {
  doRestoreAndVerify().catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  console.error('Usage: node scripts/backup-restore.mjs <backup|restore>');
  process.exit(1);
}

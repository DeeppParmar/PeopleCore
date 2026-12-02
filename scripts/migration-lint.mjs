#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const migrationsDir = path.join(rootDir, 'db', 'migrations');
const checksumFile = path.join(migrationsDir, 'CHECKSUMS');

const files = fs
  .readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort();

if (files.length === 0) {
  console.error('No migration files found');
  process.exit(1);
}

const current = {};
for (const file of files) {
  const raw = fs.readFileSync(path.join(migrationsDir, file), 'utf8').replace(/\r\n/g, '\n');
  current[file] = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

if (process.argv.includes('--write')) {
  const lines = Object.entries(current).map(([f, h]) => `${h}  ${f}`);
  fs.writeFileSync(checksumFile, lines.join('\n') + '\n', 'utf8');
  console.log(`Wrote ${files.length} migration checksums to db/migrations/CHECKSUMS`);
  process.exit(0);
}

if (!fs.existsSync(checksumFile)) {
  console.error('Missing db/migrations/CHECKSUMS');
  process.exit(1);
}

const expectedLines = fs
  .readFileSync(checksumFile, 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter(Boolean);

const expected = {};
for (const line of expectedLines) {
  const [hash, file] = line.split(/\s+/);
  if (hash && file) expected[file] = hash;
}

let errors = 0;
for (const [file, hash] of Object.entries(expected)) {
  if (!current[file]) {
    console.error(`FAIL: Previously committed migration removed: ${file}`);
    errors++;
  } else if (current[file] !== hash) {
    console.error(`FAIL: Migration ${file} modified after checksum lock!`);
    errors++;
  }
}

for (const file of files) {
  if (!/^\d{3}_[a-z0-9_]+\.sql$/.test(file)) {
    console.error(`FAIL: Invalid migration filename: ${file}`);
    errors++;
  }
  const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
  if (/\bDROP\s+TABLE\b|\bTRUNCATE\b/i.test(sql) && !sql.includes('-- reviewed-destructive-migration')) {
    console.error(`FAIL: Destructive SQL without review marker in ${file}`);
    errors++;
  }
}

if (errors > 0) {
  process.exit(1);
}
console.log(`Migration lint OK (${files.length} forward-only migrations verified).`);

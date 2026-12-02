#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const apiDist = path.join(rootDir, 'api', 'dist');

async function main() {
  const { config } = await import(pathToFileURL(path.join(apiDist, 'config.js')).href);
  const { getPool, closePool } = await import(pathToFileURL(path.join(apiDist, 'db', 'pool.js')).href);
  const pool = getPool();

  const queries = [
    {
      name: 'Directory search (pg_trgm)',
      sql: `EXPLAIN ANALYZE SELECT id, employee_code FROM employees WHERE lower(first_name || ' ' || last_name || ' ' || email || ' ' || employee_code) LIKE '%sharma%' LIMIT 25`,
    },
    {
      name: 'Attendance by employee + work_date',
      sql: `EXPLAIN ANALYZE SELECT * FROM attendance_days WHERE employee_id = (SELECT id FROM employees LIMIT 1) ORDER BY work_date DESC LIMIT 31`,
    },
    {
      name: 'Leave requests by employee + range',
      sql: `EXPLAIN ANALYZE SELECT * FROM leave_requests WHERE employee_id = (SELECT id FROM employees LIMIT 1) AND start_date <= '2026-12-31' AND end_date >= '2026-12-01'`,
    },
    {
      name: 'Payroll entries by run_id',
      sql: `EXPLAIN ANALYZE SELECT * FROM payroll_entries WHERE run_id = (SELECT id FROM payroll_runs LIMIT 1)`,
    },
  ];

  const sections = ['# PeopleCore Query EXPLAIN Evidence', '', 'Measured against real database indexes (`005_indexes.sql`).', ''];
  for (const q of queries) {
    const res = await pool.query(q.sql);
    sections.push(`## ${q.name}`, '', '```text', ...res.rows.map((r) => Object.values(r)[0]), '```', '');
  }

  await closePool();
  const out = path.join(rootDir, 'docs', 'explain-evidence.md');
  fs.writeFileSync(out, sections.join('\n'), 'utf8');
  console.log(`Generated ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

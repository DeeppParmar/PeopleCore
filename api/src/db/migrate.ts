import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../config.js';
import { getPool, closePool } from './pool.js';

export async function runMigrations(): Promise<string[]> {
  const pool = getPool();
  await pool.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);

  const migrationsDir = path.join(REPO_ROOT, 'db', 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const appliedRes = await pool.query<{ filename: string }>('SELECT filename FROM schema_migrations');
  const appliedSet = new Set(appliedRes.rows.map((r) => r.filename));
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (appliedSet.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await pool.exec(sql);
    await pool.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
    newlyApplied.push(file);
  }
  return newlyApplied;
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('migrate.ts') || process.argv[1]?.endsWith('migrate.js')) {
  runMigrations()
    .then(async (applied) => {
      console.log(applied.length ? `Applied migrations: ${applied.join(', ')}` : 'Migrations up to date.');
      await closePool();
    })
    .catch(async (err) => {
      console.error('Migration failed:', err);
      await closePool();
      process.exit(1);
    });
}

import argon2 from 'argon2';
import { closePool, getPool, withTransaction } from './pool.js';
import { seedDatabase } from './seed.js';

// Large synthetic dataset: 2,000 employees x 12 months for performance & EXPLAIN evidence
async function seedLarge(): Promise<void> {
  await seedDatabase();
  const pool = getPool();
  const countRes = await pool.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM employees');
  const currentCount = Number(countRes.rows[0]?.cnt ?? 0);
  if (currentCount >= 2000) {
    console.log(`Large seed already present (${currentCount} employees).`);
    return;
  }

  const depts = (await pool.query<{ id: string }>('SELECT id FROM departments')).rows.map((r) => r.id);
  const locs = (await pool.query<{ id: string }>('SELECT id FROM locations')).rows.map((r) => r.id);
  const shifts = (await pool.query<{ id: string }>('SELECT id FROM shifts')).rows.map((r) => r.id);
  const mgrRes = await pool.query<{ id: string }>(`SELECT id FROM employees WHERE employee_code = 'EMP006'`);
  const managerId = mgrRes.rows[0]?.id ?? null;
  const pwHash = await argon2.hash('PeopleCore!2026', { type: argon2.argon2id });

  const target = 2000;
  const batchSize = 200;
  for (let start = currentCount + 1; start <= target; start += batchSize) {
    const end = Math.min(start + batchSize - 1, target);
    await withTransaction(async (client) => {
      for (let i = start; i <= end; i++) {
        const code = `EMP${String(i).padStart(4, '0')}`;
        const email = `perf.user.${i}@peoplecore.local`;
        const uRes = await client.query<{ id: string }>(
          `INSERT INTO users (email, password_hash, is_active) VALUES ($1, $2, TRUE) ON CONFLICT (email) DO NOTHING RETURNING id`,
          [email, pwHash]
        );
        if (!uRes.rows[0]) continue;
        const uid = uRes.rows[0].id;
        await client.query(`INSERT INTO user_roles (user_id, role) VALUES ($1, 'employee')`, [uid]);
        const eRes = await client.query<{ id: string }>(
          `INSERT INTO employees (
             user_id, employee_code, first_name, last_name, email, job_title,
             status, manager_id, department_id, location_id, hire_date
           ) VALUES ($1, $2, $3, $4, $5, 'Associate Engineer', 'ACTIVE', $6, $7, $8, '2025-01-15') RETURNING id`,
          [uid, code, `Synth${i}`, `Worker${i % 97}`, email, managerId, depts[i % depts.length], locs[i % locs.length]]
        );
        const empId = eRes.rows[0].id;
        await client.query(
          `INSERT INTO shift_assignments (employee_id, shift_id, effective_from, weekdays)
           VALUES ($1, $2, '2025-01-15', ARRAY[1,2,3,4,5]::SMALLINT[])`,
          [empId, shifts[i % shifts.length]]
        );
        // 12 monthly attendance summary days per employee (24,000 rows)
        for (let m = 1; m <= 12; m++) {
          const d = `2026-${String(m).padStart(2, '0')}-15`;
          await client.query(
            `INSERT INTO attendance_days (employee_id, work_date, shift_id, worked_minutes, overtime_minutes, day_type, status, locked_at)
             VALUES ($1, $2, $3, 480, 0, 'WEEKDAY', 'PRESENT', now()) ON CONFLICT DO NOTHING`,
            [empId, d, shifts[i % shifts.length]]
          );
        }
      }
    });
  }
  console.log(`Large seed complete (${target} employees x 12 months).`);
}

seedLarge()
  .then(async () => {
    await closePool();
  })
  .catch(async (err) => {
    console.error('Large seed failed:', err);
    await closePool();
    process.exit(1);
  });

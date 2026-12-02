import argon2 from 'argon2';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { closePool, getPool, withTransaction } from './pool.js';
import { runMigrations } from './migrate.js';

const FIRST_NAMES = [
  'Aarav', 'Ananya', 'Rohan', 'Priya', 'Vikram', 'Meera', 'Siddharth', 'Kavya', 'Arjun', 'Neha',
  'Lukas', 'Hannah', 'Maximilian', 'Clara', 'Jonas', 'Lea', 'Felix', 'Sofia', 'Moritz', 'Elena',
  'Ishaan', 'Divya', 'Karthik', 'Nisha', 'Rahul', 'Sneha', 'Aditya', 'Pooja', 'Dev', 'Tara',
  'Julian', 'Mia', 'Niklas', 'Emma', 'Tobias', 'Lina', 'Paul', 'Marie', 'Tim', 'Laura',
  'Varun', 'Ritu', 'Nikhil', 'Swati', 'Pranav', 'Shreya', 'Kunal', 'Aditi', 'Gaurav', 'Komal',
  'Fabian', 'Nina', 'Sebastian', 'Jana', 'Philipp', 'Sarah', 'David', 'Anna', 'Simon', 'Eva',
];

const LAST_NAMES = [
  'Sharma', 'Patel', 'Nair', 'Kulkarni', 'Reddy', 'Iyer', 'Verma', 'Gupta', 'Mehta', 'Bhat',
  'Mueller', 'Weber', 'Schmidt', 'Fischer', 'Wagner', 'Becker', 'Hoffmann', 'Schafer', 'Koch', 'Richter',
  'Joshi', 'Rao', 'Desai', 'Menon', 'Pillai', 'Kapoor', 'Malhotra', 'Chopra', 'Khanna', 'Bansal',
  'Klein', 'Wolf', 'Neumann', 'Schwarz', 'Zimmermann', 'Braun', 'Kruger', 'Hofmann', 'Hartmann', 'Lange',
  'Bose', 'Sen', 'Das', 'Dutta', 'Ghosh', 'Roy', 'Sinha', 'Mishra', 'Tiwari', 'Pandey',
  'Werner', 'Schmitz', 'Krause', 'Meier', 'Lehmann', 'Schmid', 'Schulze', 'Maier', 'Kohler', 'Herrmann',
];

const JOB_TITLES_BY_DEPT: Record<string, string[]> = {
  EXEC: ['Chief Executive Officer', 'VP Engineering', 'VP People Operations'],
  ENG: ['Staff Software Engineer', 'Senior Backend Engineer', 'Frontend Engineer', 'Site Reliability Engineer', 'QA Engineer'],
  PROD: ['Product Manager', 'Senior Product Designer', 'UX Researcher', 'Technical Writer'],
  OPS: ['Operations Lead', 'Workplace Coordinator', 'IT Support Specialist', 'Logistics Analyst'],
  FIN: ['Payroll Lead', 'Senior Payroll Specialist', 'Payroll Analyst', 'Financial Controller'],
  HR: ['HR Officer', 'People Partner', 'Talent Specialist', 'Compliance Coordinator'],
};

function deterministicHash(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export async function seedDatabase(): Promise<{ employees: number; periods: number; skipped: boolean }> {
  await runMigrations();
  const pool = getPool();
  const existing = await pool.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM employees');
  if (Number(existing.rows[0]?.cnt ?? 0) >= 50) {
    return { employees: Number(existing.rows[0].cnt), periods: 4, skipped: true };
  }

  const passwordHash = await argon2.hash(config.demoUserPassword, { type: argon2.argon2id });

  await withTransaction(async (client) => {
    // Locations
    const locBlr = (
      await client.query<{ id: string }>(
        `INSERT INTO locations (code, name, timezone, country)
         VALUES ('BLR', 'Bengaluru Campus', 'Asia/Kolkata', 'India')
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    const locBer = (
      await client.query<{ id: string }>(
        `INSERT INTO locations (code, name, timezone, country)
         VALUES ('BER', 'Berlin Hub', 'Europe/Berlin', 'Germany')
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    // 6 Departments
    const deptExec = (
      await client.query<{ id: string }>(
        `INSERT INTO departments (code, name, parent_id) VALUES ('EXEC', 'Executive', NULL)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    const deptCodes = [
      ['ENG', 'Engineering'],
      ['PROD', 'Product'],
      ['OPS', 'Operations'],
      ['FIN', 'Finance & Payroll'],
      ['HR', 'People & HR'],
    ] as const;

    const deptIds: Record<string, string> = { EXEC: deptExec };
    for (const [code, name] of deptCodes) {
      const res = await client.query<{ id: string }>(
        `INSERT INTO departments (code, name, parent_id) VALUES ($1, $2, $3)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
        [code, name, deptExec]
      );
      deptIds[code] = res.rows[0].id;
    }

    // 3 Shifts
    const shiftDay = (
      await client.query<{ id: string }>(
        `INSERT INTO shifts (code, name, start_time, end_time, break_minutes, crosses_midnight)
         VALUES ('DAY', 'Day Shift (09:00-18:00)', '09:00:00', '18:00:00', 60, FALSE)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    const shiftLate = (
      await client.query<{ id: string }>(
        `INSERT INTO shifts (code, name, start_time, end_time, break_minutes, crosses_midnight)
         VALUES ('LATE', 'Late Shift (14:00-23:00)', '14:00:00', '23:00:00', 60, FALSE)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    const shiftNight = (
      await client.query<{ id: string }>(
        `INSERT INTO shifts (code, name, start_time, end_time, break_minutes, crosses_midnight)
         VALUES ('NIGHT', 'Night Shift (22:00-06:00)', '22:00:00', '06:00:00', 60, TRUE)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    const shifts = [shiftDay, shiftLate, shiftNight];

    // Holidays (2026-2027)
    const holidaysSeed: Array<[string, string, string]> = [
      [locBlr, '2026-01-26', 'Republic Day'],
      [locBlr, '2026-08-15', 'Independence Day'],
      [locBlr, '2026-10-02', 'Gandhi Jayanti'],
      [locBlr, '2026-12-25', 'Christmas Day'],
      [locBlr, '2027-01-26', 'Republic Day'],
      [locBer, '2026-01-01', 'New Year Day'],
      [locBer, '2026-05-01', 'Labour Day'],
      [locBer, '2026-10-03', 'German Unity Day'],
      [locBer, '2026-12-25', 'Christmas Day'],
      [locBer, '2027-01-01', 'New Year Day'],
    ];
    for (const [locId, hDate, hName] of holidaysSeed) {
      await client.query(
        `INSERT INTO holidays (location_id, holiday_date, name, is_paid)
         VALUES ($1, $2, $3, TRUE) ON CONFLICT (location_id, holiday_date) DO NOTHING`,
        [locId, hDate, hName]
      );
    }

    // Leave Types
    const ltAnnual = (
      await client.query<{ id: string }>(
        `INSERT INTO leave_types (code, name, is_paid, requires_balance, monthly_accrual_days, hr_approval_threshold_days)
         VALUES ('ANNUAL', 'Annual Leave', TRUE, TRUE, 1.50, 5)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    const ltSick = (
      await client.query<{ id: string }>(
        `INSERT INTO leave_types (code, name, is_paid, requires_balance, monthly_accrual_days, hr_approval_threshold_days)
         VALUES ('SICK', 'Sick Leave', TRUE, TRUE, 1.00, 5)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    const ltUnpaid = (
      await client.query<{ id: string }>(
        `INSERT INTO leave_types (code, name, is_paid, requires_balance, monthly_accrual_days, hr_approval_threshold_days)
         VALUES ('UNPAID', 'Unpaid Leave', FALSE, FALSE, 0.00, 5)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    // Onboarding & Exit Templates
    const templates = [
      ['ONB_ID', 'Verify synthetic identity document', 'Upload synthetic ID proof to private bucket', 'ONBOARDING', true, 1],
      ['ONB_POL', 'Acknowledge workplace handbook', 'Confirm synthetic policy review', 'ONBOARDING', true, 2],
      ['ONB_SEC', 'Complete security orientation', 'Account & least-privilege briefing', 'ONBOARDING', true, 3],
      ['ONB_TEAM', 'Team environment setup', 'Workstation and repo walkthrough', 'ONBOARDING', false, 4],
      ['EXT_HANDOVER', 'Complete project handover', 'Transfer open documentation and tickets', 'EXIT', true, 1],
      ['EXT_ASSETS', 'Return synthetic badge & hardware', 'Confirm badge deactivation', 'EXIT', true, 2],
      ['EXT_EXIT_INT', 'HR exit interview', 'Record exit checklist confirmation', 'EXIT', false, 3],
    ] as const;

    const templateIds: Record<string, string> = {};
    for (const [code, title, desc, kind, mand, order] of templates) {
      const r = await client.query<{ id: string }>(
        `INSERT INTO onboarding_templates (code, title, description, task_kind, is_mandatory, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (code) DO UPDATE SET title = EXCLUDED.title RETURNING id`,
        [code, title, desc, kind, mand, order]
      );
      templateIds[code] = r.rows[0].id;
    }

    // Salary Components
    const compHra = (
      await client.query<{ id: string }>(
        `INSERT INTO salary_components (code, name, component_type, calc_mode, default_amount, cap_amount, is_taxable)
         VALUES ('HRA', 'Housing Allowance', 'ALLOWANCE', 'PERCENT_OF_BASIC', 20.00, 2500.00, TRUE)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    const compTransport = (
      await client.query<{ id: string }>(
        `INSERT INTO salary_components (code, name, component_type, calc_mode, default_amount, cap_amount, is_taxable)
         VALUES ('TRANSPORT', 'Commute Allowance', 'ALLOWANCE', 'FIXED', 250.00, NULL, TRUE)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    const compHealth = (
      await client.query<{ id: string }>(
        `INSERT INTO salary_components (code, name, component_type, calc_mode, default_amount, cap_amount, is_taxable)
         VALUES ('HEALTH_INS', 'Synthetic Health Plan', 'DEDUCTION', 'FIXED', 120.00, NULL, FALSE)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    const compRetire = (
      await client.query<{ id: string }>(
        `INSERT INTO salary_components (code, name, component_type, calc_mode, default_amount, cap_amount, is_taxable)
         VALUES ('RETIREMENT', 'Synthetic Pension Contribution', 'DEDUCTION', 'PERCENT_OF_BASIC', 5.00, 800.00, FALSE)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`
      )
    ).rows[0].id;

    // Payroll Rule Set v1
    const taxSlabs = [
      { min_amount: '0.00', max_amount: '3000.00', rate_percent: '0.00' },
      { min_amount: '3000.00', max_amount: '6000.00', rate_percent: '10.00' },
      { min_amount: '6000.00', max_amount: '10000.00', rate_percent: '20.00' },
      { min_amount: '10000.00', max_amount: null, rate_percent: '30.00' },
    ];
    const ruleSetId = (
      await client.query<{ id: string }>(
        `INSERT INTO payroll_rule_sets (
           version, name, effective_from, working_days_basis,
           overtime_weekday_mult, overtime_rest_mult, overtime_holiday_mult,
           max_overtime_hours_month, unpaid_leave_mode, rounding_mode,
           tax_slabs_json, deduction_rules_json
         ) VALUES (
           1, 'Standard Synthetic Rule Set 2026', '2026-01-01', 'WEEKDAYS_IN_MONTH',
           1.50, 2.00, 2.50, 40.00, 'DAILY_PRORATION', 'ROUND_HALF_UP',
           $1::jsonb, '[]'::jsonb
         )
         ON CONFLICT (version) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
        [JSON.stringify(taxSlabs)]
      )
    ).rows[0].id;

    // Key Role Accounts + 60 Employees
    interface SeedPerson {
      code: string;
      email: string;
      first: string;
      last: string;
      dept: string;
      locId: string;
      roles: string[];
      title: string;
      status: 'ONBOARDING' | 'ACTIVE' | 'ON_NOTICE' | 'TERMINATED';
      hireDate: string;
      lastWorkingDay: string | null;
      managerIdx: number | null;
      shiftId: string;
      baseSalary: string;
    }

    const people: SeedPerson[] = [
      {
        code: 'EMP001',
        email: 'ceo@peoplecore.local',
        first: 'Maya',
        last: 'Deshmukh',
        dept: 'EXEC',
        locId: locBlr,
        roles: ['employee', 'manager'],
        title: 'Chief Executive Officer',
        status: 'ACTIVE',
        hireDate: '2024-01-15',
        lastWorkingDay: null,
        managerIdx: null,
        shiftId: shiftDay,
        baseSalary: '14000.00',
      },
      {
        code: 'EMP002',
        email: 'admin@peoplecore.local',
        first: 'Tobias',
        last: 'Weber',
        dept: 'OPS',
        locId: locBer,
        roles: ['employee', 'administrator'],
        title: 'Platform Administrator',
        status: 'ACTIVE',
        hireDate: '2024-03-01',
        lastWorkingDay: null,
        managerIdx: 0,
        shiftId: shiftDay,
        baseSalary: '7200.00',
      },
      {
        code: 'EMP003',
        email: 'hr@peoplecore.local',
        first: 'Ananya',
        last: 'Kulkarni',
        dept: 'HR',
        locId: locBlr,
        roles: ['employee', 'hr_officer'],
        title: 'Lead HR Officer',
        status: 'ACTIVE',
        hireDate: '2024-02-10',
        lastWorkingDay: null,
        managerIdx: 0,
        shiftId: shiftDay,
        baseSalary: '6800.00',
      },
      {
        code: 'EMP004',
        email: 'payroll1@peoplecore.local',
        first: 'Vikram',
        last: 'Nair',
        dept: 'FIN',
        locId: locBlr,
        roles: ['employee', 'payroll_specialist'],
        title: 'Senior Payroll Specialist',
        status: 'ACTIVE',
        hireDate: '2024-04-01',
        lastWorkingDay: null,
        managerIdx: 0,
        shiftId: shiftDay,
        baseSalary: '7000.00',
      },
      {
        code: 'EMP005',
        email: 'payroll2@peoplecore.local',
        first: 'Clara',
        last: 'Fischer',
        dept: 'FIN',
        locId: locBer,
        roles: ['employee', 'payroll_specialist'],
        title: 'Payroll Approver',
        status: 'ACTIVE',
        hireDate: '2024-04-15',
        lastWorkingDay: null,
        managerIdx: 0,
        shiftId: shiftDay,
        baseSalary: '7400.00',
      },
      {
        code: 'EMP006',
        email: 'manager@peoplecore.local',
        first: 'Rohan',
        last: 'Sharma',
        dept: 'ENG',
        locId: locBlr,
        roles: ['employee', 'manager'],
        title: 'Engineering Manager',
        status: 'ACTIVE',
        hireDate: '2024-05-01',
        lastWorkingDay: null,
        managerIdx: 0,
        shiftId: shiftDay,
        baseSalary: '9500.00',
      },
      {
        code: 'EMP007',
        email: 'employee@peoplecore.local',
        first: 'Hannah',
        last: 'Mueller',
        dept: 'ENG',
        locId: locBer,
        roles: ['employee'],
        title: 'Senior Backend Engineer',
        status: 'ACTIVE',
        hireDate: '2025-01-10',
        lastWorkingDay: null,
        managerIdx: 5,
        shiftId: shiftDay,
        baseSalary: '6400.00',
      },
      {
        code: 'EMP008',
        email: 'manager.ber@peoplecore.local',
        first: 'Lukas',
        last: 'Schmidt',
        dept: 'PROD',
        locId: locBer,
        roles: ['employee', 'manager'],
        title: 'Product Director',
        status: 'ACTIVE',
        hireDate: '2024-06-01',
        lastWorkingDay: null,
        managerIdx: 0,
        shiftId: shiftDay,
        baseSalary: '9200.00',
      },
    ];

    const deptOrder = ['ENG', 'PROD', 'OPS', 'FIN', 'HR'];
    for (let i = 8; i < 60; i++) {
      const first = FIRST_NAMES[i % FIRST_NAMES.length];
      const last = LAST_NAMES[(i * 7 + 3) % LAST_NAMES.length];
      const code = `EMP${String(i + 1).padStart(3, '0')}`;
      const email = `${first.toLowerCase()}.${last.toLowerCase()}.${i + 1}@peoplecore.local`;
      const dept = deptOrder[i % deptOrder.length];
      const locId = i % 2 === 0 ? locBlr : locBer;
      const titles = JOB_TITLES_BY_DEPT[dept];
      const title = titles[i % titles.length];

      let status: SeedPerson['status'] = 'ACTIVE';
      let lastWorkingDay: string | null = null;
      let hireDate = `2025-${String((i % 11) + 1).padStart(2, '0')}-15`;
      if (i >= 56 && i <= 57) {
        status = 'ONBOARDING';
        hireDate = '2026-12-01';
      } else if (i === 58) {
        status = 'ON_NOTICE';
        lastWorkingDay = '2026-12-31';
      } else if (i === 59) {
        status = 'TERMINATED';
        hireDate = '2025-02-01';
        lastWorkingDay = '2026-10-31';
      }

      const managerIdx = dept === 'PROD' ? 7 : 5;
      const shiftId = shifts[i % shifts.length];
      const baseSalary = (4200 + (i % 12) * 350).toFixed(2);

      people.push({
        code,
        email,
        first,
        last,
        dept,
        locId,
        roles: ['employee'],
        title,
        status,
        hireDate,
        lastWorkingDay,
        managerIdx,
        shiftId,
        baseSalary,
      });
    }

    const empIds: string[] = [];
    const userIds: string[] = [];

    for (let idx = 0; idx < people.length; idx++) {
      const p = people[idx];
      const isActiveUser = p.status !== 'TERMINATED';
      const uRes = await client.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, is_active)
         VALUES ($1, $2, $3) RETURNING id`,
        [p.email, passwordHash, isActiveUser]
      );
      const userId = uRes.rows[0].id;
      userIds.push(userId);

      for (const role of p.roles) {
        await client.query('INSERT INTO user_roles (user_id, role) VALUES ($1, $2)', [userId, role]);
      }

      const managerId = p.managerIdx !== null ? empIds[p.managerIdx] : null;
      const eRes = await client.query<{ id: string }>(
        `INSERT INTO employees (
           user_id, employee_code, first_name, last_name, email, job_title,
           status, manager_id, department_id, location_id, hire_date, last_working_day
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [
          userId,
          p.code,
          p.first,
          p.last,
          p.email,
          p.title,
          p.status,
          managerId,
          deptIds[p.dept],
          p.locId,
          p.hireDate,
          p.lastWorkingDay,
        ]
      );
      const empId = eRes.rows[0].id;
      empIds.push(empId);

      // Private details (synthetic bank token)
      await client.query(
        `INSERT INTO employee_private (employee_id, dob, personal_phone, address, bank_account_ref)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          empId,
          `199${idx % 9}-0${(idx % 9) + 1}-15`,
          `+1-555-01${String(idx + 10).padStart(2, '0')}`,
          `${100 + idx} Synthetic Park Lane`,
          `BANK-SYNTH-${p.code}-${deterministicHash(p.code).slice(0, 6).toUpperCase()}`,
        ]
      );

      // Shift Assignment
      await client.query(
        `INSERT INTO shift_assignments (employee_id, shift_id, effective_from, weekdays)
         VALUES ($1, $2, $3, ARRAY[1,2,3,4,5]::SMALLINT[])`,
        [empId, p.shiftId, p.hireDate]
      );

      // Onboarding tasks
      for (const code of ['ONB_ID', 'ONB_POL', 'ONB_SEC', 'ONB_TEAM']) {
        const done = p.status !== 'ONBOARDING' || code === 'ONB_ID';
        await client.query(
          `INSERT INTO onboarding_tasks (employee_id, template_id, title, task_kind, is_mandatory, status, completed_at)
           SELECT $1, id, title, task_kind, is_mandatory, $3, $4
           FROM onboarding_templates WHERE code = $2`,
          [empId, code, done ? 'COMPLETED' : 'PENDING', done ? new Date().toISOString() : null]
        );
      }

      // Leave Balances (Annual 12.00, Sick 8.00, Unpaid 0.00)
      await client.query(
        `INSERT INTO leave_balances (employee_id, leave_type_id, balance_days, accrued_total, used_total)
         VALUES ($1, $2, 12.00, 15.00, 3.00), ($1, $3, 8.00, 8.00, 0.00), ($1, $4, 0.00, 0.00, 0.00)`,
        [empId, ltAnnual, ltSick, ltUnpaid]
      );

      await client.query(
        `INSERT INTO leave_ledger (employee_id, leave_type_id, delta_days, reason, ref_id)
         VALUES ($1, $2, 12.00, 'ACCRUAL', $3), ($1, $4, 8.00, 'ACCRUAL', $5)`,
        [empId, ltAnnual, `seed-annual-${p.code}`, ltSick, `seed-sick-${p.code}`]
      );

      // Salary structure (skip 1 onboarding employee so lifecycle gate can be demonstrated)
      if (p.code !== 'EMP058') {
        const salRes = await client.query<{ id: string }>(
          `INSERT INTO employee_salary (employee_id, effective_from, base_salary, currency, created_by)
           VALUES ($1, $2, $3, 'USD', $4) RETURNING id`,
          [empId, p.hireDate, p.baseSalary, userIds[3] ?? userIds[0]]
        );
        const salId = salRes.rows[0].id;
        await client.query(
          `INSERT INTO employee_salary_components (employee_salary_id, component_id, amount_or_percent)
           VALUES ($1, $2, 20.00), ($1, $3, 250.00), ($1, $4, 120.00), ($1, $5, 5.00)`,
          [salId, compHra, compTransport, compHealth, compRetire]
        );
        await client.query(
          `INSERT INTO salary_history (employee_id, employee_salary_id, effective_from, base_salary, components_json, changed_by, reason)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'Initial synthetic structure')`,
          [
            empId,
            salId,
            p.hireDate,
            p.baseSalary,
            JSON.stringify([
              { code: 'HRA', amount_or_percent: '20.00' },
              { code: 'TRANSPORT', amount_or_percent: '250.00' },
              { code: 'HEALTH_INS', amount_or_percent: '120.00' },
              { code: 'RETIREMENT', amount_or_percent: '5.00' },
            ]),
            userIds[3] ?? userIds[0],
          ]
        );
      }
    }

    // Seed sample attendance events & locked attendance_days for November 2026 (first 10 weekdays)
    const novDates = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'];
    for (let idx = 0; idx < 15; idx++) {
      const empId = empIds[idx];
      const shiftId = people[idx].shiftId;
      for (const d of novDates) {
        const inTs = `${d}T09:00:00Z`;
        const outTs = `${d}T18:00:00Z`;
        await client.query(
          `INSERT INTO attendance_events (employee_id, event_type, occurred_at, source, client_event_id)
           VALUES ($1, 'IN', $2, 'WEB', $3), ($1, 'OUT', $4, 'WEB', $5)`,
          [empId, inTs, `seed-in-${idx}-${d}`, outTs, `seed-out-${idx}-${d}`]
        );
        await client.query(
          `INSERT INTO attendance_days (
             employee_id, work_date, shift_id, first_in_at, last_out_at,
             worked_minutes, overtime_minutes, day_type, status, locked_at
           ) VALUES ($1, $2, $3, $4, $5, 480, 0, 'WEEKDAY', 'PRESENT', now())`,
          [empId, d, shiftId, inTs, outTs]
        );
      }
    }

    // Seed a pending leave request & pending attendance correction for manager@peoplecore.local (EMP006)
    await client.query(
      `INSERT INTO leave_requests (employee_id, leave_type_id, start_date, end_date, working_days, reason, status, current_step, requires_hr)
       VALUES ($1, $2, '2026-12-14', '2026-12-15', 2.00, 'Family winter visit', 'PENDING_MANAGER', 1, FALSE)`,
      [empIds[6], ltAnnual]
    );
    await client.query(
      `INSERT INTO leave_ledger (employee_id, leave_type_id, delta_days, reason, ref_id)
       VALUES ($1, $2, -2.00, 'HOLD', 'seed-pending-emp007')`,
      [empIds[6], ltAnnual]
    );
    await client.query(
      `UPDATE leave_balances SET balance_days = balance_days - 2.00 WHERE employee_id = $1 AND leave_type_id = $2`,
      [empIds[6], ltAnnual]
    );

    await client.query(
      `INSERT INTO attendance_corrections (employee_id, work_date, requested_type, requested_in_at, requested_out_at, reason, status)
       VALUES ($1, '2026-12-01', 'OUT', NULL, '2026-12-01T17:15:00Z', 'Forgot to tap check-out before commuter train', 'PENDING_MANAGER')`,
      [empIds[6]]
    );

    // Seed Review Cycle + Reviews
    const cycleId = (
      await client.query<{ id: string }>(
        `INSERT INTO review_cycles (name, period_start, period_end, status, created_by)
         VALUES ('FY2026 H2 Performance Review', '2026-07-01', '2026-12-31', 'OPEN', $1) RETURNING id`,
        [userIds[2]]
      )
    ).rows[0].id;

    for (let idx = 1; idx < 20; idx++) {
      const reviewerId = people[idx].managerIdx !== null ? empIds[people[idx].managerIdx!] : empIds[0];
      const status = idx === 6 ? 'MANAGER_SUBMITTED' : idx % 3 === 0 ? 'FINALIZED' : 'NOT_STARTED';
      await client.query(
        `INSERT INTO reviews (cycle_id, employee_id, reviewer_id, status, self_summary, self_rating, manager_summary, manager_rating)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          cycleId,
          empIds[idx],
          reviewerId,
          status,
          status !== 'NOT_STARTED' ? 'Delivered core platform milestones with zero critical defects.' : null,
          status !== 'NOT_STARTED' ? 4 : null,
          status === 'MANAGER_SUBMITTED' || status === 'FINALIZED' ? 'Strong ownership and cross-team collaboration.' : null,
          status === 'MANAGER_SUBMITTED' || status === 'FINALIZED' ? 4 : null,
        ]
      );
    }

    // Seed 3 FINALIZED past payroll periods + 1 OPEN current period
    const pastPeriods = [
      { code: '2026-09', start: '2026-09-01', end: '2026-09-30', status: 'CLOSED' },
      { code: '2026-10', start: '2026-10-01', end: '2026-10-31', status: 'CLOSED' },
      { code: '2026-11', start: '2026-11-01', end: '2026-11-30', status: 'CLOSED' },
    ];

    for (const pp of pastPeriods) {
      const pRes = await client.query<{ id: string }>(
        `INSERT INTO payroll_periods (code, period_start, period_end, status, locked_at, locked_by, closed_at, closed_by)
         VALUES ($1, $2, $3, $4, now(), $5, now(), $5) RETURNING id`,
        [pp.code, pp.start, pp.end, pp.status, userIds[3]]
      );
      const periodId = pRes.rows[0].id;

      let totalGross = 0;
      let totalDed = 0;
      let totalNet = 0;
      const eligible = people
        .map((p, idx) => ({ p, id: empIds[idx] }))
        .filter(({ p }) => p.status === 'ACTIVE' || (p.status === 'TERMINATED' && pp.code !== '2026-11'));

      const snapshotPayload = { period: pp.code, rule_set_version: 1, employee_count: eligible.length };
      const snapHash = deterministicHash(JSON.stringify(snapshotPayload));
      const calcHash = deterministicHash(`${pp.code}-calc-v1`);

      const runRes = await client.query<{ id: string }>(
        `INSERT INTO payroll_runs (
           period_id, rule_set_id, status, snapshot_json, snapshot_hash, calc_hash,
           employee_count, created_by, calculated_by, approved_by, finalized_by,
           calculated_at, approved_at, finalized_at
         ) VALUES ($1, $2, 'FINALIZED', $3::jsonb, $4, $5, $6, $7, $7, $8, $7, now(), now(), now())
         RETURNING id`,
        [periodId, ruleSetId, JSON.stringify(snapshotPayload), snapHash, calcHash, eligible.length, userIds[3], userIds[4]]
      );
      const runId = runRes.rows[0].id;

      for (const { p, id: empId } of eligible) {
        const base = Number(p.baseSalary);
        const hra = Math.min(Number((base * 0.2).toFixed(2)), 2500);
        const transport = 250;
        const gross = Number((base + hra + transport).toFixed(2));
        const health = 120;
        const retire = Math.min(Number((base * 0.05).toFixed(2)), 800);
        const tax = gross > 6000 ? Number(((gross - 6000) * 0.2 + 300).toFixed(2)) : gross > 3000 ? Number(((gross - 3000) * 0.1).toFixed(2)) : 0;
        const ded = Number((health + retire + tax).toFixed(2));
        const net = Number((gross - ded).toFixed(2));

        totalGross += gross;
        totalDed += ded;
        totalNet += net;

        const entryHash = deterministicHash(`${runId}-${empId}-${net.toFixed(2)}`);
        const entryRes = await client.query<{ id: string }>(
          `INSERT INTO payroll_entries (
             run_id, employee_id, gross_pay, total_allowances, overtime_pay,
             unpaid_leave_deduction, tax_deduction, other_deductions, net_pay, calc_hash
           ) VALUES ($1, $2, $3, $4, '0.00', '0.00', $5, $6, $7, $8) RETURNING id`,
          [
            runId,
            empId,
            gross.toFixed(2),
            (hra + transport).toFixed(2),
            tax.toFixed(2),
            (health + retire).toFixed(2),
            net.toFixed(2),
            entryHash,
          ]
        );
        const entryId = entryRes.rows[0].id;

        const lines = [
          ['BASE', 'Base Salary', 'EARNING', base.toFixed(2), 1],
          ['HRA', 'Housing Allowance', 'ALLOWANCE', hra.toFixed(2), 2],
          ['TRANSPORT', 'Commute Allowance', 'ALLOWANCE', transport.toFixed(2), 3],
          ['HEALTH_INS', 'Synthetic Health Plan', 'DEDUCTION', health.toFixed(2), 4],
          ['RETIREMENT', 'Synthetic Pension Contribution', 'DEDUCTION', retire.toFixed(2), 5],
          ['TAX', 'Synthetic Income Tax', 'TAX', tax.toFixed(2), 6],
        ] as const;

        for (const [code, label, ltype, amt, order] of lines) {
          await client.query(
            `INSERT INTO payroll_lines (entry_id, code, label, line_type, amount, sort_order)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [entryId, code, label, ltype, amt, order]
          );
        }

        const payslipNumber = `PS-${pp.code}-${p.code}`;
        const slipSnap = {
          payslip_number: payslipNumber,
          period_code: pp.code,
          employee_code: p.code,
          employee_name: `${p.first} ${p.last}`,
          department: p.dept,
          gross_pay: gross.toFixed(2),
          total_deductions: ded.toFixed(2),
          net_pay: net.toFixed(2),
          lines: lines.map(([code, label, line_type, amount]) => ({ code, label, line_type, amount })),
          footer: 'Synthetic data, not a legal payslip',
        };
        await client.query(
          `INSERT INTO payslips (period_id, run_id, employee_id, payslip_number, snapshot_json, gross_pay, total_deductions, net_pay)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
          [periodId, runId, empId, payslipNumber, JSON.stringify(slipSnap), gross.toFixed(2), ded.toFixed(2), net.toFixed(2)]
        );

        await client.query(
          `INSERT INTO payroll_payments (run_id, employee_id, amount, bank_account_ref, payment_ref, status)
           VALUES ($1, $2, $3, $4, $5, 'PENDING')`,
          [
            runId,
            empId,
            net.toFixed(2),
            `BANK-SYNTH-${p.code}-${deterministicHash(p.code).slice(0, 6).toUpperCase()}`,
            `PAY-${pp.code}-${p.code}`,
          ]
        );
      }

      await client.query(
        `UPDATE payroll_runs SET total_gross = $2, total_deductions = $3, total_net = $4 WHERE id = $1`,
        [runId, totalGross.toFixed(2), totalDed.toFixed(2), totalNet.toFixed(2)]
      );
    }

    // Current OPEN Period: 2026-12
    await client.query(
      `INSERT INTO payroll_periods (code, period_start, period_end, status)
       VALUES ('2026-12', '2026-12-01', '2026-12-31', 'OPEN')
       ON CONFLICT (code) DO NOTHING`
    );

    // Seed system config
    await client.query(
      `INSERT INTO system_config (key, value_json)
       VALUES ('hr_leave_threshold_days', '{"days": 5}'::jsonb)
       ON CONFLICT (key) DO NOTHING`
    );
  });

  return { employees: 60, periods: 4, skipped: false };
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js')) {
  seedDatabase()
    .then(async (res) => {
      console.log(res.skipped ? `Seed already present (${res.employees} employees).` : `Seeded ${res.employees} employees across ${res.periods} payroll periods.`);
      await closePool();
    })
    .catch(async (err) => {
      console.error('Seed failed:', err);
      await closePool();
      process.exit(1);
    });
}

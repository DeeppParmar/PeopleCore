-- 003_salary_payroll_payslips.sql
-- Forward-only migration: Salary structures, rule sets, payroll periods/runs/entries/lines, payslips, adjustments, payments, bank export

CREATE TABLE salary_components (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  component_type TEXT NOT NULL CHECK (component_type IN ('EARNING', 'ALLOWANCE', 'DEDUCTION')),
  calc_mode TEXT NOT NULL CHECK (calc_mode IN ('FIXED', 'PERCENT_OF_BASIC', 'PERCENT_OF_GROSS')),
  default_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (default_amount >= 0),
  cap_amount NUMERIC(12,2) CHECK (cap_amount IS NULL OR cap_amount >= 0),
  is_taxable BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE employee_salary (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  effective_from DATE NOT NULL,
  effective_to DATE,
  base_salary NUMERIC(12,2) NOT NULL CHECK (base_salary >= 0),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  EXCLUDE USING gist (
    employee_id WITH =,
    daterange(effective_from, COALESCE(effective_to, '9999-12-31'::date), '[]') WITH &&
  )
);

CREATE TABLE employee_salary_components (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_salary_id UUID NOT NULL REFERENCES employee_salary(id) ON DELETE CASCADE,
  component_id UUID NOT NULL REFERENCES salary_components(id) ON DELETE RESTRICT,
  amount_or_percent NUMERIC(12,2) NOT NULL CHECK (amount_or_percent >= 0),
  UNIQUE (employee_salary_id, component_id)
);

CREATE TABLE salary_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  employee_salary_id UUID NOT NULL REFERENCES employee_salary(id) ON DELETE CASCADE,
  effective_from DATE NOT NULL,
  base_salary NUMERIC(12,2) NOT NULL,
  components_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE payroll_rule_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version INT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  effective_from DATE NOT NULL,
  effective_to DATE,
  working_days_basis TEXT NOT NULL CHECK (working_days_basis IN ('CALENDAR_DAYS', 'WEEKDAYS_IN_MONTH', 'FIXED_30')),
  overtime_weekday_mult NUMERIC(4,2) NOT NULL DEFAULT 1.50,
  overtime_rest_mult NUMERIC(4,2) NOT NULL DEFAULT 2.00,
  overtime_holiday_mult NUMERIC(4,2) NOT NULL DEFAULT 2.50,
  max_overtime_hours_month NUMERIC(5,2) NOT NULL DEFAULT 40.00,
  unpaid_leave_mode TEXT NOT NULL DEFAULT 'DAILY_PRORATION' CHECK (unpaid_leave_mode IN ('DAILY_PRORATION')),
  rounding_mode TEXT NOT NULL DEFAULT 'ROUND_HALF_UP' CHECK (rounding_mode IN ('ROUND_HALF_UP')),
  tax_slabs_json JSONB NOT NULL,
  deduction_rules_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_synthetic_label TEXT NOT NULL DEFAULT 'Synthetic rules - not real tax law',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE payroll_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'LOCKED', 'CLOSED')),
  locked_at TIMESTAMPTZ,
  locked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ,
  closed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start)
);

CREATE TABLE payroll_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id UUID NOT NULL REFERENCES payroll_periods(id) ON DELETE RESTRICT,
  rule_set_id UUID NOT NULL REFERENCES payroll_rule_sets(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'CALCULATED', 'APPROVED', 'FINALIZED', 'EXPORTED', 'CANCELLED')),
  snapshot_json JSONB,
  snapshot_hash TEXT,
  calc_hash TEXT,
  total_gross NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_deductions NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_net NUMERIC(12,2) NOT NULL DEFAULT 0,
  employee_count INT NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  calculated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  finalized_by UUID REFERENCES users(id) ON DELETE SET NULL,
  exported_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  calculated_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  finalized_at TIMESTAMPTZ,
  exported_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_active_payroll_run_per_period
  ON payroll_runs (period_id)
  WHERE status <> 'CANCELLED';

CREATE TABLE payroll_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  gross_pay NUMERIC(12,2) NOT NULL,
  total_allowances NUMERIC(12,2) NOT NULL DEFAULT 0,
  overtime_pay NUMERIC(12,2) NOT NULL DEFAULT 0,
  unpaid_leave_deduction NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax_deduction NUMERIC(12,2) NOT NULL DEFAULT 0,
  other_deductions NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_pay NUMERIC(12,2) NOT NULL,
  prev_net_pay NUMERIC(12,2),
  variance_pct NUMERIC(7,2),
  variance_flag BOOLEAN NOT NULL DEFAULT FALSE,
  calc_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_id, employee_id)
);

CREATE TABLE payroll_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id UUID NOT NULL REFERENCES payroll_entries(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  line_type TEXT NOT NULL CHECK (line_type IN ('EARNING', 'ALLOWANCE', 'OVERTIME', 'ADJUSTMENT', 'DEDUCTION', 'TAX', 'UNPAID_LEAVE')),
  amount NUMERIC(12,2) NOT NULL,
  formula_note TEXT,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE payslips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id UUID NOT NULL REFERENCES payroll_periods(id) ON DELETE RESTRICT,
  run_id UUID NOT NULL REFERENCES payroll_runs(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  payslip_number TEXT NOT NULL UNIQUE,
  snapshot_json JSONB NOT NULL,
  gross_pay NUMERIC(12,2) NOT NULL,
  total_deductions NUMERIC(12,2) NOT NULL,
  net_pay NUMERIC(12,2) NOT NULL,
  voided_at TIMESTAMPTZ,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_payslip_period_emp
  ON payslips (period_id, employee_id)
  WHERE voided_at IS NULL;

CREATE TABLE payroll_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  target_period_id UUID NOT NULL REFERENCES payroll_periods(id) ON DELETE RESTRICT,
  source_payslip_id UUID REFERENCES payslips(id) ON DELETE SET NULL,
  amount NUMERIC(12,2) NOT NULL,
  reason TEXT NOT NULL,
  applied_run_id UUID REFERENCES payroll_runs(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE payroll_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES payroll_runs(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  amount NUMERIC(12,2) NOT NULL,
  bank_account_ref TEXT NOT NULL,
  payment_ref TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'EXPORTED', 'SETTLED', 'FAILED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_id, employee_id)
);

CREATE TABLE bank_export_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL UNIQUE REFERENCES payroll_runs(id) ON DELETE RESTRICT,
  format TEXT NOT NULL DEFAULT 'MOCKBANK v1',
  object_key TEXT NOT NULL,
  record_count INT NOT NULL CHECK (record_count >= 0),
  total_amount NUMERIC(12,2) NOT NULL,
  control_hash TEXT NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

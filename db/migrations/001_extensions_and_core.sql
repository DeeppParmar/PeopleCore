-- 001_extensions_and_core.sql
-- Forward-only migration: Extensions, auth/RBAC tables, org structure, and employee lifecycle

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Shared append-only guard function for immutable tables
CREATE OR REPLACE FUNCTION fn_forbid_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % is prohibited', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  failed_login_attempts INT NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
  locked_until TIMESTAMPTZ,
  token_version INT NOT NULL DEFAULT 1 CHECK (token_version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_roles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('employee', 'manager', 'hr_officer', 'payroll_specialist', 'administrator')),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  family_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL,
  country TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  parent_id UUID REFERENCES departments(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE OR REPLACE FUNCTION fn_prevent_department_cycle()
RETURNS TRIGGER AS $$
DECLARE
  has_cycle BOOLEAN;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.parent_id = NEW.id THEN
    RAISE EXCEPTION 'Department cannot be its own parent';
  END IF;
  WITH RECURSIVE anc AS (
    SELECT parent_id AS pid FROM departments WHERE id = NEW.parent_id
    UNION ALL
    SELECT d.parent_id FROM departments d JOIN anc ON d.id = anc.pid WHERE d.parent_id IS NOT NULL
  )
  SELECT EXISTS (SELECT 1 FROM anc WHERE pid = NEW.id) INTO has_cycle;
  IF has_cycle THEN
    RAISE EXCEPTION 'Department hierarchy cycle detected';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_department_cycle
BEFORE INSERT OR UPDATE OF parent_id ON departments
FOR EACH ROW EXECUTE FUNCTION fn_prevent_department_cycle();

CREATE TABLE employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  employee_code TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  job_title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ONBOARDING' CHECK (status IN ('ONBOARDING', 'ACTIVE', 'ON_NOTICE', 'TERMINATED')),
  manager_id UUID REFERENCES employees(id) ON DELETE RESTRICT,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  location_id UUID NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  hire_date DATE NOT NULL,
  last_working_day DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (manager_id IS NULL OR manager_id <> id),
  CHECK (last_working_day IS NULL OR last_working_day >= hire_date)
);

CREATE OR REPLACE FUNCTION fn_prevent_manager_cycle()
RETURNS TRIGGER AS $$
DECLARE
  has_cycle BOOLEAN;
BEGIN
  IF NEW.manager_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.manager_id = NEW.id THEN
    RAISE EXCEPTION 'Employee cannot report to themselves';
  END IF;
  WITH RECURSIVE mgr_chain AS (
    SELECT manager_id AS mid FROM employees WHERE id = NEW.manager_id
    UNION ALL
    SELECT e.manager_id FROM employees e JOIN mgr_chain m ON e.id = m.mid WHERE e.manager_id IS NOT NULL
  )
  SELECT EXISTS (SELECT 1 FROM mgr_chain WHERE mid = NEW.id) INTO has_cycle;
  IF has_cycle THEN
    RAISE EXCEPTION 'Reporting hierarchy cycle detected';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_manager_cycle
BEFORE INSERT OR UPDATE OF manager_id ON employees
FOR EACH ROW EXECUTE FUNCTION fn_prevent_manager_cycle();

CREATE TABLE employee_private (
  employee_id UUID PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
  dob DATE,
  personal_phone TEXT,
  address TEXT,
  bank_account_ref TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

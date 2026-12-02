-- 005_indexes.sql
-- Forward-only migration: Targeted indexes for real query patterns (directory search, attendance, leave, payroll, audit, outbox)

CREATE INDEX idx_employees_search_trgm
  ON employees USING gin (lower(first_name || ' ' || last_name || ' ' || email || ' ' || employee_code) gin_trgm_ops);

CREATE INDEX idx_employees_manager ON employees (manager_id);
CREATE INDEX idx_employees_dept_status ON employees (department_id, status);

CREATE INDEX idx_attendance_days_emp_date ON attendance_days (employee_id, work_date DESC);
CREATE INDEX idx_attendance_events_emp_occurred ON attendance_events (employee_id, occurred_at DESC);
CREATE INDEX idx_attendance_corrections_status ON attendance_corrections (status, created_at DESC);

CREATE INDEX idx_leave_requests_emp_dates ON leave_requests (employee_id, start_date, end_date);
CREATE INDEX idx_leave_requests_status ON leave_requests (status, created_at DESC);

CREATE INDEX idx_payroll_entries_run_emp ON payroll_entries (run_id, employee_id);
CREATE INDEX idx_payslips_emp_issued ON payslips (employee_id, issued_at DESC) WHERE voided_at IS NULL;
CREATE INDEX idx_payroll_adjustments_period ON payroll_adjustments (target_period_id, applied_run_id);

CREATE INDEX idx_reviews_cycle_emp ON reviews (cycle_id, employee_id);
CREATE INDEX idx_documents_emp ON documents (employee_id, created_at DESC);

CREATE INDEX idx_audit_log_entity ON audit_log (entity_type, entity_id, created_at DESC);
CREATE INDEX idx_audit_access_log_res ON audit_access_log (resource_type, employee_id, created_at DESC);
CREATE INDEX idx_outbox_pending ON outbox (status, next_attempt_at) WHERE status = 'PENDING';
CREATE INDEX idx_idempotency_expires ON idempotency_keys (expires_at);

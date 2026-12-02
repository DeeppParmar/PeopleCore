# PeopleCore Service & Data Ownership Matrix

| Entity / Resource | Owning Service | Persistence Store | Notes |
|---|---|---|---|
| `users`, `user_roles`, `refresh_tokens` | `api` | PostgreSQL | Auth, lockout, session revocation |
| `employees`, `employee_private`, `departments`, `locations` | `api` | PostgreSQL | Master org data; `employee_private` masked per role |
| `shifts`, `shift_assignments`, `holidays`, `attendance_*` | `api` | PostgreSQL | Server-timed events; `attendance_days` derived & locked |
| `leave_types`, `leave_balances`, `leave_ledger`, `leave_requests` | `api` | PostgreSQL | Transactional holds & `EXCLUDE` overlap protection |
| `salary_components`, `employee_salary`, `payroll_*`, `payslips` | `api` | PostgreSQL | `api` owns state & snapshots; `py/payroll` owns zero DB state |
| Payroll calculation math | `py/payroll` | Stateless (none) | Pure function of frozen `snapshot_json` -> lines + `calc_hash` |
| Workforce metrics calculation | `py/analytics` | Stateless (none) | Receives anonymized scoped rows; never receives salary or names |
| `documents` binary blobs & `MOCKBANK v1` CSVs | `api` | MinIO (`peoplecore-private`) | 60s presigned URLs only; metadata + `sha256` in PostgreSQL |
| `outbox`, `job_runs`, `audit_log`, `audit_access_log` | `api` + `worker` | PostgreSQL / Redis (BullMQ) | At-least-once dispatch, idempotent job history, append-only audit |

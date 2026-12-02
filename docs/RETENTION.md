# PeopleCore Data Retention Policy

| Data Class | Storage Location | Retention Period | Purge / Enforcement Mechanism |
|---|---|---|---|
| Payroll runs, entries, lines, payslips, payments | PostgreSQL (`payroll_*`, `payslips`) | Permanent (never auto-purged) | Housekeeping explicitly excludes payroll and payslips |
| Audit logs & access logs | PostgreSQL (`audit_log`, `audit_access_log`) | Permanent (append-only) | `fn_forbid_mutation()` trigger blocks `UPDATE` / `DELETE` |
| Idempotency keys | PostgreSQL (`idempotency_keys`) | 24 hours | Daily `housekeeping` job (`DELETE WHERE expires_at < now()`) |
| Job execution history | PostgreSQL (`job_runs`) | 90 days | Daily `housekeeping` job (`started_at < now() - interval '90 days'`) |
| Refresh tokens (revoked/expired) | PostgreSQL (`refresh_tokens`) | 7-day token lifetime | Rotated and revoked on use or role/status termination |
| Employee synthetic documents & bank files | MinIO (`peoplecore-private`) | Active lifecycle + archive | Private bucket; 60s presigned download URLs only |
| Encrypted database & storage backups | `backups/daily/`, `backups/weekly/` | 7 daily + 4 weekly | Automated pruning in `scripts/backup-restore.mjs` |

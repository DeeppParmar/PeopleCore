# PeopleCore Payroll Two-Transaction Data Flow

```mermaid
sequenceDiagram
  participant PS as Payroll Specialist
  participant API as Express API
  participant DB as PostgreSQL 16
  participant PY as py/payroll (FastAPI)

  PS->>API: POST /payroll/runs/:id/calculate
  API->>DB: tx1 BEGIN + pg_advisory_xact_lock(period)
  API->>DB: Build & store frozen snapshot_json + snapshot_hash
  DB-->>API: tx1 COMMIT
  API->>PY: POST /calculate (X-Service-Token, snapshot_json)
  PY-->>API: Deterministic lines, totals, calc_hash
  API->>DB: tx2 BEGIN + pg_advisory_xact_lock(period)
  API->>DB: Verify status & snapshot_hash unchanged
  API->>DB: Replace payroll_entries + payroll_lines + audit_log
  DB-->>API: tx2 COMMIT
  API-->>PS: 200 OK (CALCULATED)
```

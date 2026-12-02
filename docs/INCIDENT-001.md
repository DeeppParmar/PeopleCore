# INCIDENT-001 — PeopleCore Production-Style Incident Report (A15)

Generated from real simulation run at `2026-12-02T13:49:23.044Z`.

## Summary Table

| ID | Scenario | Status | Verified Evidence |
|---|---|---|---|
| INC-1 | Incorrect pay totals (half-cent per-line rounding & unpaid leave proration) | RESOLVED | `total_allowances=200.02, unpaid_ded=33.34` |
| INC-3 | Attendance overnight attribution & duplicate punch retry | RESOLVED | `overnight_work_date=2026-12-01, retry_replay=true` |
| INC-2 | Duplicate payroll trigger under concurrent requests | RESOLVED | `concurrent_requests=3, distinct_runs=1` |
| INC-4 | Unauthorized salary access & serializer field leak guard | RESOLVED | `salary_endpoint_status=403, directory_salary_leak=false` |
| INC-5 | Failed scheduled job, double-fire deduplication & dead-letter replay | RESOLVED | `first=SUCCEEDED, double_fire=SKIPPED_DUPLICATE, dlq_replayed=true` |

## Detailed Timeline, Root Cause, Fix & Prevention

1. **INC-1 (Incorrect Pay Totals)**:
   - *Root Cause*: Rounding totals instead of summing per-line `ROUND_HALF_UP` amounts or double-applying unpaid leave.
   - *Fix & Regression*: `py/app/payroll_engine.py` rounds every earning/deduction line individually with `ROUND_HALF_UP` and sums rounded lines. Verified by `test_rounding_half_up_and_sum_of_rounded_lines` and golden fixture.
2. **INC-2 (Duplicate Payroll Execution)**:
   - *Root Cause*: Parallel trigger calls racing on period run creation.
   - *Fix & Regression*: `pg_advisory_xact_lock(period)` + partial unique index `uq_active_payroll_run_per_period` + `Idempotency-Key` middleware.
3. **INC-3 (Attendance Discrepancy)**:
   - *Root Cause*: Night shift check-outs after midnight attributed to UTC date instead of shift start date, plus double-tap retries.
   - *Fix & Regression*: `resolveShiftWorkDate` in `api/src/lib/time.ts` + `UNIQUE(employee_id, client_event_id)` under employee row lock.
4. **INC-4 (Unauthorized Salary Access)**:
   - *Root Cause*: Risk of non-payroll roles reading salary DTOs.
   - *Fix & Regression*: Route-registry deny-by-default (`403`) + per-role DTO whitelists in `api/src/security/dtos.ts` + deep key scan in `access-matrix.test.ts`.
5. **INC-5 (Failed Scheduled Job & Dead-Letter Recovery)**:
   - *Root Cause*: Worker crash/double-fire and transient SMTP outages.
   - *Fix & Regression*: `job_runs` `UNIQUE(job_name, scheduled_for)` deduplicates double fires; worker startup catch-up recovers missed schedules; `outbox` dead-letter rows recover via `POST /api/v1/jobs/outbox/:id/replay`; `job_last_success_timestamp` alerts on staleness.

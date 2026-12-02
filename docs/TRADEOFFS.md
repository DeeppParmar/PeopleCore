# PeopleCore Design Trade-offs

1. **Raw SQL via `pg` (with PGlite local dev fallback) vs ORM**
   - *Choice*: Parameterized raw SQL via `pg` (`Pool` / `PoolClient`), with `@electric-sql/pglite` when `DATABASE_URL=pglite://...` for zero-daemon local Windows testing.
   - *Why*: Payroll, attendance, and leave engines require explicit `BEGIN ... COMMIT` transaction boundaries, `FOR UPDATE` row locks, `pg_advisory_xact_lock`, PostgreSQL `EXCLUDE USING gist` overlap constraints, and partial unique indexes that ORMs obscure or cannot express cleanly.
   - *Trade-off*: Slightly more explicit repository code in `api/src/repos/`, mitigated by typed Zod row schemas.

2. **Two-Transaction Payroll Calculation Around Stateless Python Engine**
   - *Choice*: `tx1` acquires an advisory lock on the period, builds and hashes the immutable `snapshot_json`, and commits; `api` calls stateless `py/payroll` over HTTP (10 s timeout, 1 safe retry); `tx2` re-acquires the lock, verifies `status` and `snapshot_hash` are unchanged, and persists `payroll_entries` + `payroll_lines`.
   - *Why*: Avoids holding database locks open during HTTP I/O while guaranteeing no stale writes if the period or run mutated mid-flight.

3. **Least-Privilege Separation for `administrator` Role**
   - *Choice*: `administrator` manages users, role assignments, system config, audit logs, and job replay, but has **no access** to salary structures, payroll runs, payslips, or performance review ratings.
   - *Why*: Enforces strict separation of duties and least privilege so platform admins cannot inspect compensation or HR evaluations.

4. **Single Organization & Single Currency (`USD`)**
   - *Choice*: Single-organization deployment with `USD` enforced at the schema level (`CHECK (currency = 'USD')`) and multi-location support via `locations.timezone` (`Asia/Kolkata`, `Europe/Berlin`).
   - *Why*: Keeps payroll math deterministic without FX rate tables while fully testing cross-timezone shift/attendance boundaries.

5. **Transactional Outbox + BullMQ Repeatable Workers (with Local In-Memory Fallback)**
   - *Choice*: Domain mutations insert into `outbox` inside the same database transaction as the business state change; a BullMQ worker dispatches emails/ICS invites and retries with exponential backoff to dead-letter. When Redis is unavailable in local Windows mode, an in-process scheduler/dispatcher executes the identical idempotent `job_runs` + `outbox` handlers.
   - *Why*: Guarantees at-least-once delivery without dual-write inconsistencies.

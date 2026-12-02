# PeopleCore HRMS

Synthetic sandbox HRMS for employee lifecycle, departments/locations, shifts, time-zone-aware attendance, transactional leave approvals, deterministic Python payroll, immutable payslips, performance reviews, private document storage, and workforce analytics.

## Prerequisites
- **Docker mode (recommended)**: Docker Desktop 4.x+ and Git.
- **Local Windows mode (no Docker daemon)**: Node.js 22+, Python 3.12+, Git (automatically uses PGlite + local Uvicorn + local sandbox storage/mail).

## Environment Setup
1. Copy `.env.example` to `.env` (or let `setup.bat` generate `.env` and random `./secrets/*` files automatically).
2. Review staging/prod templates in `.env.staging.example` and `.env.prod.example`. Never commit `.env` or `secrets/`.

## Migrations, Seed & Run
Run from the `peoplecore/` directory:
- `setup.bat` — Generates secrets & `.env`, builds/starts services (or configures local stack), applies forward-only `db/migrations/*.sql` (`001`–`005`), and seeds 60 synthetic employees + 3 finalized periods + 1 open period.
- `run.bat` — Starts Web (`http://localhost:3000`), API (`http://localhost:4000/docs`), Payroll (`http://localhost:8001/docs`), and Analytics (`http://localhost:8002/docs`) and prints demo logins.
- `peoplecore.bat` — Interactive multi-option launcher (Setup, Start, Stop, Test/Check suite, Backup/Restore, Incident Sim, Capstone Demo).

## Demo Accounts (Password: `PeopleCore!2026`)
| Role | Email | Scope |
|---|---|---|
| Employee | `employee@peoplecore.local` | Self-service, attendance, leave, own payslips, own review |
| Manager | `manager@peoplecore.local` | Direct reports' approvals & team attendance (no salary) |
| HR Officer | `hr@peoplecore.local` | Master directory, lifecycle, onboarding/offboarding, reviews, docs (no salary) |
| Payroll Maker | `payroll1@peoplecore.local` | Salary structures, periods, payroll runs, calculate, finalize, `MOCKBANK v1` |
| Payroll Approver | `payroll2@peoplecore.local` | Second specialist for maker-checker approval |
| Administrator | `admin@peoplecore.local` | Users/roles, config, audit logs, job replay (no salary/payslips/reviews) |

## Verification & Operations
- `test.bat` — Runs Python `ruff` + `pytest` + benchmark, API lint + build + unit/RBAC-matrix/integration tests, and Web lint + UI checks.
- `demo.bat` — Runs the 8-point idempotent & reproducible payroll Capstone verification.
- `incident.bat` — Runs all 5 A15 incident simulations and updates `docs/INCIDENT-001.md`.
- `backup.bat` / `restore.bat` — Creates AES-256 encrypted backups (7 daily / 4 weekly retention) and verifies scratch restore checksums.
- `check.bat` (`check.bat full`) — Runs the full release-gate PASS/FAIL checklist.
- `stop.bat` — Stops running services.

## Production Deployment
See [docs/DEPLOY.md](docs/DEPLOY.md), [docker-compose.prod.yml](docker-compose.prod.yml), [docs/RETENTION.md](docs/RETENTION.md), and [docs/MANUAL_STEPS.md](docs/MANUAL_STEPS.md).

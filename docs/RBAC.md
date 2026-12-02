# PeopleCore RBAC & Route Permission Matrix

> Generated automatically from `api/src/security/permissions.ts` via `scripts/gen-rbac.mjs`. Do not edit by hand.

## 1. Role Least-Privilege Summary

| Role | Granted Permissions | Explicit Exclusions |
|---|---|---|
| `employee` | 15 permissions (self profile, attendance, leave, own payslips, own review, own docs) | Other employees' data, approvals, payroll runs, admin |
| `manager` | Direct reports' attendance, leave, corrections, reviews; team analytics | **NO salary**, **NO payslips**, **NO HR master edits** |
| `hr_officer` | Employee master data, lifecycle, org, shifts, holidays, HR leave/correction step, reviews, docs | **NO salary**, **NO payslips**, **NO bank export** |
| `payroll_specialist` | Salary structures, rule sets, payroll periods/runs/verify, adjustments, all payslips, bank export | **NO documents**, **NO reviews**, **NO admin config** |
| `administrator` | Users/roles, system config, audit logs, job runs/replay | **NO salary**, **NO payslips**, **NO reviews**, **NO documents** |

## 2. Route Registry Matrix

| Route ID | Method | Path | Scope | Unauth | employee | manager | hr_officer | payroll_specialist | administrator |
|---|---|---|---|---|---|---|---|---|---|
| `auth.login` | `POST` | `/api/v1/auth/login` | `public` | ALLOW | ALLOW | ALLOW | ALLOW | ALLOW | ALLOW |
| `auth.refresh` | `POST` | `/api/v1/auth/refresh` | `public` | ALLOW | ALLOW | ALLOW | ALLOW | ALLOW | ALLOW |
| `auth.logout` | `POST` | `/api/v1/auth/logout` | `self` | 401 | ALLOW | 403 | 403 | 403 | 403 |
| `me.get` | `GET` | `/api/v1/me` | `self` | 401 | ALLOW | 403 | 403 | 403 | 403 |
| `me.update_private` | `PATCH` | `/api/v1/me/private` | `self` | 401 | ALLOW | 403 | 403 | 403 | 403 |
| `employees.list` | `GET` | `/api/v1/employees` | `any` | 401 | ALLOW | 403 | 403 | ALLOW | ALLOW |
| `employees.get` | `GET` | `/api/v1/employees/:id` | `direct_report` | 401 | ALLOW | ALLOW | ALLOW | ALLOW | 403 |
| `employees.create` | `POST` | `/api/v1/employees` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `employees.update` | `PATCH` | `/api/v1/employees/:id` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `employees.transition` | `POST` | `/api/v1/employees/:id/transition` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `employees.onboarding.list` | `GET` | `/api/v1/employees/:id/onboarding` | `self` | 401 | ALLOW | 403 | ALLOW | 403 | 403 |
| `employees.onboarding.complete` | `POST` | `/api/v1/employees/:id/onboarding/:taskId/complete` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `departments.list` | `GET` | `/api/v1/departments` | `any` | 401 | ALLOW | 403 | 403 | ALLOW | ALLOW |
| `departments.create` | `POST` | `/api/v1/departments` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `departments.update` | `PATCH` | `/api/v1/departments/:id` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `locations.list` | `GET` | `/api/v1/locations` | `any` | 401 | ALLOW | 403 | 403 | ALLOW | ALLOW |
| `locations.create` | `POST` | `/api/v1/locations` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `shifts.list` | `GET` | `/api/v1/shifts` | `any` | 401 | ALLOW | 403 | 403 | ALLOW | ALLOW |
| `shifts.create` | `POST` | `/api/v1/shifts` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `shifts.assign` | `POST` | `/api/v1/shifts/assign` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `holidays.list` | `GET` | `/api/v1/holidays` | `any` | 401 | ALLOW | 403 | 403 | ALLOW | ALLOW |
| `holidays.create` | `POST` | `/api/v1/holidays` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `attendance.punch` | `POST` | `/api/v1/attendance/punch` | `self` | 401 | ALLOW | 403 | 403 | 403 | 403 |
| `attendance.days.list` | `GET` | `/api/v1/attendance/days` | `direct_report` | 401 | ALLOW | ALLOW | ALLOW | 403 | 403 |
| `attendance.today` | `GET` | `/api/v1/attendance/today` | `self` | 401 | ALLOW | ALLOW | 403 | 403 | 403 |
| `attendance.corrections.list` | `GET` | `/api/v1/attendance/corrections` | `direct_report` | 401 | ALLOW | ALLOW | ALLOW | 403 | 403 |
| `attendance.corrections.create` | `POST` | `/api/v1/attendance/corrections` | `self` | 401 | ALLOW | 403 | 403 | 403 | 403 |
| `attendance.corrections.decide` | `POST` | `/api/v1/attendance/corrections/:id/decide` | `direct_report` | 401 | 403 | ALLOW | ALLOW | 403 | 403 |
| `leave.types.list` | `GET` | `/api/v1/leave/types` | `self` | 401 | ALLOW | 403 | 403 | 403 | 403 |
| `leave.balances.list` | `GET` | `/api/v1/leave/balances` | `self` | 401 | ALLOW | ALLOW | ALLOW | 403 | 403 |
| `leave.preview` | `GET` | `/api/v1/leave/preview` | `self` | 401 | ALLOW | 403 | 403 | 403 | 403 |
| `leave.requests.list` | `GET` | `/api/v1/leave/requests` | `direct_report` | 401 | ALLOW | ALLOW | ALLOW | 403 | 403 |
| `leave.requests.create` | `POST` | `/api/v1/leave/requests` | `self` | 401 | ALLOW | 403 | 403 | 403 | 403 |
| `leave.requests.cancel` | `POST` | `/api/v1/leave/requests/:id/cancel` | `self` | 401 | ALLOW | 403 | 403 | 403 | 403 |
| `leave.requests.decide` | `POST` | `/api/v1/leave/requests/:id/decide` | `direct_report` | 401 | 403 | ALLOW | ALLOW | 403 | 403 |
| `salary.components.list` | `GET` | `/api/v1/salary/components` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `salary.components.create` | `POST` | `/api/v1/salary/components` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `salary.employee.get` | `GET` | `/api/v1/salary/employees/:employeeId` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `salary.employee.set` | `POST` | `/api/v1/salary/employees/:employeeId` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.rulesets.list` | `GET` | `/api/v1/payroll/rule-sets` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.rulesets.create` | `POST` | `/api/v1/payroll/rule-sets` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.periods.list` | `GET` | `/api/v1/payroll/periods` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.periods.create` | `POST` | `/api/v1/payroll/periods` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.periods.lock` | `POST` | `/api/v1/payroll/periods/:id/lock` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.runs.list` | `GET` | `/api/v1/payroll/runs` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.runs.get` | `GET` | `/api/v1/payroll/runs/:id` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.runs.create` | `POST` | `/api/v1/payroll/runs` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.runs.calculate` | `POST` | `/api/v1/payroll/runs/:id/calculate` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.runs.approve` | `POST` | `/api/v1/payroll/runs/:id/approve` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.runs.finalize` | `POST` | `/api/v1/payroll/runs/:id/finalize` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.runs.cancel` | `POST` | `/api/v1/payroll/runs/:id/cancel` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.runs.verify` | `GET` | `/api/v1/payroll/runs/:id/verify` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.adjustments.list` | `GET` | `/api/v1/payroll/adjustments` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payroll.adjustments.create` | `POST` | `/api/v1/payroll/adjustments` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `payslips.list` | `GET` | `/api/v1/payslips` | `self` | 401 | ALLOW | 403 | 403 | ALLOW | 403 |
| `payslips.get` | `GET` | `/api/v1/payslips/:id` | `self` | 401 | ALLOW | 403 | 403 | ALLOW | 403 |
| `exports.bank.create` | `POST` | `/api/v1/exports/bank/:runId` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `exports.bank.download` | `GET` | `/api/v1/exports/bank/:runId/download` | `any` | 401 | 403 | 403 | 403 | ALLOW | 403 |
| `performance.cycles.list` | `GET` | `/api/v1/performance/cycles` | `any` | 401 | ALLOW | ALLOW | ALLOW | 403 | 403 |
| `performance.cycles.create` | `POST` | `/api/v1/performance/cycles` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `performance.cycles.transition` | `POST` | `/api/v1/performance/cycles/:id/transition` | `any` | 401 | 403 | 403 | ALLOW | 403 | 403 |
| `performance.reviews.list` | `GET` | `/api/v1/performance/reviews` | `direct_report` | 401 | ALLOW | ALLOW | ALLOW | 403 | 403 |
| `performance.reviews.self` | `POST` | `/api/v1/performance/reviews/:id/self` | `self` | 401 | ALLOW | 403 | 403 | 403 | 403 |
| `performance.reviews.manager` | `POST` | `/api/v1/performance/reviews/:id/manager` | `direct_report` | 401 | 403 | ALLOW | 403 | 403 | 403 |
| `performance.reviews.finalize` | `POST` | `/api/v1/performance/reviews/:id/finalize` | `direct_report` | 401 | 403 | ALLOW | ALLOW | 403 | 403 |
| `documents.list` | `GET` | `/api/v1/documents` | `self` | 401 | ALLOW | 403 | ALLOW | 403 | 403 |
| `documents.upload` | `POST` | `/api/v1/documents` | `self` | 401 | ALLOW | 403 | ALLOW | 403 | 403 |
| `documents.download_url` | `GET` | `/api/v1/documents/:id/download-url` | `self` | 401 | ALLOW | 403 | ALLOW | 403 | 403 |
| `analytics.overview` | `GET` | `/api/v1/analytics/overview` | `direct_report` | 401 | 403 | ALLOW | ALLOW | ALLOW | 403 |
| `admin.users.list` | `GET` | `/api/v1/admin/users` | `any` | 401 | 403 | 403 | 403 | 403 | ALLOW |
| `admin.users.roles` | `PUT` | `/api/v1/admin/users/:id/roles` | `any` | 401 | 403 | 403 | 403 | 403 | ALLOW |
| `admin.config.get` | `GET` | `/api/v1/admin/config` | `any` | 401 | 403 | 403 | 403 | 403 | ALLOW |
| `admin.config.put` | `PUT` | `/api/v1/admin/config/:key` | `any` | 401 | 403 | 403 | 403 | 403 | ALLOW |
| `audit.logs.list` | `GET` | `/api/v1/audit/logs` | `any` | 401 | 403 | 403 | 403 | 403 | ALLOW |
| `audit.access.list` | `GET` | `/api/v1/audit/access-logs` | `any` | 401 | 403 | 403 | 403 | 403 | ALLOW |
| `jobs.runs.list` | `GET` | `/api/v1/jobs/runs` | `any` | 401 | 403 | 403 | 403 | 403 | ALLOW |
| `jobs.runs.trigger` | `POST` | `/api/v1/jobs/trigger/:jobName` | `any` | 401 | 403 | 403 | 403 | 403 | ALLOW |
| `jobs.outbox.dead_letter` | `GET` | `/api/v1/jobs/outbox/dead-letter` | `any` | 401 | 403 | 403 | 403 | 403 | ALLOW |
| `jobs.outbox.replay` | `POST` | `/api/v1/jobs/outbox/:id/replay` | `any` | 401 | 403 | 403 | 403 | 403 | ALLOW |

# PeopleCore Database ER Diagram

```mermaid
erDiagram
  users ||--o{ user_roles : holds
  users ||--|| employees : maps_to
  departments ||--o{ employees : contains
  locations ||--o{ employees : locates
  employees ||--|| employee_private : private_fields
  employees ||--o{ shift_assignments : assigned
  shifts ||--o{ shift_assignments : defines
  employees ||--o{ attendance_events : punches
  employees ||--o{ attendance_days : summarizes
  employees ||--o{ leave_requests : submits
  employees ||--o{ leave_balances : tracks
  employees ||--o{ employee_salary : compensated_by
  payroll_periods ||--o{ payroll_runs : executes
  payroll_runs ||--o{ payroll_entries : produces
  payroll_entries ||--o{ payroll_lines : itemizes
  payroll_runs ||--o{ payslips : issues
  payroll_runs ||--o{ payroll_payments : generates
  payroll_runs ||--o| bank_export_batches : exports
  review_cycles ||--o{ reviews : contains
  employees ||--o{ onboarding_tasks : completes
  employees ||--o{ documents : stores
```

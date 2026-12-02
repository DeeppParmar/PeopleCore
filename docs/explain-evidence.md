# PeopleCore Query EXPLAIN Evidence

Measured against real database indexes (`005_indexes.sql`).

## Directory search (pg_trgm)

```text
Limit  (cost=51.55..55.58 rows=1 width=48) (actual time=6.831..7.197 rows=2 loops=1)
  ->  Bitmap Heap Scan on employees  (cost=51.55..55.58 rows=1 width=48) (actual time=6.468..6.813 rows=2 loops=1)
        Recheck Cond: (lower(((((((first_name || ' '::text) || last_name) || ' '::text) || email) || ' '::text) || employee_code)) ~~ '%sharma%'::text)
        Heap Blocks: exact=2
        ->  Bitmap Index Scan on idx_employees_search_trgm  (cost=0.00..51.55 rows=1 width=0) (actual time=4.901..4.903 rows=2 loops=1)
              Index Cond: (lower(((((((first_name || ' '::text) || last_name) || ' '::text) || email) || ' '::text) || employee_code)) ~~ '%sharma%'::text)
Planning Time: 118.579 ms
Execution Time: 8.187 ms
```

## Attendance by employee + work_date

```text
Limit  (cost=9.87..9.87 rows=2 width=159) (actual time=2.225..2.234 rows=0 loops=1)
  InitPlan 1 (returns $0)
    ->  Limit  (cost=0.14..0.35 rows=1 width=16) (actual time=1.218..1.223 rows=1 loops=1)
          ->  Index Only Scan using employees_pkey on employees  (cost=0.14..51.90 rows=250 width=16) (actual time=1.205..1.206 rows=1 loops=1)
                Heap Fetches: 1
  ->  Sort  (cost=9.51..9.52 rows=2 width=159) (actual time=2.220..2.223 rows=0 loops=1)
        Sort Key: attendance_days.work_date DESC
        Sort Method: quicksort  Memory: 17kB
        ->  Bitmap Heap Scan on attendance_days  (cost=4.16..9.50 rows=2 width=159) (actual time=2.136..2.138 rows=0 loops=1)
              Recheck Cond: (employee_id = $0)
              ->  Bitmap Index Scan on idx_attendance_days_emp_date  (cost=0.00..4.16 rows=2 width=0) (actual time=2.128..2.129 rows=0 loops=1)
                    Index Cond: (employee_id = $0)
Planning Time: 40.940 ms
Execution Time: 2.572 ms
```

## Leave requests by employee + range

```text
Index Scan using idx_leave_requests_emp_dates on leave_requests  (cost=0.50..8.52 rows=1 width=151) (actual time=0.185..0.190 rows=0 loops=1)
  Index Cond: ((employee_id = $0) AND (start_date <= '2026-12-31'::date) AND (end_date >= '2026-12-01'::date))
  InitPlan 1 (returns $0)
    ->  Limit  (cost=0.14..0.35 rows=1 width=16) (actual time=0.015..0.018 rows=1 loops=1)
          ->  Index Only Scan using employees_pkey on employees  (cost=0.14..51.90 rows=250 width=16) (actual time=0.012..0.013 rows=1 loops=1)
                Heap Fetches: 1
Planning Time: 85.426 ms
Execution Time: 0.265 ms
```

## Payroll entries by run_id

```text
Bitmap Heap Scan on payroll_entries  (cost=4.55..9.89 rows=2 width=231) (actual time=1.581..2.750 rows=56 loops=1)
  Recheck Cond: (run_id = $0)
  Heap Blocks: exact=3
  InitPlan 1 (returns $0)
    ->  Limit  (cost=0.14..0.39 rows=1 width=16) (actual time=0.989..0.993 rows=1 loops=1)
          ->  Index Only Scan using payroll_runs_pkey on payroll_runs  (cost=0.14..51.30 rows=210 width=16) (actual time=0.981..0.982 rows=1 loops=1)
                Heap Fetches: 1
  ->  Bitmap Index Scan on idx_payroll_entries_run_emp  (cost=0.00..4.16 rows=2 width=0) (actual time=1.079..1.080 rows=56 loops=1)
        Index Cond: (run_id = $0)
Planning Time: 153.730 ms
Execution Time: 2.968 ms
```

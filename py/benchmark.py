import json
import time
from datetime import date
from pathlib import Path

from app.analytics_engine import (
    AnalyticsAttendanceRow,
    AnalyticsEmployeeRow,
    AnalyticsLeaveRow,
    AnalyticsRequest,
    compute_analytics,
)
from app.payroll_engine import PayrollCalcRequest, calculate_payroll


def run_benchmarks() -> dict:
    # 1. Payroll benchmark: 2,000 employees
    t0 = time.perf_counter()
    employees = [
        {
            "employee_id": f"00000000-0000-0000-0000-{i:012d}",
            "employee_code": f"EMP{i:04d}",
            "hire_date": "2025-01-15",
            "base_salary": str(4500 + (i % 15) * 300) + ".00",
            "components": [
                {
                    "code": "HRA",
                    "name": "Housing",
                    "component_type": "ALLOWANCE",
                    "calc_mode": "PERCENT_OF_BASIC",
                    "amount_or_percent": "20.00",
                    "cap_amount": "2500.00",
                },
                {
                    "code": "HEALTH",
                    "name": "Health",
                    "component_type": "DEDUCTION",
                    "calc_mode": "FIXED",
                    "amount_or_percent": "120.00",
                },
            ],
            "weekday_ot_minutes": (i % 4) * 60,
            "unpaid_leave_days": "0.00",
        }
        for i in range(1, 2001)
    ]
    req = PayrollCalcRequest.model_validate(
        {
            "period_code": "2026-11",
            "period_start": "2026-11-01",
            "period_end": "2026-11-30",
            "snapshot_hash": "bench-2000",
            "rule_set": {
                "version": 1,
                "working_days_basis": "WEEKDAYS_IN_MONTH",
                "overtime_weekday_mult": "1.50",
                "overtime_rest_mult": "2.00",
                "overtime_holiday_mult": "2.50",
                "max_overtime_hours_month": "40.00",
                "tax_slabs": [
                    {"min_amount": "0.00", "max_amount": "3000.00", "rate_percent": "0.00"},
                    {"min_amount": "3000.00", "max_amount": "6000.00", "rate_percent": "10.00"},
                    {"min_amount": "6000.00", "max_amount": None, "rate_percent": "20.00"},
                ],
            },
            "employees": employees,
        }
    )
    payroll_res = calculate_payroll(req)
    payroll_ms = round((time.perf_counter() - t0) * 1000, 2)

    # 2. Analytics benchmark: 10,000 employees x 12 months
    t1 = time.perf_counter()
    an_emps = [
        AnalyticsEmployeeRow(
            department_code=["ENG", "PROD", "OPS", "FIN", "HR", "EXEC"][i % 6],
            department_name="Dept",
            location_code="BLR" if i % 2 == 0 else "BER",
            location_name="City",
            status="TERMINATED" if i % 25 == 0 else "ACTIVE",
            hire_date=date(2025, (i % 12) + 1, 10),
            last_working_day=date(2026, (i % 11) + 1, 28) if i % 25 == 0 else None,
        )
        for i in range(10000)
    ]
    months = [f"2026-{m:02d}" for m in range(1, 13)]
    an_att = [AnalyticsAttendanceRow(month=m, attended_days=190000, scheduled_days=200000) for m in months]
    an_lv = [AnalyticsLeaveRow(month=m, used_days=12000.0, accrued_days=15000.0) for m in months]
    an_res = compute_analytics(
        AnalyticsRequest(as_of=date(2026, 12, 2), scope="org", employees=an_emps, attendance=an_att, leave=an_lv)
    )
    analytics_ms = round((time.perf_counter() - t1) * 1000, 2)

    summary = {
        "payroll_employees": payroll_res.employee_count,
        "payroll_duration_ms": payroll_ms,
        "payroll_total_net": payroll_res.total_net,
        "analytics_employees_x_12m": len(an_emps) * 12,
        "analytics_duration_ms": analytics_ms,
        "analytics_headcount": an_res.headcount_active.value,
    }
    ev_dir = Path(__file__).resolve().parent.parent / "evidence"
    ev_dir.mkdir(parents=True, exist_ok=True)
    (ev_dir / "py-benchmark.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))
    return summary


if __name__ == "__main__":
    run_benchmarks()

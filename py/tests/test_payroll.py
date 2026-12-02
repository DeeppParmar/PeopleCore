import json
from decimal import Decimal
from pathlib import Path

from fastapi.testclient import TestClient

from app.common import get_service_token
from app.payroll import app
from app.payroll_engine import PayrollCalcRequest, calculate_payroll

client = TestClient(app)
AUTH_HEADERS = {"X-Service-Token": get_service_token()}
FIXTURES_DIR = Path(__file__).parent / "fixtures"


def test_payroll_health_and_auth():
    assert client.get("/health").status_code == 200
    # Missing service token -> 401
    res = client.post("/calculate", json={})
    assert res.status_code == 401
    # Invalid service token -> 401
    res_bad = client.post("/calculate", json={}, headers={"X-Service-Token": "wrong-token"})
    assert res_bad.status_code == 401


def test_golden_payroll_fixture():
    raw_in = json.loads((FIXTURES_DIR / "golden_payroll_input.json").read_text(encoding="utf-8"))
    expected = json.loads((FIXTURES_DIR / "golden_payroll_expected.json").read_text(encoding="utf-8"))
    res = client.post("/calculate", json=raw_in, headers=AUTH_HEADERS)
    assert res.status_code == 200
    body = res.json()
    assert body == expected


def test_rounding_half_up_and_sum_of_rounded_lines():
    # Base 1000.05 with 10% allowance = 100.005 -> ROUND_HALF_UP -> 100.01
    # Deduction 5% of basic = 50.0025 -> 50.00
    payload = {
        "period_code": "2026-12",
        "period_start": "2026-12-01",
        "period_end": "2026-12-31",
        "snapshot_hash": "round-test",
        "rule_set": {
            "version": 1,
            "working_days_basis": "FIXED_30",
            "overtime_weekday_mult": "1.50",
            "overtime_rest_mult": "2.00",
            "overtime_holiday_mult": "2.50",
            "max_overtime_hours_month": "40.00",
            "tax_slabs": [{"min_amount": "0.00", "max_amount": None, "rate_percent": "0.00"}],
        },
        "employees": [
            {
                "employee_id": "e1",
                "employee_code": "EMP-R1",
                "hire_date": "2025-01-01",
                "base_salary": "1000.05",
                "components": [
                    {
                        "code": "A1",
                        "name": "Allowance 1",
                        "component_type": "ALLOWANCE",
                        "calc_mode": "PERCENT_OF_BASIC",
                        "amount_or_percent": "10.00",
                    },
                    {
                        "code": "A2",
                        "name": "Allowance 2",
                        "component_type": "ALLOWANCE",
                        "calc_mode": "PERCENT_OF_BASIC",
                        "amount_or_percent": "10.00",
                    },
                ],
            }
        ],
    }
    res = calculate_payroll(PayrollCalcRequest.model_validate(payload))
    entry = res.entries[0]
    # Each allowance line rounds 100.005 -> 100.01; sum of rounded allowances = 200.02 (NOT 200.01!)
    assert entry.total_allowances == "200.02"
    assert entry.gross_pay == "1200.07"


def test_leap_year_feb_2027_vs_2028_proration():
    base_rules = {
        "version": 1,
        "working_days_basis": "CALENDAR_DAYS",
        "overtime_weekday_mult": "1.50",
        "overtime_rest_mult": "2.00",
        "overtime_holiday_mult": "2.50",
        "max_overtime_hours_month": "40.00",
        "tax_slabs": [{"min_amount": "0.00", "max_amount": None, "rate_percent": "0.00"}],
    }
    emp_14_days = {
        "employee_id": "e-leap",
        "employee_code": "EMP-LEAP",
        "hire_date": "2027-02-15",
        "base_salary": "2800.00",
    }
    res_2027 = calculate_payroll(
        PayrollCalcRequest.model_validate(
            {
                "period_code": "2027-02",
                "period_start": "2027-02-01",
                "period_end": "2027-02-28",
                "snapshot_hash": "feb-2027",
                "rule_set": base_rules,
                "employees": [emp_14_days],
            }
        )
    )
    assert res_2027.entries[0].basis_days == 28
    assert res_2027.entries[0].active_days == 14
    assert res_2027.entries[0].gross_pay == "1400.00"

    emp_2028 = {
        "employee_id": "e-leap",
        "employee_code": "EMP-LEAP",
        "hire_date": "2028-02-15",
        "base_salary": "2900.00",
    }
    res_2028 = calculate_payroll(
        PayrollCalcRequest.model_validate(
            {
                "period_code": "2028-02",
                "period_start": "2028-02-01",
                "period_end": "2028-02-29",
                "snapshot_hash": "feb-2028",
                "rule_set": base_rules,
                "employees": [emp_2028],
            }
        )
    )
    assert res_2028.entries[0].basis_days == 29
    assert res_2028.entries[0].active_days == 15
    assert res_2028.entries[0].gross_pay == "1500.00"


def test_overtime_cap_and_float_rejection():
    # Reject raw floats in HTTP JSON
    bad_payload = {
        "period_code": "2026-12",
        "period_start": "2026-12-01",
        "period_end": "2026-12-31",
        "snapshot_hash": "bad-float",
        "rule_set": {
            "version": 1,
            "working_days_basis": "FIXED_30",
            "overtime_weekday_mult": "1.50",
            "overtime_rest_mult": "2.00",
            "overtime_holiday_mult": "2.50",
            "max_overtime_hours_month": "10.00",
            "tax_slabs": [],
        },
        "employees": [
            {
                "employee_id": "e1",
                "employee_code": "EMP1",
                "hire_date": "2025-01-01",
                "base_salary": 5000.5,
            }
        ],
    }
    res = client.post("/calculate", json=bad_payload, headers=AUTH_HEADERS)
    assert res.status_code == 422

    # Valid string Decimals with overtime exceeding 10h monthly cap (600 mins)
    bad_payload["employees"][0]["base_salary"] = "2400.00"
    bad_payload["employees"][0]["weekday_ot_minutes"] = 900  # 15h requested, capped at 10h
    res_ok = client.post("/calculate", json=bad_payload, headers=AUTH_HEADERS)
    assert res_ok.status_code == 200
    # Hourly = 2400 / (30 * 8) = 10.00/hr * 10h * 1.50 = 150.00
    assert Decimal(res_ok.json()["entries"][0]["overtime_pay"]) == Decimal("150.00")

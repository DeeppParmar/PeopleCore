from fastapi.testclient import TestClient

from app.analytics import app
from app.common import get_service_token

client = TestClient(app)
AUTH_HEADERS = {"X-Service-Token": get_service_token()}


def test_analytics_health_and_auth():
    assert client.get("/health").status_code == 200
    assert client.post("/analyze", json={}).status_code == 401


def test_analytics_metrics_and_formulas():
    payload = {
        "as_of": "2026-12-02",
        "scope": "org",
        "employees": [
            {
                "department_code": "ENG",
                "department_name": "Engineering",
                "location_code": "BLR",
                "location_name": "Bengaluru",
                "status": "ACTIVE",
                "hire_date": "2025-01-10",
            },
            {
                "department_code": "ENG",
                "department_name": "Engineering",
                "location_code": "BER",
                "location_name": "Berlin",
                "status": "TERMINATED",
                "hire_date": "2025-02-01",
                "last_working_day": "2026-10-31",
            },
        ],
        "attendance": [{"month": "2026-11", "attended_days": 19, "scheduled_days": 20}],
        "leave": [{"month": "2026-11", "used_days": 3.0, "accrued_days": 15.0}],
    }
    res = client.post("/analyze", json=payload, headers=AUTH_HEADERS)
    assert res.status_code == 200
    body = res.json()
    assert body["headcount_active"]["value"] == 1.0
    assert body["attendance_rate"]["value"] == 95.0
    assert body["attendance_rate"]["formula"] == "(attended_days / scheduled_days) * 100"
    assert body["leave_utilization"]["value"] == 20.0
    assert body["trailing_12m_attrition"]["numerator"] == 1.0
    assert len(body["monthly_series"]) == 12


def test_analytics_rejects_salary_or_names():
    bad = {
        "as_of": "2026-12-02",
        "scope": "org",
        "employees": [
            {
                "department_code": "ENG",
                "department_name": "Engineering",
                "location_code": "BLR",
                "location_name": "Bengaluru",
                "status": "ACTIVE",
                "hire_date": "2025-01-10",
                "base_salary": "9000.00",
            }
        ],
    }
    res = client.post("/analyze", json=bad, headers=AUTH_HEADERS)
    assert res.status_code == 422

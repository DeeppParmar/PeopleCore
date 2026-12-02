from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class AnalyticsEmployeeRow(BaseModel):
    # extra="forbid" ensures salary fields or PII names can NEVER be accepted by analytics
    model_config = ConfigDict(extra="forbid")
    department_code: str
    department_name: str
    location_code: str
    location_name: str
    status: Literal["ONBOARDING", "ACTIVE", "ON_NOTICE", "TERMINATED"]
    hire_date: date
    last_working_day: date | None = None


class AnalyticsAttendanceRow(BaseModel):
    model_config = ConfigDict(extra="forbid")
    month: str  # YYYY-MM
    attended_days: int = Field(ge=0)
    scheduled_days: int = Field(ge=0)


class AnalyticsLeaveRow(BaseModel):
    model_config = ConfigDict(extra="forbid")
    month: str  # YYYY-MM
    used_days: float = Field(ge=0)
    accrued_days: float = Field(ge=0)


class AnalyticsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    as_of: date
    scope: Literal["team", "org"] = "org"
    employees: list[AnalyticsEmployeeRow]
    attendance: list[AnalyticsAttendanceRow] = Field(default_factory=list)
    leave: list[AnalyticsLeaveRow] = Field(default_factory=list)


class MetricResult(BaseModel):
    value: float
    unit: str
    formula: str
    numerator: float
    denominator: float


class BucketCount(BaseModel):
    key: str
    label: str
    count: int


class MonthlySeriesPoint(BaseModel):
    month: str
    headcount: int
    hires: int
    leavers: int
    attrition_rate_pct: float
    attendance_rate_pct: float
    leave_utilization_pct: float


class AnalyticsResponse(BaseModel):
    as_of: str
    scope: str
    headcount_active: MetricResult
    attendance_rate: MetricResult
    leave_utilization: MetricResult
    trailing_12m_attrition: MetricResult
    by_department: list[BucketCount]
    by_location: list[BucketCount]
    monthly_series: list[MonthlySeriesPoint]


def last_12_months(as_of: date) -> list[str]:
    months: list[str] = []
    y, m = as_of.year, as_of.month
    for _ in range(12):
        months.append(f"{y:04d}-{m:02d}")
        m -= 1
        if m == 0:
            m = 12
            y -= 1
    months.reverse()
    return months


def month_end_date(ym: str) -> date:
    y, m = map(int, ym.split("-"))
    if m == 12:
        return date(y, 12, 31)
    return date(y, m + 1, 1).fromordinal(date(y, m + 1, 1).toordinal() - 1)


def compute_analytics(req: AnalyticsRequest) -> AnalyticsResponse:
    active_emps = [
        e
        for e in req.employees
        if e.hire_date <= req.as_of
        and e.status in ("ACTIVE", "ON_NOTICE")
        and (e.last_working_day is None or e.last_working_day >= req.as_of or e.status == "ON_NOTICE")
    ]
    total_considered = len(req.employees)

    dept_counts: dict[str, tuple[str, int]] = {}
    loc_counts: dict[str, tuple[str, int]] = {}
    for e in active_emps:
        d_label, d_cnt = dept_counts.get(e.department_code, (e.department_name, 0))
        dept_counts[e.department_code] = (d_label, d_cnt + 1)
        l_label, l_cnt = loc_counts.get(e.location_code, (e.location_name, 0))
        loc_counts[e.location_code] = (l_label, l_cnt + 1)

    att_num = sum(a.attended_days for a in req.attendance)
    att_den = sum(a.scheduled_days for a in req.attendance)
    att_rate = round((att_num / att_den) * 100, 2) if att_den > 0 else 0.0

    leave_num = round(sum(lv.used_days for lv in req.leave), 2)
    leave_den = round(sum(lv.accrued_days for lv in req.leave), 2)
    leave_util = round((leave_num / leave_den) * 100, 2) if leave_den > 0 else 0.0

    months = last_12_months(req.as_of)
    att_by_month: dict[str, tuple[int, int]] = {}
    for a in req.attendance:
        p_num, p_den = att_by_month.get(a.month, (0, 0))
        att_by_month[a.month] = (p_num + a.attended_days, p_den + a.scheduled_days)

    leave_by_month: dict[str, tuple[float, float]] = {}
    for lv in req.leave:
        u, ac = leave_by_month.get(lv.month, (0.0, 0.0))
        leave_by_month[lv.month] = (u + lv.used_days, ac + lv.accrued_days)

    series: list[MonthlySeriesPoint] = []
    total_leavers_12m = 0
    headcount_samples: list[int] = []

    for ym in months:
        m_end = month_end_date(ym)
        m_start = date(m_end.year, m_end.month, 1)

        hc = sum(
            1
            for e in req.employees
            if e.hire_date <= m_end
            and e.status != "ONBOARDING"
            and (e.status != "TERMINATED" or (e.last_working_day is not None and e.last_working_day > m_end))
        )
        hires = sum(1 for e in req.employees if m_start <= e.hire_date <= m_end)
        leavers = sum(
            1
            for e in req.employees
            if e.status == "TERMINATED" and e.last_working_day is not None and m_start <= e.last_working_day <= m_end
        )
        total_leavers_12m += leavers
        headcount_samples.append(hc)

        m_att_num, m_att_den = att_by_month.get(ym, (0, 0))
        m_att_rate = round((m_att_num / m_att_den) * 100, 2) if m_att_den > 0 else 0.0
        m_lv_u, m_lv_a = leave_by_month.get(ym, (0.0, 0.0))
        m_lv_rate = round((m_lv_u / m_lv_a) * 100, 2) if m_lv_a > 0 else 0.0
        m_attr_rate = round((leavers / max(hc, 1)) * 100, 2)

        series.append(
            MonthlySeriesPoint(
                month=ym,
                headcount=hc,
                hires=hires,
                leavers=leavers,
                attrition_rate_pct=m_attr_rate,
                attendance_rate_pct=m_att_rate,
                leave_utilization_pct=m_lv_rate,
            )
        )

    avg_hc_12m = round(sum(headcount_samples) / len(headcount_samples), 2) if headcount_samples else 0.0
    t12_attr = round((total_leavers_12m / avg_hc_12m) * 100, 2) if avg_hc_12m > 0 else 0.0

    return AnalyticsResponse(
        as_of=req.as_of.isoformat(),
        scope=req.scope,
        headcount_active=MetricResult(
            value=float(len(active_emps)),
            unit="employees",
            formula="active_and_on_notice_employees / total_scoped_records",
            numerator=float(len(active_emps)),
            denominator=float(max(total_considered, 1)),
        ),
        attendance_rate=MetricResult(
            value=att_rate,
            unit="%",
            formula="(attended_days / scheduled_days) * 100",
            numerator=float(att_num),
            denominator=float(att_den),
        ),
        leave_utilization=MetricResult(
            value=leave_util,
            unit="%",
            formula="(used_leave_days / accrued_leave_days) * 100",
            numerator=float(leave_num),
            denominator=float(leave_den),
        ),
        trailing_12m_attrition=MetricResult(
            value=t12_attr,
            unit="%",
            formula="(leavers_last_12m / average_monthly_headcount_12m) * 100",
            numerator=float(total_leavers_12m),
            denominator=float(avg_hc_12m),
        ),
        by_department=[
            BucketCount(key=k, label=lbl, count=cnt) for k, (lbl, cnt) in sorted(dept_counts.items())
        ],
        by_location=[
            BucketCount(key=k, label=lbl, count=cnt) for k, (lbl, cnt) in sorted(loc_counts.items())
        ],
        monthly_series=series,
    )

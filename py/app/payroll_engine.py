from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated, Any, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field

from app.common import sha256_canonical

CENT = Decimal("0.01")


def reject_float_to_decimal(v: Any) -> Decimal:
    if isinstance(v, float):
        raise ValueError("Float inputs are forbidden for monetary/rate fields; use decimal strings")
    if isinstance(v, bool):
        raise ValueError("Boolean is not a valid Decimal")
    return Decimal(str(v))


StrictDecimal = Annotated[Decimal, BeforeValidator(reject_float_to_decimal)]


def round_half_up(val: Decimal) -> Decimal:
    return val.quantize(CENT, rounding=ROUND_HALF_UP)


def fmt(val: Decimal) -> str:
    return f"{round_half_up(val):.2f}"


class TaxSlab(BaseModel):
    model_config = ConfigDict(extra="forbid")
    min_amount: StrictDecimal
    max_amount: StrictDecimal | None = None
    rate_percent: StrictDecimal


class RuleSetInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int
    working_days_basis: Literal["CALENDAR_DAYS", "WEEKDAYS_IN_MONTH", "FIXED_30"]
    overtime_weekday_mult: StrictDecimal
    overtime_rest_mult: StrictDecimal
    overtime_holiday_mult: StrictDecimal
    max_overtime_hours_month: StrictDecimal
    unpaid_leave_mode: Literal["DAILY_PRORATION"] = "DAILY_PRORATION"
    rounding_mode: Literal["ROUND_HALF_UP"] = "ROUND_HALF_UP"
    tax_slabs: list[TaxSlab]
    is_synthetic_label: str = "Synthetic rules - not real tax law"


class ComponentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str
    name: str
    component_type: Literal["EARNING", "ALLOWANCE", "DEDUCTION"]
    calc_mode: Literal["FIXED", "PERCENT_OF_BASIC", "PERCENT_OF_GROSS"]
    amount_or_percent: StrictDecimal
    cap_amount: StrictDecimal | None = None


class AdjustmentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    amount: StrictDecimal
    reason: str


class EmployeePayrollInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    employee_id: str
    employee_code: str
    hire_date: date
    last_working_day: date | None = None
    base_salary: StrictDecimal
    components: list[ComponentInput] = Field(default_factory=list)
    weekday_ot_minutes: int = Field(ge=0, default=0)
    rest_ot_minutes: int = Field(ge=0, default=0)
    holiday_ot_minutes: int = Field(ge=0, default=0)
    unpaid_leave_days: StrictDecimal = Decimal("0.00")
    adjustments: list[AdjustmentInput] = Field(default_factory=list)
    prev_net_pay: StrictDecimal | None = None


class PayrollCalcRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    period_code: str
    period_start: date
    period_end: date
    snapshot_hash: str
    rule_set: RuleSetInput
    employees: list[EmployeePayrollInput]


class PayrollLineOutput(BaseModel):
    code: str
    label: str
    line_type: Literal["EARNING", "ALLOWANCE", "OVERTIME", "ADJUSTMENT", "DEDUCTION", "TAX", "UNPAID_LEAVE"]
    amount: str
    formula_note: str


class EmployeePayrollOutput(BaseModel):
    employee_id: str
    employee_code: str
    basis_days: int
    active_days: int
    gross_pay: str
    total_allowances: str
    overtime_pay: str
    unpaid_leave_deduction: str
    tax_deduction: str
    other_deductions: str
    net_pay: str
    prev_net_pay: str | None
    variance_pct: str | None
    variance_flag: bool
    calc_hash: str
    lines: list[PayrollLineOutput]


class PayrollCalcResponse(BaseModel):
    period_code: str
    snapshot_hash: str
    calc_hash: str
    employee_count: int
    total_gross: str
    total_deductions: str
    total_net: str
    is_synthetic_label: str
    entries: list[EmployeePayrollOutput]


def count_basis_days(start: date, end: date, basis: str) -> int:
    if basis == "FIXED_30":
        return 30
    if basis == "CALENDAR_DAYS":
        return (end - start).days + 1
    # WEEKDAYS_IN_MONTH
    count = 0
    cur = start
    while cur <= end:
        if cur.weekday() < 5:
            count += 1
        cur += timedelta(days=1)
    return max(count, 1)


def count_active_days(start: date, end: date, hire: date, lwd: date | None, basis: str) -> int:
    eff_start = max(start, hire)
    eff_end = min(end, lwd) if lwd else end
    if eff_end < eff_start:
        return 0
    if basis == "FIXED_30":
        full_cal = (end - start).days + 1
        act_cal = (eff_end - eff_start).days + 1
        if act_cal >= full_cal:
            return 30
        return round(act_cal * 30 / full_cal)
    if basis == "CALENDAR_DAYS":
        return (eff_end - eff_start).days + 1
    count = 0
    cur = eff_start
    while cur <= eff_end:
        if cur.weekday() < 5:
            count += 1
        cur += timedelta(days=1)
    return count


def compute_progressive_tax(taxable: Decimal, slabs: list[TaxSlab]) -> Decimal:
    if taxable <= Decimal("0"):
        return Decimal("0.00")
    total_tax = Decimal("0.00")
    for slab in sorted(slabs, key=lambda s: s.min_amount):
        if taxable <= slab.min_amount:
            continue
        upper = min(taxable, slab.max_amount) if slab.max_amount is not None else taxable
        band = max(Decimal("0.00"), upper - slab.min_amount)
        band_tax = round_half_up(band * slab.rate_percent / Decimal("100"))
        total_tax += band_tax
    return round_half_up(total_tax)


def calculate_payroll(req: PayrollCalcRequest) -> PayrollCalcResponse:
    basis_days = count_basis_days(req.period_start, req.period_end, req.rule_set.working_days_basis)
    entries: list[EmployeePayrollOutput] = []

    run_total_gross = Decimal("0.00")
    run_total_deductions = Decimal("0.00")
    run_total_net = Decimal("0.00")

    for emp in req.employees:
        active_days = count_active_days(
            req.period_start, req.period_end, emp.hire_date, emp.last_working_day, req.rule_set.working_days_basis
        )
        prorate_ratio = Decimal(active_days) / Decimal(basis_days) if basis_days > 0 else Decimal("0")
        lines: list[PayrollLineOutput] = []

        # 1. Base Salary (prorated)
        prorated_base = round_half_up(emp.base_salary * prorate_ratio)
        lines.append(
            PayrollLineOutput(
                code="BASE",
                label="Base Salary",
                line_type="EARNING",
                amount=fmt(prorated_base),
                formula_note=f"{fmt(emp.base_salary)} * {active_days}/{basis_days}",
            )
        )

        # 2. Allowances & Fixed/Basic-percent Earnings
        allowances_sum = Decimal("0.00")
        extra_earnings_sum = Decimal("0.00")
        for comp in emp.components:
            if comp.component_type not in ("EARNING", "ALLOWANCE"):
                continue
            if comp.calc_mode == "FIXED":
                raw_amt = comp.amount_or_percent * prorate_ratio
            elif comp.calc_mode == "PERCENT_OF_BASIC":
                raw_amt = prorated_base * comp.amount_or_percent / Decimal("100")
            else:
                raw_amt = prorated_base * comp.amount_or_percent / Decimal("100")
            if comp.cap_amount is not None:
                raw_amt = min(raw_amt, comp.cap_amount)
            amt = round_half_up(raw_amt)
            if comp.component_type == "ALLOWANCE":
                allowances_sum += amt
            else:
                extra_earnings_sum += amt
            lines.append(
                PayrollLineOutput(
                    code=comp.code,
                    label=comp.name,
                    line_type=comp.component_type,
                    amount=fmt(amt),
                    formula_note=f"{comp.calc_mode}({fmt(comp.amount_or_percent)})",
                )
            )

        # 3. Overtime (capped by max_overtime_hours_month)
        max_ot_mins = int(req.rule_set.max_overtime_hours_month * Decimal("60"))
        rem_mins = max_ot_mins
        wk_mins = min(emp.weekday_ot_minutes, rem_mins)
        rem_mins -= wk_mins
        rs_mins = min(emp.rest_ot_minutes, rem_mins)
        rem_mins -= rs_mins
        hl_mins = min(emp.holiday_ot_minutes, rem_mins)

        hourly_rate = emp.base_salary / (Decimal(basis_days) * Decimal("8")) if basis_days > 0 else Decimal("0")
        ot_weekday_pay = round_half_up(hourly_rate * (Decimal(wk_mins) / Decimal("60")) * req.rule_set.overtime_weekday_mult)
        ot_rest_pay = round_half_up(hourly_rate * (Decimal(rs_mins) / Decimal("60")) * req.rule_set.overtime_rest_mult)
        ot_holiday_pay = round_half_up(hourly_rate * (Decimal(hl_mins) / Decimal("60")) * req.rule_set.overtime_holiday_mult)
        overtime_pay = ot_weekday_pay + ot_rest_pay + ot_holiday_pay

        if overtime_pay > Decimal("0.00"):
            lines.append(
                PayrollLineOutput(
                    code="OVERTIME",
                    label="Overtime Pay",
                    line_type="OVERTIME",
                    amount=fmt(overtime_pay),
                    formula_note=f"wk={wk_mins}m@{req.rule_set.overtime_weekday_mult}x, rest={rs_mins}m@{req.rule_set.overtime_rest_mult}x, hol={hl_mins}m@{req.rule_set.overtime_holiday_mult}x",
                )
            )

        # 4. Adjustments (positive add to gross, negative reduce net via deduction/adjustment)
        pos_adj_sum = Decimal("0.00")
        neg_adj_sum = Decimal("0.00")
        for adj in emp.adjustments:
            amt = round_half_up(adj.amount)
            if amt >= Decimal("0.00"):
                pos_adj_sum += amt
            else:
                neg_adj_sum += abs(amt)
            lines.append(
                PayrollLineOutput(
                    code=f"ADJ-{adj.id[:8]}",
                    label=f"Adjustment: {adj.reason}",
                    line_type="ADJUSTMENT",
                    amount=fmt(amt),
                    formula_note="Prior-period adjustment",
                )
            )

        # Gross Pay = sum of rounded earning + allowance + overtime + positive adjustments
        gross_pay = prorated_base + extra_earnings_sum + allowances_sum + overtime_pay + pos_adj_sum

        # 5. Unpaid Leave Deduction = base / basis_days * unpaid_leave_days
        unpaid_ded = Decimal("0.00")
        if emp.unpaid_leave_days > Decimal("0.00") and basis_days > 0:
            daily_rate = emp.base_salary / Decimal(basis_days)
            unpaid_ded = round_half_up(daily_rate * emp.unpaid_leave_days)
            lines.append(
                PayrollLineOutput(
                    code="UNPAID_LEAVE",
                    label="Unpaid Leave Deduction",
                    line_type="UNPAID_LEAVE",
                    amount=fmt(unpaid_ded),
                    formula_note=f"{fmt(emp.base_salary)} / {basis_days} * {fmt(emp.unpaid_leave_days)}d",
                )
            )

        # 6. Deductions
        other_ded_sum = Decimal("0.00")
        for comp in emp.components:
            if comp.component_type != "DEDUCTION":
                continue
            if comp.calc_mode == "FIXED":
                raw_ded = comp.amount_or_percent * prorate_ratio
            elif comp.calc_mode == "PERCENT_OF_BASIC":
                raw_ded = prorated_base * comp.amount_or_percent / Decimal("100")
            else:
                raw_ded = gross_pay * comp.amount_or_percent / Decimal("100")
            if comp.cap_amount is not None:
                raw_ded = min(raw_ded, comp.cap_amount)
            amt = round_half_up(raw_ded)
            other_ded_sum += amt
            lines.append(
                PayrollLineOutput(
                    code=comp.code,
                    label=comp.name,
                    line_type="DEDUCTION",
                    amount=fmt(amt),
                    formula_note=f"{comp.calc_mode}({fmt(comp.amount_or_percent)})",
                )
            )

        # 7. Synthetic Progressive Tax
        taxable_income = max(Decimal("0.00"), gross_pay - unpaid_ded)
        tax_ded = compute_progressive_tax(taxable_income, req.rule_set.tax_slabs)
        lines.append(
            PayrollLineOutput(
                code="TAX",
                label="Synthetic Income Tax",
                line_type="TAX",
                amount=fmt(tax_ded),
                formula_note=f"Progressive slabs on {fmt(taxable_income)}",
            )
        )

        total_emp_deductions = unpaid_ded + other_ded_sum + tax_ded + neg_adj_sum
        net_pay = max(Decimal("0.00"), gross_pay - total_emp_deductions)

        # Variance check (>= 10% net pay change vs previous period)
        variance_pct_str: str | None = None
        variance_flag = False
        if emp.prev_net_pay is not None and emp.prev_net_pay > Decimal("0.00"):
            pct = round_half_up(((net_pay - emp.prev_net_pay) / emp.prev_net_pay) * Decimal("100"))
            variance_pct_str = fmt(pct)
            if abs(pct) >= Decimal("10.00"):
                variance_flag = True

        entry_payload = {
            "input": emp.model_dump(mode="json"),
            "output": {
                "gross_pay": fmt(gross_pay),
                "total_allowances": fmt(allowances_sum),
                "overtime_pay": fmt(overtime_pay),
                "unpaid_leave_deduction": fmt(unpaid_ded),
                "tax_deduction": fmt(tax_ded),
                "other_deductions": fmt(other_ded_sum + neg_adj_sum),
                "net_pay": fmt(net_pay),
                "lines": [ln.model_dump(mode="json") for ln in lines],
            },
        }
        emp_calc_hash = sha256_canonical(entry_payload)

        run_total_gross += gross_pay
        run_total_deductions += total_emp_deductions
        run_total_net += net_pay

        entries.append(
            EmployeePayrollOutput(
                employee_id=emp.employee_id,
                employee_code=emp.employee_code,
                basis_days=basis_days,
                active_days=active_days,
                gross_pay=fmt(gross_pay),
                total_allowances=fmt(allowances_sum),
                overtime_pay=fmt(overtime_pay),
                unpaid_leave_deduction=fmt(unpaid_ded),
                tax_deduction=fmt(tax_ded),
                other_deductions=fmt(other_ded_sum + neg_adj_sum),
                net_pay=fmt(net_pay),
                prev_net_pay=fmt(emp.prev_net_pay) if emp.prev_net_pay is not None else None,
                variance_pct=variance_pct_str,
                variance_flag=variance_flag,
                calc_hash=emp_calc_hash,
                lines=lines,
            )
        )

    run_calc_hash = sha256_canonical(
        {
            "snapshot_hash": req.snapshot_hash,
            "rule_set": req.rule_set.model_dump(mode="json"),
            "entries": [e.model_dump(mode="json") for e in entries],
        }
    )

    return PayrollCalcResponse(
        period_code=req.period_code,
        snapshot_hash=req.snapshot_hash,
        calc_hash=run_calc_hash,
        employee_count=len(entries),
        total_gross=fmt(run_total_gross),
        total_deductions=fmt(run_total_deductions),
        total_net=fmt(run_total_net),
        is_synthetic_label=req.rule_set.is_synthetic_label,
        entries=entries,
    )

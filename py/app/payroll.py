from typing import Any

from fastapi import Depends, FastAPI, Request

from app.common import configure_json_logger, request_id_middleware, verify_service_token
from app.payroll_engine import PayrollCalcRequest, PayrollCalcResponse, calculate_payroll

logger = configure_json_logger("peoplecore-payroll")
app = FastAPI(title="PeopleCore Payroll Engine", version="1.0.0")


@app.middleware("http")
async def add_request_id(request: Request, call_next: Any) -> Any:
    return await request_id_middleware(request, call_next, logger)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "payroll"}


@app.get("/ready")
def ready() -> dict[str, str]:
    return {"status": "ok", "service": "payroll"}


@app.post("/calculate", response_model=PayrollCalcResponse, dependencies=[Depends(verify_service_token)])
def calculate(req: PayrollCalcRequest) -> PayrollCalcResponse:
    return calculate_payroll(req)

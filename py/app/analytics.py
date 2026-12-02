from typing import Any

from fastapi import Depends, FastAPI, Request

from app.analytics_engine import AnalyticsRequest, AnalyticsResponse, compute_analytics
from app.common import configure_json_logger, request_id_middleware, verify_service_token

logger = configure_json_logger("peoplecore-analytics")
app = FastAPI(title="PeopleCore Workforce Analytics", version="1.0.0")


@app.middleware("http")
async def add_request_id(request: Request, call_next: Any) -> Any:
    return await request_id_middleware(request, call_next, logger)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "analytics"}


@app.get("/ready")
def ready() -> dict[str, str]:
    return {"status": "ok", "service": "analytics"}


@app.post("/analyze", response_model=AnalyticsResponse, dependencies=[Depends(verify_service_token)])
def analyze(req: AnalyticsRequest) -> AnalyticsResponse:
    return compute_analytics(req)

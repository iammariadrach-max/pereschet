import time
from collections import deque
from typing import Literal

import psycopg
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

import provider
from calculation import MAX_MONEY, preview
from database import check_database, history
from suggestions import SuggestionRequest, SuggestionResponse

app = FastAPI(title="Пересчёт", version="0.9.0")
# Figma can serve sandboxed plugin frames with an opaque origin.
# CORS is not authentication. Preview accepts no layer names or identifiers.
PLUGIN_ORIGINS = ["null", "https://www.figma.com", "https://figma.com"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=PLUGIN_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-Pereschet"],
)


class FeeRule(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    kind: Literal["none", "fixed", "percent"]
    value: int = Field(ge=0, le=MAX_MONEY, description="0, fixed kopecks or 0–10,000 basis points")


class PreviewRequest(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    amount: int = Field(ge=1, le=MAX_MONEY)
    balance: int | None = Field(ge=0, le=MAX_MONEY)
    fee: FeeRule


class PreviewResponse(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    amount: int
    fee: int
    debit: int
    remaining: int | None
    shortfall: int | None
    status: Literal["ok", "insufficient", "unknown"]


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, _exc: RequestValidationError):
    # The default validation body can echo untrusted input, including extra keys.
    return JSONResponse(status_code=422, content={"detail": "invalid_payload"})


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/ready")
def ready() -> dict[str, str]:
    if not check_database(psycopg.connect, psycopg.Error):
        raise HTTPException(status_code=503, detail="database_unavailable")
    return {"status": "ready"}


@app.post("/preview", response_model=PreviewResponse)
def preview_transfer(payload: PreviewRequest) -> dict:
    """Calculate commission, debit and remaining balance in integer kopecks."""
    try:
        return preview(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="invalid_payload") from exc


# Single-process local demo. The check and reservation run without awaiting.
suggestion_times: deque[float] = deque()


@app.post("/suggest", response_model=SuggestionResponse)
async def suggest_roles(payload: SuggestionRequest, request: Request) -> SuggestionResponse:
    origin = request.headers.get("origin")
    if origin is not None and origin not in PLUGIN_ORIGINS:
        raise HTTPException(status_code=403, detail="invalid_origin")
    if request.headers.get("x-pereschet") != "roles":
        raise HTTPException(status_code=403, detail="invalid_request")
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
        raise HTTPException(status_code=415, detail="invalid_content_type")

    now = time.monotonic()
    while suggestion_times and now - suggestion_times[0] >= 60:
        suggestion_times.popleft()
    if len(suggestion_times) >= 6:
        raise HTTPException(status_code=429, detail="rate_limited")
    suggestion_times.append(now)
    try:
        result = await provider.suggest(payload.model_dump())
    except provider.QuotaError:
        raise HTTPException(status_code=503, detail="model_quota") from None
    except provider.ProviderError:
        raise HTTPException(status_code=503, detail="model_unavailable") from None
    try:
        reply = SuggestionResponse.model_validate(result)
        reply.check_coverage(payload)
        return reply
    except ValueError:
        raise HTTPException(status_code=502, detail="invalid_suggestions") from None


class HistoryQuery(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    scenario: str = Field(pattern=r"^[a-f0-9]{64}$")


class Check(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    id: str = Field(pattern=r"^[a-f0-9]{32}$")
    snapshot: str = Field(pattern=r"^[a-f0-9]{64}$")
    checkedAt: int = Field(ge=1, le=253402300799999)
    version: int = Field(ge=1, le=1)
    roles: list[Literal["amount", "fee", "debit", "balance", "remaining", "shortfall", "ignore"]] = Field(min_length=1, max_length=1000)
    source: int = Field(ge=0)
    balanceSource: int | None = Field(ge=0)
    request: PreviewRequest
    result: PreviewResponse


class SaveRequest(HistoryQuery):
    entry: Check


def require_history_access(request: Request):
    origin = request.headers.get("origin")
    if (origin is not None and origin not in PLUGIN_ORIGINS) or request.headers.get("x-pereschet") != "history":
        raise HTTPException(status_code=403, detail="invalid_request")


@app.post("/history/save", response_model=Check)
def save_check(payload: SaveRequest, request: Request):
    require_history_access(request)
    entry = payload.entry
    roles, index = entry.roles, entry.balanceSource
    if (entry.source >= len(roles) or roles[entry.source] != "amount"
            or (index is None) != (entry.request.balance is None)
            or (index is None) != ("balance" not in roles)
            or (index is not None and (index >= len(roles) or roles[index] != "balance"))
            or preview_transfer(entry.request) != entry.result.model_dump()):
        raise HTTPException(status_code=422, detail="invalid_payload")
    try:
        return history(payload.scenario, entry.model_dump())[0]
    except ValueError:
        raise HTTPException(status_code=409, detail="check_id_conflict") from None
    except psycopg.Error:
        raise HTTPException(status_code=503, detail="database_unavailable") from None


@app.post("/history/list", response_model=list[Check])
def recent_checks(payload: HistoryQuery, request: Request):
    require_history_access(request)
    try:
        return history(payload.scenario)
    except psycopg.Error:
        raise HTTPException(status_code=503, detail="database_unavailable") from None

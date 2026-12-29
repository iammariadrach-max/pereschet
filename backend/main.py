from typing import Literal

import psycopg
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from calculation import MAX_MONEY, preview
from database import check_database

app = FastAPI(title="Пересчёт", version="0.3.0")
# Figma can serve sandboxed plugin frames with an opaque origin.
# CORS is not authentication. Preview accepts no layer names or identifiers.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["null", "https://www.figma.com", "https://figma.com"],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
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

import psycopg
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from database import check_database

app = FastAPI(title="Пересчёт", version="0.1.0")
# Figma can serve sandboxed plugin frames with an opaque origin.
# These endpoints expose only service status. CORS is not authentication.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["null", "https://www.figma.com", "https://figma.com"],
    allow_methods=["GET"],
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/ready")
def ready() -> dict[str, str]:
    if not check_database(psycopg.connect, psycopg.Error):
        raise HTTPException(status_code=503, detail="database_unavailable")
    return {"status": "ready"}

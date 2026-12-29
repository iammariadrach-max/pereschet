import os
from unittest.mock import patch

import psycopg
import pytest
from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


@patch("main.psycopg.connect", side_effect=psycopg.OperationalError("sensitive info"))
def test_liveness_is_independent_of_postgres(connect):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    connect.assert_not_called()
    response = client.get("/ready")
    assert response.status_code == 503
    assert response.json() == {"detail": "database_unavailable"}


@pytest.mark.skipif(not os.getenv("PGHOST"), reason="Requires PostgreSQL via PGHOST")
def test_real_postgres():
    response = client.get("/ready")
    assert response.status_code == 200
    assert response.json() == {"status": "ready"}


@pytest.mark.parametrize("origin", ["null", "https://www.figma.com"])
def test_plugin_origin(origin):
    response = client.get("/health", headers={"Origin": origin})
    assert response.headers["access-control-allow-origin"] == origin


def test_unrelated_origin():
    response = client.get("/health", headers={"Origin": "https://example.com"})
    assert "access-control-allow-origin" not in response.headers

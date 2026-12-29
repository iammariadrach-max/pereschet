from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from main import app

client = TestClient(app)
REQUEST = {
    "amount": 2_500_000,
    "balance": 5_000_000,
    "fee": {"kind": "percent", "value": 100},
}


def test_preview_is_stateless():
    with patch("main.psycopg.connect") as connect:
        response = client.post("/preview", json=REQUEST, headers={"Origin": "null"})
        connect.assert_not_called()
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "null"
    assert response.json() == {
        "amount": 2_500_000,
        "fee": 25_000,
        "debit": 2_525_000,
        "remaining": 2_475_000,
        "shortfall": 0,
        "status": "ok",
    }


@pytest.mark.parametrize(
    "balance, expected",
    [
        (None, ("unknown", None, None)),
        (2_500_000, ("insufficient", -25_000, 25_000)),
        (2_525_000, ("ok", 0, 0)),
    ],
)
def test_funds_states(balance, expected):
    response = client.post("/preview", json={**REQUEST, "balance": balance})
    assert response.status_code == 200
    result = response.json()
    assert (result["status"], result["remaining"], result["shortfall"]) == expected


@pytest.mark.parametrize(
    "invalid",
    [
        None, [], {}, {"amount": 1, "fee": REQUEST["fee"]},
        {**REQUEST, "amount": True},
        {**REQUEST, "amount": "25"},
        {**REQUEST, "balance": 500.0},
        {**REQUEST, "fee": {"kind": "fixed", "value": False}},
        {**REQUEST, "fee": {"kind": "none", "value": 1}},
        {**REQUEST, "fee": {"kind": "percent", "value": 10_001}},
        {**REQUEST, "fee": {**REQUEST["fee"], "extra": 0}},
        {**REQUEST, "layer": "private text"},
    ],
)
def test_invalid_fields_are_rejected_without_echoing_input(invalid):
    response = client.post("/preview", json=invalid)
    assert response.status_code == 422
    assert response.json() == {"detail": "invalid_payload"}


@pytest.mark.parametrize("origin", ["null", "https://www.figma.com", "https://figma.com"])
def test_json_preflight(origin):
    response = client.options(
        "/preview",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin
    assert "POST" in response.headers["access-control-allow-methods"]
    assert "content-type" in response.headers["access-control-allow-headers"].lower()

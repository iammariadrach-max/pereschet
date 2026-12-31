from collections import deque
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi.testclient import TestClient

import main

client = TestClient(main.app)
HEADERS = {"X-Pereschet": "roles", "Origin": "null"}
FIRST = {"id": "f1", "frame": "s1", "screen": "input", "kind": "rub", "label": "сумма перевода"}
REQUEST = {"fields": [FIRST, {**FIRST, "id": "f2", "frame": "s2", "screen": "receipt", "label": ""}]}
AMOUNT = {"id": "f1", "role": "amount", "dependsOn": []}
COPY = {"id": "f2", "role": "amount", "dependsOn": ["f1"]}
REPLY = {"fields": [COPY, AMOUNT], "doubts": ["f2"]}


@pytest.fixture(autouse=True)
def model(monkeypatch):
    mock = AsyncMock(return_value=REPLY)
    monkeypatch.setattr(main.provider, "suggest", mock)
    monkeypatch.setattr(main, "suggestion_times", deque())
    return mock


def test_suggest_with_doubts_and_reordered_fields(model):
    response = client.post("/suggest", json=REQUEST, headers=HEADERS)
    assert response.status_code == 200
    assert response.json() == REPLY
    assert response.headers["access-control-allow-origin"] == "null"
    model.assert_awaited_once_with(REQUEST)


def test_valid_transfer_graph_and_independent_fields(model):
    rows = [
        ("amount", []), ("fee", ["f1"]), ("debit", ["f1", "f2"]),
        ("balance", []), ("remaining", ["f4", "f3"]), ("shortfall", ["f4", "f3"]),
        ("ignore", []), ("unknown", []),
    ]
    payload = {"fields": [{**FIRST, "id": f"f{i}"} for i in range(1, len(rows) + 1)]}
    model.return_value = {
        "fields": [{"id": f"f{i}", "role": role, "dependsOn": deps}
                   for i, (role, deps) in enumerate(rows, 1)],
        "doubts": ["f8"],
    }
    response = client.post("/suggest", json=payload, headers=HEADERS)
    assert response.status_code == 200
    assert response.json() == model.return_value


@pytest.mark.parametrize("changes", [
    {"label": "сумма Иван"}, {"label": "номер 12345678"}, {"label": "сумма\nперевода"},
    {"label": " ".join(["сумма"] * 13)}, {"label": 1}, {"raw": "100 ₽"}, {"id": "10:20"},
    {"id": "f2"}, {"frame": "s33"}, {"screen": "my screen"}, {"kind": "usd"},
])
def test_invalid_candidate_never_reaches_model(model, changes):
    response = client.post("/suggest", json={"fields": [{**FIRST, **changes}]}, headers=HEADERS)
    assert response.status_code == 422
    assert response.json() == {"detail": "invalid_payload"}
    model.assert_not_called()


@pytest.mark.parametrize("fields", [
    [], [FIRST, FIRST], [FIRST, {**FIRST, "id": "f2", "screen": "error"}],
    [{**FIRST, "id": f"f{i}"} for i in range(1, 34)],
])
def test_invalid_selection(model, fields):
    assert client.post("/suggest", json={"fields": fields}, headers=HEADERS).status_code == 422
    model.assert_not_called()


@pytest.mark.parametrize("invalid", [
    None, [], {}, {**REPLY, "extra": "sensitive"}, {"fields": [COPY, AMOUNT]},
    {**REPLY, "doubts": ["f3"]}, {**REPLY, "doubts": ["f2", "f2"]},
    {"fields": [AMOUNT], "doubts": []},
    {"fields": [AMOUNT, {**COPY, "id": "f3"}], "doubts": []},
    {**REPLY, "fields": [COPY, AMOUNT, AMOUNT]},
    {**REPLY, "fields": [COPY, {**AMOUNT, "dependsOn": ["f2"]}]},  # cycle
    {**REPLY, "fields": [COPY, {**AMOUNT, "dependsOn": ["f1"]}]},
    {**REPLY, "fields": [AMOUNT, {**COPY, "dependsOn": ["f3"]}]},
    {**REPLY, "fields": [AMOUNT, {**COPY, "dependsOn": ["f1", "f1"]}]},
    {**REPLY, "fields": [AMOUNT, {**COPY, "role": "balance"}]},
    {**REPLY, "fields": [AMOUNT, {**COPY, "role": "unknown"}]},
    {**REPLY, "fields": [COPY, {**AMOUNT, "role": "ignore"}]},
    {**REPLY, "fields": [COPY, {**AMOUNT, "role": "unknown"}]},
    {**REPLY, "fields": [AMOUNT, {**COPY, "role": "invented"}]},
])
def test_invalid_model_reply_is_discarded_in_full(model, invalid):
    model.return_value = invalid
    response = client.post("/suggest", json=REQUEST, headers=HEADERS)
    assert response.status_code == 502
    assert response.json() == {"detail": "invalid_suggestions"}


def test_model_failure_returns_no_private_details(model):
    model.side_effect = main.provider.ProviderError("private")
    response = client.post("/suggest", json=REQUEST, headers=HEADERS)
    assert response.status_code == 503
    assert response.json() == {"detail": "model_unavailable"}


def test_cross_origin_preflight():
    headers = {"Access-Control-Request-Method": "POST",
               "Access-Control-Request-Headers": "content-type,x-pereschet"}
    for origin in main.PLUGIN_ORIGINS:
        response = client.options("/suggest", headers={**headers, "Origin": origin})
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == origin
    assert client.options("/suggest", headers={**headers, "Origin": "https://example.com"}).status_code == 400


@pytest.mark.parametrize("headers", [
    {}, {**HEADERS, "Origin": "https://example.com"}, {**HEADERS, "Content-Type": "application/x+json"},
])
def test_invalid_headers_cannot_trigger_paid_request(model, headers):
    assert client.post("/suggest", headers=headers, json=REQUEST).status_code in (403, 415)
    model.assert_not_called()


def test_rolling_limit_prevents_seventh_call_until_next_minute(monkeypatch, model):
    clock = Mock()
    monkeypatch.setattr(main, "time", clock)
    clock.monotonic.return_value = 10
    for _ in range(6):
        assert client.post("/suggest", headers=HEADERS, json=REQUEST).status_code == 200
    clock.monotonic.return_value = 69
    assert client.post("/suggest", headers=HEADERS, json=REQUEST).status_code == 429
    assert model.await_count == 6
    clock.monotonic.return_value = 70
    assert client.post("/suggest", headers=HEADERS, json=REQUEST).status_code == 200

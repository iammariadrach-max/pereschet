import os
from secrets import token_hex

import psycopg
import pytest
from fastapi.testclient import TestClient

import main

client = TestClient(main.app)
headers = {"X-Pereschet": "history"}


def sample():
    request = {"amount": 150, "balance": 151, "fee": {"kind": "percent", "value": 100}}
    return {"scenario": token_hex(32), "entry": {
        "id": token_hex(16), "checkedAt": 1800000000000, "snapshot": token_hex(32),
        "version": 1, "source": 0, "balanceSource": 1, "roles": ["amount", "balance", "ignore"],
        "request": request, "result": main.preview(request),
    }}


def save(body):
    return client.post("/history/save", json=body, headers=headers)


def listing(scenario):
    return client.post("/history/list", json={"scenario": scenario}, headers=headers)


@pytest.mark.parametrize("changes", [
    {"roles": ["unknown"]}, {"version": 2}, {"version": True}, {"source": 1},
    {"balanceSource": None}, {"balanceSource": 5}, {"source": -1}, {"layer": "PRIVATE"},
    {"snapshot": "PRIVATE"}, {"checkedAt": 0},
])
def test_bad_entry(changes):
    body = sample()
    body["entry"].update(changes)
    response = save(body)
    assert response.status_code == 422 and "PRIVATE" not in response.text


def test_recalculate_before_save():
    body = sample()
    body["entry"]["result"]["fee"] = 1
    assert save(body).status_code == 422


def test_storage_failure_is_safe(monkeypatch):
    def fail(*args):
        raise psycopg.OperationalError("PRIVATE")

    monkeypatch.setattr(main, "history", fail)
    body = sample()
    for response in [save(body), listing(body["scenario"])]:
        assert response.status_code == 503 and "PRIVATE" not in response.text
    assert client.post("/history/save", json=body).status_code == 403
    assert client.post("/history/save", json=body, headers={**headers, "Origin": "https://example.org"}).status_code == 403


@pytest.mark.skipif(not os.environ.get("PGHOST"), reason="requires PostgreSQL")
def test_postgres_replay_and_isolation():
    body = sample()
    scenario, entry = body["scenario"], body["entry"]
    try:
        assert listing(scenario).json() == []
        assert save(body).json() == entry == save(body).json()
        assert listing(scenario).json() == [entry]
        assert listing(token_hex(32)).json() == []
        entry["checkedAt"] += 1
        assert save(body).status_code == 409
        for i in range(21):
            entry.update(id=token_hex(16), checkedAt=entry["checkedAt"] + 1)
            assert save(body).status_code == 200
        items = listing(scenario).json()
        assert len(items) == 20 and items[0] == entry
        assert items[-1]["checkedAt"] == entry["checkedAt"] - 19
    finally:
        with psycopg.connect() as db:
            db.execute("DELETE FROM transfer_checks WHERE scenario = %s", (scenario,))

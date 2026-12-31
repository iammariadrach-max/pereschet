import asyncio
import json
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

import main

PAYLOAD = {"fields": [{"id": "f1", "frame": "s1", "screen": "input",
                       "label": "получатель получит", "kind": "rub"}]}
RESULT = {"fields": [{"id": "f1", "role": "amount", "dependsOn": []}], "doubts": []}


def completion(value, finish="stop"):
    return httpx.Response(200, json={"choices": [{"finish_reason": finish,
                          "message": {"content": json.dumps(value)}}]})


@pytest.fixture
def transport(monkeypatch):
    monkeypatch.setenv("AI_API_KEY", "fake")
    monkeypatch.setattr(main, "suggestion_times", main.deque())
    with patch.object(httpx.AsyncClient, "post", new_callable=AsyncMock) as post, \
            patch.object(asyncio, "sleep", new_callable=AsyncMock) as sleep:
        yield post, sleep


def call():
    return TestClient(main.app).post("/suggest", json=PAYLOAD, headers={"X-Pereschet": "roles"})


def test_contract_and_recovery(transport):
    post, sleep = transport
    post.side_effect = [httpx.ReadTimeout("timeout"), httpx.Response(429, json={
        "error": {"code": "rate_limit_exceeded"}}), completion(RESULT)]
    assert call().json() == RESULT
    assert post.await_count == 3 and sleep.await_count == 2
    body = post.call_args.kwargs["json"]
    assert post.call_args.args == ("https://api.openai.com/v1/chat/completions",)
    assert body["store"] is False
    assert body["response_format"]["json_schema"]["strict"]
    assert json.loads(body["messages"][1]["content"]) == PAYLOAD
    assert "fake" not in json.dumps(body)


def test_retry_limit(transport):
    post, sleep = transport
    post.return_value = httpx.Response(503)
    assert call().status_code == 503
    assert post.await_count == 3 and sleep.await_count == 2


def test_no_key(transport, monkeypatch):
    monkeypatch.delenv("AI_API_KEY")
    assert call().status_code == 503
    transport[0].assert_not_awaited()


@pytest.mark.parametrize("response", [
    httpx.Response(401), httpx.Response(200, text="invalid"),
    completion(RESULT, "length"), completion(None),
    httpx.Response(200, json={"choices": []}),
])
def test_permanent_failure(transport, response):
    post, _ = transport
    post.return_value = response
    assert call().json() == {"detail": "model_unavailable"}
    assert post.await_count == 1


@pytest.mark.parametrize("error", [
    {"type": "insufficient_quota", "code": "credit_balance_exhausted"},
    {"code": "insufficient_quota"},
])
def test_quota_is_not_transient(transport, error):
    post, _ = transport
    post.return_value = httpx.Response(429, json={"error": error})
    assert call().json() == {"detail": "model_quota"}
    assert post.await_count == 1

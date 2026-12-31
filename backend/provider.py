"""Only validated, de-identified candidates reach the model."""
import asyncio
import json
import os
from pathlib import Path

import httpx

from suggestions import SuggestionResponse

PROMPT = (Path(__file__).parent / "prompts" / "roles.txt").read_text("utf-8")
URL = "https://api.openai.com/v1/chat/completions"


class ProviderError(Exception):
    """No provider body, headers or input data in the public error."""


class QuotaError(ProviderError):
    """Retries cannot replenish API credits."""


def _content(response: httpx.Response) -> dict:
    choice = response.json()["choices"][0]
    message = choice["message"]
    if choice["finish_reason"] != "stop" or message.get("refusal"):
        raise ProviderError
    result = json.loads(message["content"])
    if not isinstance(result, dict):
        raise ProviderError
    return result


async def _request(client: httpx.AsyncClient, body: dict) -> dict:
    for delay in (0, 0.5, 1.0):
        if delay:
            await asyncio.sleep(delay)
        try:
            response = await client.post(URL, json=body)
        except httpx.TransportError:
            continue
        if response.status_code == 200:
            return _content(response)
        if response.status_code == 429:
            error = response.json()["error"]
            if (error.get("type") == "insufficient_quota"
                    or error.get("code") in ("insufficient_quota", "credit_balance_exhausted")):
                raise QuotaError
        elif response.status_code not in (408, 500, 502, 503, 504):
            raise ProviderError
    raise ProviderError


async def suggest(payload: dict) -> dict:
    key = os.getenv("AI_API_KEY", "").strip()
    if not key:
        raise ProviderError
    body = {
        "model": os.getenv("AI_MODEL") or "gpt-5.4-mini",
        "store": False,
        "max_completion_tokens": 2400,
        "messages": [
            {"role": "system", "content": PROMPT},
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
        ],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "transfer_roles", "strict": True,
            "schema": SuggestionResponse.model_json_schema(),
        }},
    }
    try:
        async with httpx.AsyncClient(headers={"Authorization": "Bearer " + key},
                                     timeout=18, trust_env=False) as client:
            return await asyncio.wait_for(_request(client, body), timeout=26)
    except (TimeoutError, httpx.HTTPError, ValueError, AttributeError, KeyError,
            IndexError, TypeError, RecursionError):
        raise ProviderError from None

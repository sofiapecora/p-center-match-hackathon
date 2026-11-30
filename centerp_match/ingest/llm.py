"""Shared Claude client: config from .env, structured-output call, on-disk cache."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import TypeVar

import anthropic
from dotenv import load_dotenv
from pydantic import BaseModel

load_dotenv()

MODEL = os.getenv("CENTERP_MODEL", "claude-opus-5-5")
EFFORT = os.getenv("CENTERP_EFFORT", "high")       # low | medium | high | xhigh | max
CACHE_DIR = Path(os.getenv("CENTERP_CACHE_DIR", ".cache/llm"))
# Server-side refusal fallback is a beta feature; proxies may not support it. Opt in with 1.
USE_FALLBACKS = os.getenv("CENTERP_USE_FALLBACKS", "0") == "1"

T = TypeVar("T", bound=BaseModel)

_client: anthropic.Anthropic | None = None


class LLMError(RuntimeError):
    pass


def client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        _client = anthropic.Anthropic(max_retries=4)
    return _client


def _cache_file(parts: list[str]) -> Path:
    key = hashlib.sha256("|".join([MODEL, EFFORT, *parts]).encode()).hexdigest()
    return CACHE_DIR / f"{key}.json"


def parse(
    *,
    label: str,
    system: str,
    content: list[dict],
    schema: type[T],
    cache_key: list[str],
    use_cache: bool = True,
    max_tokens: int = 8000,
    stream: bool = False,
) -> T:
    """One structured-output call, cached on disk by cache_key + model + effort."""
    cache_file = _cache_file(cache_key)
    if use_cache and cache_file.exists():
        return schema.model_validate_json(cache_file.read_text())

    kwargs = dict(
        model=MODEL,
        max_tokens=max_tokens,
        thinking={"type": "adaptive"},
        output_config={"effort": EFFORT},
        system=system,
        messages=[{"role": "user", "content": content}],
        output_format=schema,
    )
    try:
        if USE_FALLBACKS:
            beta = dict(betas=["server-side-fallback-2026-07-01"], fallbacks="default")
            if stream:
                with client().beta.messages.stream(**beta, **kwargs) as s:
                    response = s.get_final_message()
            else:
                response = client().beta.messages.parse(**beta, **kwargs)
        elif stream:   # long outputs: streaming avoids HTTP timeouts
            with client().messages.stream(**kwargs) as s:
                response = s.get_final_message()
        else:
            response = client().messages.parse(**kwargs)
    except anthropic.BadRequestError as e:
        raise LLMError(f"{label}: bad request: {e.message}") from e
    except anthropic.RateLimitError as e:
        raise LLMError(f"{label}: rate limited after retries") from e
    except anthropic.APIStatusError as e:
        raise LLMError(f"{label}: API error {e.status_code}: {e.message}") from e
    except anthropic.APIConnectionError as e:
        raise LLMError(f"{label}: connection error") from e

    if response.stop_reason == "refusal":
        raise LLMError(f"{label}: model refused")
    if response.parsed_output is None:
        raise LLMError(f"{label}: no valid structured output (stop_reason={response.stop_reason})")

    result = response.parsed_output
    if use_cache:
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        cache_file.write_text(json.dumps(result.model_dump(mode="json"), ensure_ascii=False, indent=2))
    return result


def text(
    *,
    label: str,
    system: str,
    content: list[dict],
    cache_key: list[str],
    use_cache: bool = True,
    max_tokens: int = 32000,
) -> str:
    """One plain-text call (streamed), cached on disk."""
    cache_file = _cache_file(cache_key).with_suffix(".txt")
    if use_cache and cache_file.exists():
        return cache_file.read_text()
    kwargs = dict(
        model=MODEL,
        max_tokens=max_tokens,
        thinking={"type": "adaptive"},
        output_config={"effort": EFFORT},
        system=system,
        messages=[{"role": "user", "content": content}],
    )
    try:
        if USE_FALLBACKS:
            with client().beta.messages.stream(
                betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs
            ) as s:
                response = s.get_final_message()
        else:
            with client().messages.stream(**kwargs) as s:
                response = s.get_final_message()
    except anthropic.BadRequestError as e:
        raise LLMError(f"{label}: bad request: {e.message}") from e
    except anthropic.RateLimitError as e:
        raise LLMError(f"{label}: rate limited after retries") from e
    except anthropic.APIStatusError as e:
        raise LLMError(f"{label}: API error {e.status_code}: {e.message}") from e
    except anthropic.APIConnectionError as e:
        raise LLMError(f"{label}: connection error") from e

    if response.stop_reason == "refusal":
        raise LLMError(f"{label}: model refused")
    out = "".join(b.text for b in response.content if b.type == "text")
    if response.stop_reason == "max_tokens":
        out += "\n\n[TRUNCATED: output hit max_tokens]"
    if not out.strip():
        raise LLMError(f"{label}: empty response (stop_reason={response.stop_reason})")
    if use_cache and response.stop_reason != "max_tokens":
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        cache_file.write_text(out)
    return out

"""Connection check:  uv run python -m centerp_match.ingest.check

Verifies that the key + base URL in .env work and that the configured model is available.
"""

from __future__ import annotations

import os
import sys

import anthropic

from .llm import MODEL, client


def main() -> int:
    base = os.getenv("ANTHROPIC_BASE_URL") or "https://api.anthropic.com (default)"
    has_key = bool(os.getenv("ANTHROPIC_AUTH_TOKEN") or os.getenv("ANTHROPIC_API_KEY"))
    print(f"base URL : {base}")
    print(f"key set  : {has_key}")
    print(f"model    : {MODEL}")
    if not has_key:
        print("FAIL: set ANTHROPIC_AUTH_TOKEN (proxy) or ANTHROPIC_API_KEY in .env")
        return 1

    # 1. list models
    try:
        ids = [m.id for m in client().models.list()]
        claude_ids = sorted(i for i in ids if "claude" in i)
        print(f"models   : {len(ids)} available, Claude: {', '.join(claude_ids) or 'none'}")
        if MODEL not in ids:
            print(f"WARN: {MODEL} not listed; set CENTERP_MODEL in .env to one of the above")
    except anthropic.AuthenticationError as e:
        print(f"FAIL: authentication rejected ({e.status_code}). "
              "Try ANTHROPIC_API_KEY instead of ANTHROPIC_AUTH_TOKEN, or check the key.")
        return 1
    except anthropic.APIStatusError as e:
        print(f"WARN: model list failed ({e.status_code}); trying a message anyway")
    except anthropic.APIConnectionError:
        print("FAIL: cannot reach the base URL")
        return 1

    # 2. one tiny message
    try:
        r = client().messages.create(
            model=MODEL,
            max_tokens=256,
            output_config={"effort": "low"},
            messages=[{"role": "user", "content": "Reply with exactly: ok"}],
        )
    except anthropic.NotFoundError:
        print(f"FAIL: model {MODEL} not found on this endpoint")
        return 1
    except anthropic.APIStatusError as e:
        print(f"FAIL: message request failed ({e.status_code}): {e.message}")
        return 1
    except anthropic.APIConnectionError:
        print("FAIL: cannot reach the base URL")
        return 1

    text = "".join(b.text for b in r.content if b.type == "text").strip()
    print(f"reply    : {text!r} (stop_reason={r.stop_reason}, model={r.model})")
    print("OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Connection check and prompt loop.

Run from the project root:  uv run python -m tests.test_tanos

Verifies that the key + base URL in .env work and that the configured model is available,
then lets you type prompts to the model. Type "/map <location>" to assess a location with the
map tool (coordinates or a Google / OpenStreetMap link). Press Enter on an empty line to exit.
"""

from __future__ import annotations

import os
import sys

import anthropic
from dotenv import load_dotenv

from backend.map_tool import assess_location
from backend.schemas import MapLocationRequest

load_dotenv()

MODEL = os.getenv("CENTERP_MODEL", "claude-sonnet-5-5")


def client() -> anthropic.Anthropic:
    return anthropic.Anthropic()


def check_connection() -> bool:
    base = os.getenv("ANTHROPIC_BASE_URL") or "https://api.anthropic.com (default)"
    has_key = bool(os.getenv("ANTHROPIC_AUTH_TOKEN") or os.getenv("ANTHROPIC_API_KEY"))
    print(f"base URL : {base}")
    print(f"key set  : {has_key}")
    print(f"model    : {MODEL}")
    if not has_key:
        print("FAIL: set ANTHROPIC_AUTH_TOKEN (proxy) or ANTHROPIC_API_KEY in .env")
        return False

    try:
        ids = [m.id for m in client().models.list()]
        claude_ids = sorted(i for i in ids if "claude" in i)
        print(f"models   : {len(ids)} available, Claude: {', '.join(claude_ids) or 'none'}")
        if MODEL not in ids:
            print(f"WARN: {MODEL} not listed; set CENTERP_MODEL in .env to one of the above")
    except anthropic.AuthenticationError as e:
        print(
            f"FAIL: authentication rejected ({e.status_code}). "
            "Try ANTHROPIC_API_KEY instead of ANTHROPIC_AUTH_TOKEN, or check the key."
        )
        return False
    except anthropic.APIStatusError as e:
        print(f"WARN: model list failed ({e.status_code}); trying a message anyway")
    except anthropic.APIConnectionError:
        print("FAIL: cannot reach the base URL")
        return False

    try:
        reply = ask("Reply with exactly: ok")
    except anthropic.NotFoundError:
        print(f"FAIL: model {MODEL} not found on this endpoint")
        return False
    except anthropic.APIStatusError as e:
        print(f"FAIL: message request failed ({e.status_code}): {e.message}")
        return False
    except anthropic.APIConnectionError:
        print("FAIL: cannot reach the base URL")
        return False

    print(f"reply    : {reply!r}")
    print("OK")
    return True


def ask(prompt: str) -> str:
    response = client().messages.create(
        model=MODEL,
        max_tokens=1024,
        output_config={"effort": "low"},
        messages=[{"role": "user", "content": prompt}],
    )
    return "".join(block.text for block in response.content if block.type == "text").strip()


def run_map(location: str) -> None:
    try:
        result = assess_location(MapLocationRequest(location=location))
    except Exception as e:
        print(f"error: {e}")
        return
    print(f"model> {result.model_dump_json(indent=2)}")


def prompt_loop() -> None:
    while True:
        prompt = input("\nyou> ").strip()
        if not prompt:
            return
        if prompt.startswith("/map "):
            run_map(prompt[len("/map "):].strip())
            continue
        try:
            print(f"model> {ask(prompt)}")
        except anthropic.APIStatusError as e:
            print(f"error ({e.status_code}): {e.message}")


def main() -> int:
    if not check_connection():
        return 1
    prompt_loop()
    return 0


if __name__ == "__main__":
    sys.exit(main())

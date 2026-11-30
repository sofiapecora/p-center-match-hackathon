"""Tool: given the characteristics of a venue, list the sports it could host and the conditions they need.

The requirements in data/ are sent as the system context, and the venue data is the user message.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import anthropic
from dotenv import load_dotenv

from backend.schemas import VenueAnalysisRequest, VenueAnalysisResult

load_dotenv()

MODEL = os.getenv("CENTERP_MODEL", "claude-sonnet-5-5")
DATA_DIR = Path(__file__).resolve().parent.parent / "data"

PROMPT_TEMPLATE = """Below are the characteristics of a venue (terrain), grouped by stage: \
dimensions, ceiling height, and so on.

Venue description (free text, may be incomplete):
{venue}

Using only the requirements in the context:
1. Suggest only the sports whose hard requirements the venue meets. If it cannot yet \
be judged because a needed value is missing, included in the report but incluiding the \
warning of the missing information.
2. If a sport fails a requirement the venue data already settles (for example, a \
ceiling below the minimum), do not suggest it at all, and do not mention it in the \
suggestions. Do not offer it as an option even if other requirements look fine.
3. For each suggested sport, summarize the conditions it needs that the venue meets \
or fails.
4. Mark only values that are missing from the venue data as "More information needed". \
A missing value is not a reason to reject a sport.

Return only a JSON object that matches this JSON schema, with no text before or after it:
{schema}
"""


def load_requirements() -> str:
    files = sorted(DATA_DIR.glob("*.json"))
    return "\n\n".join(f"# {f.name}\n{f.read_text(encoding='utf-8')}" for f in files)


def analyze_venue(request: VenueAnalysisRequest) -> VenueAnalysisResult:
    """Return the sports this venue could host, as a structured result for downstream reasoning."""
    prompt = PROMPT_TEMPLATE.format(
        venue=request.venue,
        schema=json.dumps(VenueAnalysisResult.model_json_schema(), indent=2),
    )
    response = anthropic.Anthropic().messages.create(
        model=MODEL,
        max_tokens=4096,
        output_config={"effort": "low"},
        system=load_requirements(),
        messages=[{"role": "user", "content": prompt}],
    )
    text = "".join(block.text for block in response.content if block.type == "text")
    return VenueAnalysisResult.model_validate_json(_strip_code_fence(text))


def _strip_code_fence(text: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1].rsplit("```", 1)[0]
    return text.strip()

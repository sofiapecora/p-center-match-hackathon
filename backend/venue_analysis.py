"""Tool: given the characteristics of a venue, list the sports it could host and the conditions they need.

The requirements in data/ are sent as the system context, and the venue data is the user message.
"""

from __future__ import annotations

import anthropic

from backend.config import ANALYSIS_MODEL as MODEL, DATA_DIR
from backend.schemas import VenueAnalysisRequest, VenueAnalysisResult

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
5. Write `reply` as a short, conversational plain-text message to the user based on the \
results above, in the same language as the venue description. The reply must always end \
with a concrete proposal, even when data is missing: name the sports that look most likely \
to fit (or, if nothing is confirmed, the ones that are still possible), say that this is \
tentative, and name the one or two measurements that would confirm it. Never reply only \
with "unknown" or "more information needed".
6. Also consider social and economic factors in `venue_summary` and `reply`, where the venue \
description or location information gives them: public transport and walking access, parking, \
accessibility for people with disabilities, the surrounding area and likely users, and opening \
hours or operating cost. Use only what the data states. If one of these is not stated, say it \
is "More information needed" instead of guessing, and do not let it reject a sport on its own.
"""


def load_requirements() -> str:
    files = sorted(DATA_DIR.glob("*.json"))
    return "\n\n".join(f"# {f.name}\n{f.read_text(encoding='utf-8')}" for f in files)


def analyze_venue(request: VenueAnalysisRequest) -> VenueAnalysisResult:
    """Return the sports this venue could host, as a structured result for downstream reasoning."""
    prompt = PROMPT_TEMPLATE.format(venue=request.venue)
    # Structured output: the API guarantees the response matches VenueAnalysisResult
    # (no invalid enum values, no text around the JSON). Streamed so 7 sports never time out.
    with anthropic.Anthropic().messages.stream(
        model=MODEL,
        max_tokens=16000,
        output_config={"effort": "low"},
        system=load_requirements(),
        messages=[{"role": "user", "content": prompt}],
        output_format=VenueAnalysisResult,
    ) as stream:
        response = stream.get_final_message()
    if response.stop_reason == "refusal":
        raise RuntimeError("venue analysis: model refused")
    if response.parsed_output is None:
        raise RuntimeError(f"venue analysis: no valid output (stop_reason={response.stop_reason})")
    return response.parsed_output

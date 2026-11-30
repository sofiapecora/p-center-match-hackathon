"""Run the venue analysis tool once against a sample venue.

Run from the project root:  uv run python -m tests.utils.test_data_prompt
"""

from __future__ import annotations

import sys

import anthropic

from backend.schemas import VenueAnalysisRequest
from backend.venue_analysis import analyze_venue
from tests.test_tanos import check_connection

VENUE = "Indoor hall, 3.5 m ceiling, about 600 m² concrete floor, no exact dimensions."


def main() -> int:
    if not check_connection():
        return 1
    try:
        result = analyze_venue(VenueAnalysisRequest(venue=VENUE))
    except anthropic.APIStatusError as e:
        print(f"error ({e.status_code}): {e.message}")
        return 1
    print(f"model> {result.model_dump_json(indent=2)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

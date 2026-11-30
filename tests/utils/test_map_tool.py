"""Run the map tool against sample inputs, one per accepted format.

Run from the project root:  uv run python -m tests.utils.test_map_tool

Accepted `location` formats:
  - "lat,lng"                       e.g. "59.3293,18.0686" (also "lat lng" or "lat; lng")
  - Google Maps link                https://www.google.com/maps/place/.../@59.33,18.06,17z/...
  - Google Maps short link          https://maps.app.goo.gl/XXXXXXXX (needs network)
  - OpenStreetMap link              https://www.openstreetmap.org/?mlat=59.33&mlon=18.06
                                    https://www.openstreetmap.org/#map=17/59.33/18.06
Optional `radius_m`: 50 to 5000 metres (default 500).
Edit LOCATIONS to try your own inputs.
"""

from __future__ import annotations

import sys

from backend.map_tool import assess_location
from backend.schemas import MapLocationRequest

LOCATIONS = [
    # {"location": "59.3293,18.0686"},
    # {"location": "59.3293 18.0686", "radius_m": 300},
    {"location": "https://www.google.com/maps/@59.3293,18.0686,17z"},
    # {"location": "https://www.openstreetmap.org/?mlat=59.3293&mlon=18.0686"},
    # {"location": "https://www.openstreetmap.org/#map=17/59.3293/18.0686"},
]


def main() -> int:
    status = 0
    for raw in LOCATIONS:
        print(f"\n=== input: {raw}")
        try:
            request = MapLocationRequest(**raw)
        except ValueError as e:
            print(f"invalid request: {e}")
            status = 1
            continue
        try:
            result = assess_location(request)
        except ValueError as e:
            print(f"could not resolve location: {e}")
            status = 1
            continue
        print(f"model> {result.model_dump_json(indent=2)}")
    return status


if __name__ == "__main__":
    sys.exit(main())

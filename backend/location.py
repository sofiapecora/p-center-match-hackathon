"""Site location input: a Google Maps link or plain coordinates -> lat/lon.

Placeholder: parsing only, no network calls. Nothing downstream uses the location yet
(planned: nearby sites, public transport, municipality lookup).
"""

from __future__ import annotations

import re
from urllib.parse import parse_qs, unquote, urlparse

from backend.schemas import Location

_NUM = r"(-?\d{1,3}(?:\.\d+)?)"
_PAIR = re.compile(rf"^\s*{_NUM}\s*[,;\s]\s*{_NUM}\s*$")
_AT = re.compile(rf"@{_NUM},{_NUM}")                   # .../@59.8586,17.6389,15z
_DATA = re.compile(rf"!3d{_NUM}!4d{_NUM}")              # ...!3d59.8586!4d17.6389 (place pin)
_SHORT_HOSTS = {"maps.app.goo.gl", "goo.gl"}


def _valid(lat: float, lon: float) -> bool:
    return -90 <= lat <= 90 and -180 <= lon <= 180


def _pair(text: str) -> tuple[float, float] | None:
    m = _PAIR.match(text)    # "59.8586, 17.6389" / "59.8586 17.6389" / "59.8586;17.6389"
    if m and _valid(float(m.group(1)), float(m.group(2))):
        return float(m.group(1)), float(m.group(2))
    return None


def parse_location(raw: str | None) -> Location | None:
    if raw is None or not raw.strip():
        return None
    raw = raw.strip()

    if pair := _pair(raw):
        return Location(raw=raw, kind="coordinates", lat=pair[0], lon=pair[1])

    if not raw.lower().startswith(("http://", "https://")):
        return Location(raw=raw, kind="unparsed", note="give coordinates (lat, lon) or a Google Maps link")

    url = urlparse(raw)
    host = url.netloc.lower()
    if host in _SHORT_HOSTS:
        return Location(raw=raw, kind="google_maps_link",
                        note="short link: coordinates not resolved yet (needs a network lookup); "
                             "use 'Share > Copy link' from the full map or paste coordinates")
    if "google." not in host and "maps" not in host:
        return Location(raw=raw, kind="unparsed", note="not a Google Maps link")

    text = unquote(raw)
    # a place pin (!3d/!4d) is more precise than the map centre (@lat,lon)
    for rx in (_DATA, _AT):
        if (m := rx.search(text)) and _valid(float(m.group(1)), float(m.group(2))):
            return Location(raw=raw, kind="google_maps_link", lat=float(m.group(1)), lon=float(m.group(2)))
    query = parse_qs(url.query)
    for key in ("q", "query", "ll", "destination", "center"):
        for value in query.get(key, []):
            if pair := _pair(value):
                return Location(raw=raw, kind="google_maps_link", lat=pair[0], lon=pair[1])
    return Location(raw=raw, kind="google_maps_link", note="no coordinates found in the link")

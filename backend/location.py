"""Site location input: a Google Maps link or plain coordinates -> lat/lon.

Parsing only, no network calls. The map lookup for the location happens in chat_service.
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
_OSM = [re.compile(rf"mlat={_NUM}&mlon={_NUM}"), re.compile(rf"#map=\d+/{_NUM}/{_NUM}")]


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
        return Location(raw=raw, kind="unparsed",
                        note="give coordinates (lat, lon) or a Google Maps / OpenStreetMap link")

    url = urlparse(raw)
    host = url.netloc.lower()
    if host in _SHORT_HOSTS:
        return Location(raw=raw, kind="google_maps_link",
                        note="short link: coordinates not resolved yet (needs a network lookup); "
                             "use 'Share > Copy link' from the full map or paste coordinates")
    if "openstreetmap." in host:
        for rx in _OSM:
            if (m := rx.search(raw)) and _valid(float(m.group(1)), float(m.group(2))):
                return Location(raw=raw, kind="osm_link", lat=float(m.group(1)), lon=float(m.group(2)))
        return Location(raw=raw, kind="osm_link", note="no coordinates found in the link")
    if "google." not in host and "maps" not in host:
        return Location(raw=raw, kind="unparsed", note="not a Google Maps or OpenStreetMap link")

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


# --------------------------------------------------------------------------- #
# Map features (backend.map_tool) -> facts the sport requirements use
# --------------------------------------------------------------------------- #
# Land cover that matters for safety/noise (shooting, disc golf, archery) or for water sports.
_NEIGHBOUR_COVER = ("residential", "railway", "industrial", "commercial", "education", "cemetery")
_WATER_COVER = ("water", "river", "stream", "canal", "beach", "coastline", "bay")
_SENSITIVE_SERVICES = ("school", "kindergarten", "hospital")


def map_site_facts(features: dict | None) -> dict[str, list[str]]:
    """Compact, requirement-relevant facts from the map lookup, grouped like SiteCard.details.

    Only surroundings: the map says nothing about the building itself (size, ceiling, floor).
    """
    if not features:
        return {}
    radius = features.get("radius_m", 500)
    osm = features.get("osm") or {}
    facts: dict[str, list[str]] = {}

    transport = osm.get("transport") or {}
    stops = [
        (s["distance_m"], f"{kind} stop {s['name']}: {s['distance_m']} m")
        for kind, info in (transport.get("stops") or {}).items()
        for s in info.get("closest", [])
    ]
    items = [text for _, text in sorted(stops)[:3]]
    lines = transport.get("lines") or {}
    if lines:
        items.append("lines: " + ", ".join(f"{kind} {len(refs)}" for kind, refs in lines.items()))
    if items:
        facts["public_transport"] = items

    services = osm.get("services") or {}
    parking_count = (services.get("Services") or {}).get("counts", {}).get("parking")
    if parking_count:
        closest = [c["distance_m"] for c in (services.get("Services") or {}).get("closest", [])
                   if c.get("type") == "parking"]
        text = f"{parking_count} parking areas within {radius} m"
        facts["parking"] = [text + (f" (closest {min(closest)} m)" if closest else "")]

    land = osm.get("land_cover") or {}
    nearby = land.get("nearby") or {}
    nearby = {k: d for k, d in nearby.items() if d <= radius}    # large areas can reach past the radius
    neighbours = [f"{k}: {d} m" for k, d in nearby.items() if k in _NEIGHBOUR_COVER]
    for category in services.values():
        for c in category.get("closest", []):
            if c.get("type") in _SENSITIVE_SERVICES:
                neighbours.append(f"{c['type']}{' ' + c['name'] if c.get('name') else ''}: {c['distance_m']} m")
    if land.get("point_is_in"):
        neighbours.insert(0, "site lies in: " + ", ".join(land["point_is_in"]))
    if neighbours:
        facts["neighbours"] = neighbours

    water = [f"{k}: {d} m" for k, d in nearby.items() if k in _WATER_COVER]
    if water:
        facts["water_nearby"] = water

    relief = features.get("relief") or {}
    if relief.get("description"):
        facts["terrain"] = [
            f"{relief['description']}, slope {relief.get('slope_degrees')}°, altitude {relief.get('altitude_m')} m"
        ]
    return facts


def fill_from_map(location: Location | None, features: dict | None) -> Location | None:
    """The map tool resolves short links over the network; reuse its coordinates."""
    coords = (features or {}).get("coordinates") or {}
    if location is None or location.lat is not None or coords.get("lat") is None:
        return location
    return location.model_copy(update={
        "lat": coords["lat"], "lon": coords["lng"], "note": "coordinates resolved by the map lookup",
    })

"""Describe a location's environment using free APIs only.

Sources (no cost, no API key):
  - Nominatim (OpenStreetMap): address of the point
  - Overpass (OpenStreetMap): public transport, nearby services, land cover
  - Open-Meteo Elevation (fallback: OpenTopoData): altitude and slope
"""

import json
import math
import os
import re
import time
from collections import defaultdict
from urllib.parse import parse_qs, unquote, urlparse

import httpx

from backend.schemas import MapLocationRequest, VenueAnalysisRequest, VenueAnalysisResult
from backend.venue_analysis import analyze_venue

DEFAULT_OVERPASS_URLS = (
    "https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter"
)

# Google Maps and OpenStreetMap link formats, plus plain "lat,lng".
NUM = r"(-?\d{1,3}(?:\.\d+)?)"
COORD_PATTERNS = [
    re.compile(r"!3d" + NUM + r"!4d" + NUM),
    re.compile(r"@" + NUM + r"," + NUM),
    re.compile(r"[?&](?:q|ll|query|center|destination|daddr|sll)=" + NUM + r",\s*" + NUM),
    re.compile(r"mlat=" + NUM + r"&mlon=" + NUM),
    re.compile(r"#map=\d+/" + NUM + r"/" + NUM),
    re.compile(r"/place/" + NUM + r",\s*" + NUM),
    re.compile(r"^\s*" + NUM + r"\s*[,; ]\s*" + NUM + r"\s*$"),
]

TRANSPORT_LINE_TYPES = {
    "bus": "Bus", "trolleybus": "Trolleybus", "tram": "Tram", "light_rail": "Light rail",
    "subway": "Metro", "train": "Train", "monorail": "Monorail", "ferry": "Ferry",
}

SERVICE_CATEGORIES = {
    "Food": {"shop": {"supermarket": "supermarket", "convenience": "convenience store",
                      "bakery": "bakery", "greengrocer": "greengrocer", "butcher": "butcher"},
             "amenity": {"marketplace": "market"}},
    "Health": {"amenity": {"hospital": "hospital", "clinic": "clinic", "doctors": "doctor",
                           "pharmacy": "pharmacy", "dentist": "dentist"}},
    "Education": {"amenity": {"kindergarten": "kindergarten", "school": "school", "college": "college",
                              "university": "university", "library": "library"}},
    "Food and drink": {"amenity": {"restaurant": "restaurant", "cafe": "cafe", "fast_food": "fast food",
                                   "bar": "bar", "pub": "pub"}},
    "Sport and leisure": {"leisure": {"park": "park", "playground": "playground",
                                      "sports_centre": "sports centre", "fitness_centre": "gym",
                                      "pitch": "sports pitch", "swimming_pool": "swimming pool",
                                      "garden": "garden", "nature_reserve": "nature reserve"},
                          "amenity": {"cinema": "cinema", "theatre": "theatre"}},
    "Services": {"amenity": {"bank": "bank", "atm": "ATM", "post_office": "post office",
                             "police": "police", "fire_station": "fire station", "fuel": "fuel station",
                             "townhall": "town hall", "place_of_worship": "place of worship",
                             "recycling": "recycling", "charging_station": "EV charging",
                             "parking": "parking"}},
}

LAND_COVER = {
    "landuse": {"residential": "residential", "commercial": "commercial", "retail": "commercial",
                "industrial": "industrial", "farmland": "farmland", "farmyard": "farmyard",
                "meadow": "meadow", "grass": "grass", "forest": "forest", "orchard": "orchard",
                "vineyard": "vineyard", "construction": "construction", "cemetery": "cemetery",
                "railway": "railway", "allotments": "allotments", "recreation_ground": "recreation ground",
                "military": "military", "quarry": "quarry", "brownfield": "brownfield",
                "greenfield": "greenfield", "religious": "religious", "education": "education"},
    "natural": {"wood": "wood", "water": "water", "wetland": "wetland", "scrub": "scrub",
                "grassland": "grassland", "heath": "heath", "bare_rock": "bare rock", "beach": "beach",
                "sand": "sand", "coastline": "coastline", "cliff": "cliff", "ridge": "ridge",
                "scree": "scree", "bay": "bay", "peak": "peak", "valley": "valley"},
    "leisure": {"park": "park", "nature_reserve": "nature reserve", "garden": "garden",
                "golf_course": "golf course"},
    "waterway": {"river": "river", "stream": "stream", "canal": "canal", "ditch": "ditch", "drain": "drain"},
}


def _http_client() -> httpx.Client:
    contact = os.getenv("CONTACT_EMAIL", "").strip()
    user_agent = os.getenv("USER_AGENT", "").strip() or (
        f"entorno-script/1.0 ({contact})" if contact else "entorno-script/1.0"
    )
    return httpx.Client(
        headers={"User-Agent": user_agent, "Accept-Language": "en,es"},
        timeout=float(os.getenv("TIMEOUT_SEGUNDOS", "60")),
        follow_redirects=True,
    )


def _match_coordinates(text: str) -> tuple[float, float] | None:
    text = unquote(unquote(text))
    for pattern in COORD_PATTERNS:
        match = pattern.search(text)
        if match:
            lat, lng = float(match.group(1)), float(match.group(2))
            if -90 <= lat <= 90 and -180 <= lng <= 180:
                return lat, lng
    return None


def resolve_coordinates(location: str, client: httpx.Client) -> tuple[float, float]:
    """Accept 'lat,lng' or a map link (including short Google Maps links)."""
    coords = _match_coordinates(location)
    if coords:
        return coords
    if not location.startswith("http"):
        raise ValueError(f"No coordinates or map link recognised in: {location!r}")

    response = client.get(location)
    candidates = [h.headers.get("Location", "") for h in response.history] + [str(response.url)]
    for url in candidates:
        coords = _match_coordinates(url)
        if coords:
            return coords
        # Google consent pages carry the real URL in ?continue=
        continue_url = parse_qs(urlparse(url).query).get("continue")
        if continue_url and (coords := _match_coordinates(continue_url[0])):
            return coords
    if coords := _match_coordinates(response.text[:200000]):
        return coords
    raise ValueError("Could not extract coordinates from the link. Try 'lat,lng' instead.")


def distance_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6371000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


def _position(element: dict) -> tuple[float, float] | None:
    if "lat" in element:
        return element["lat"], element["lon"]
    if "center" in element:
        return element["center"]["lat"], element["center"]["lon"]
    return None


def reverse_geocode(lat: float, lng: float, client: httpx.Client) -> dict:
    base_url = os.getenv("NOMINATIM_URL", "https://nominatim.openstreetmap.org")
    params = {"format": "jsonv2", "lat": lat, "lon": lng, "zoom": 18, "addressdetails": 1}
    contact = os.getenv("CONTACT_EMAIL", "").strip()
    if contact:
        params["email"] = contact
    response = client.get(f"{base_url}/reverse", params=params)
    response.raise_for_status()
    time.sleep(1)  # Nominatim usage policy: max 1 request per second
    data = response.json()
    address = data.get("address", {})
    return {
        "text": data.get("display_name"),
        "neighbourhood": address.get("neighbourhood") or address.get("quarter") or address.get("suburb"),
        "city": address.get("city") or address.get("town") or address.get("village") or address.get("municipality"),
        "region": address.get("state") or address.get("county"),
        "country": address.get("country"),
        "place_type": data.get("type"),
    }


def _elevations(points: list[tuple[float, float]], client: httpx.Client) -> list[float]:
    try:
        response = client.get(
            "https://api.open-meteo.com/v1/elevation",
            params={"latitude": ",".join(f"{p[0]:.6f}" for p in points),
                    "longitude": ",".join(f"{p[1]:.6f}" for p in points)},
        )
        response.raise_for_status()
        return response.json()["elevation"]
    except (httpx.HTTPError, KeyError, ValueError):
        locations = "|".join(f"{p[0]:.6f},{p[1]:.6f}" for p in points)
        response = client.get("https://api.opentopodata.org/v1/srtm30m", params={"locations": locations})
        response.raise_for_status()
        return [item["elevation"] for item in response.json()["results"]]


def terrain_relief(lat: float, lng: float, client: httpx.Client, step_m: int = 100) -> dict:
    dlat = step_m / 111320
    dlng = step_m / (111320 * math.cos(math.radians(lat)))
    points = [(lat, lng), (lat + dlat, lng), (lat - dlat, lng), (lat, lng + dlng), (lat, lng - dlng)]
    centre, north, south, east, west = _elevations(points, client)
    dzdx = (east - west) / (2 * step_m)
    dzdy = (north - south) / (2 * step_m)
    slope = math.degrees(math.atan(math.hypot(dzdx, dzdy)))
    if slope < 2:
        description = "flat"
    elif slope < 5:
        description = "gentle slope"
    elif slope < 15:
        description = "moderate slope"
    else:
        description = "steep slope"
    downhill = None
    if slope >= 2:
        angle = (math.degrees(math.atan2(-dzdx, -dzdy)) + 360) % 360
        downhill = ["north", "northeast", "east", "southeast", "south",
                    "southwest", "west", "northwest"][int((angle + 22.5) // 45) % 8]
    return {
        "altitude_m": round(centre),
        "slope_degrees": round(slope, 1),
        "description": description,
        "slopes_down_towards": downhill,
        "elevation_range_100m": round(max(north, south, east, west) - min(north, south, east, west)),
    }


def build_overpass_query(lat: float, lng: float, radius_m: int) -> str:
    timeout = int(os.getenv("TIMEOUT_SEGUNDOS", "60"))
    around = f"(around:{radius_m},{lat},{lng})"
    return f"""
[out:json][timeout:{timeout}];
is_in({lat},{lng})->.inside;
area.inside[~"^(landuse|natural|leisure|place)$"~"."];
out tags;
(
  node{around}[highway=bus_stop];
  nwr{around}[railway~"^(station|halt|tram_stop|subway_entrance)$"];
  nwr{around}[public_transport~"^(station|platform)$"];
  nwr{around}[amenity];
  nwr{around}[shop];
  nwr{around}[leisure];
  nwr{around}[tourism];
  way{around}[landuse];  relation{around}[landuse];
  way{around}[natural];  relation{around}[natural];
  way{around}[waterway];
);
out center tags;
relation{around}[type=route][route~"^(bus|trolleybus|tram|subway|train|light_rail|monorail|ferry)$"];
out tags;
"""


def run_overpass(query: str, client: httpx.Client, attempts: int = 2) -> list[dict]:
    """Public Overpass servers are often busy, so each one gets a retry before moving on."""
    urls = [u.strip() for u in os.getenv("OVERPASS_URLS", DEFAULT_OVERPASS_URLS).split(",") if u.strip()]
    errors = []
    for url in urls:
        for attempt in range(attempts):
            try:
                response = client.post(url, data={"data": query})
                if response.status_code == 200:
                    return response.json().get("elements", [])
                errors.append(f"{url} -> HTTP {response.status_code}")
            except httpx.HTTPError as exc:
                errors.append(f"{url} -> {exc!r}")
            time.sleep(2 * (attempt + 1))
    raise RuntimeError("Overpass did not respond: " + "; ".join(errors))


def _stop_type(tags: dict) -> str | None:
    if tags.get("railway") == "subway_entrance" or tags.get("station") == "subway" or tags.get("subway") == "yes":
        return "Metro"
    if (tags.get("railway") == "tram_stop" or tags.get("tram") == "yes"
            or tags.get("station") == "light_rail" or tags.get("light_rail") == "yes"):
        return "Tram / light rail"
    if tags.get("railway") in ("station", "halt") or tags.get("train") == "yes":
        return "Train"
    if tags.get("amenity") == "ferry_terminal" or tags.get("ferry") == "yes":
        return "Ferry"
    if (tags.get("highway") == "bus_stop" or tags.get("amenity") == "bus_station"
            or tags.get("bus") == "yes" or tags.get("trolleybus") == "yes"):
        return "Bus"
    return None


def _service(tags: dict) -> tuple[str, str] | None:
    for category, keys in SERVICE_CATEGORIES.items():
        for key, values in keys.items():
            if tags.get(key) in values:
                return category, values[tags[key]]
    return None


def summarise_osm(elements: list[dict], lat: float, lng: float, max_per_type: int) -> dict:
    stops: dict[str, dict[str, float]] = defaultdict(dict)
    lines: dict[str, set[str]] = defaultdict(set)
    services: dict[str, list[tuple[float, str, str | None]]] = defaultdict(list)
    land_nearby: dict[str, float] = defaultdict(lambda: math.inf)
    containing: list[str] = []
    other_shops = 0

    for element in elements:
        tags = element.get("tags", {})
        if element["type"] == "area":
            for key in ("landuse", "natural", "leisure"):
                if tags.get(key) in LAND_COVER.get(key, {}):
                    label = LAND_COVER[key][tags[key]]
                    containing.append(label + (f" ({tags['name']})" if tags.get("name") else ""))
            continue
        if tags.get("type") == "route":
            line_type = TRANSPORT_LINE_TYPES.get(tags.get("route"))
            ref = tags.get("ref") or tags.get("name")
            if line_type and ref:
                lines[line_type].add(ref)
            continue

        position = _position(element)
        if not position:
            continue
        distance = distance_m(lat, lng, *position)

        stop_type = _stop_type(tags)
        if stop_type:
            name = tags.get("name") or ("Metro entrance" if stop_type == "Metro" else "(unnamed)")
            stops[stop_type][name] = min(distance, stops[stop_type].get(name, math.inf))
            continue

        service = _service(tags)
        if service:
            category, label = service
            services[category].append((distance, label, tags.get("name")))
        elif "shop" in tags:
            other_shops += 1

        for key, values in LAND_COVER.items():
            if tags.get(key) in values and not (key == "leisure" and service):
                if element["type"] != "node":
                    label = values[tags[key]]
                    land_nearby[label] = min(distance, land_nearby[label])

    transport_stops = {}
    for stop_type, names in stops.items():
        ordered = sorted(names.items(), key=lambda item: item[1])
        transport_stops[stop_type] = {
            "total": len(ordered),
            "closest": [{"name": n, "distance_m": round(d)} for n, d in ordered[:max_per_type]],
        }

    service_summary = {}
    for category, items in services.items():
        items.sort()
        counts: dict[str, int] = defaultdict(int)
        for _, label, _ in items:
            counts[label] += 1
        service_summary[category] = {
            "counts": dict(sorted(counts.items(), key=lambda item: -item[1])),
            "closest": [{"type": label, "name": name, "distance_m": round(d)}
                        for d, label, name in items[:max_per_type]],
        }

    return {
        "transport": {
            "stops": transport_stops,
            "lines": {k: sorted(v) for k, v in lines.items()},
        },
        "services": service_summary,
        "other_shops": other_shops,
        "land_cover": {
            "point_is_in": sorted(set(containing)),
            "nearby": {k: round(v) for k, v in sorted(land_nearby.items(), key=lambda item: item[1])},
        },
    }


def analyze_location(request: MapLocationRequest) -> dict:
    """Describe the environment of a location. Failing sources are reported in `warnings`."""
    with _http_client() as client:
        lat, lng = resolve_coordinates(request.location, client)
        result: dict = {
            "coordinates": {"lat": lat, "lng": lng},
            "radius_m": request.radius_m,
            "warnings": [],
        }
        max_per_type = int(os.getenv("MAX_RESULTADOS_POR_TIPO", "3"))
        sources = (
            ("address", lambda: reverse_geocode(lat, lng, client)),
            ("relief", lambda: terrain_relief(lat, lng, client)),
            ("osm", lambda: summarise_osm(
                run_overpass(build_overpass_query(lat, lng, request.radius_m), client),
                lat, lng, max_per_type)),
        )
        for key, fetch in sources:
            try:
                result[key] = fetch()
            except Exception as exc:  # one failing source must not break the others
                result[key] = None
                result["warnings"].append(f"{key}: {exc}")
    return result


def location_text(features: dict) -> str:
    """Render map features as text for the venue analysis prompt."""
    return (
        "Location features derived from map data (address, terrain, transport, services, "
        "land cover). These are not direct measurements of dimensions or ceiling height.\n"
        + json.dumps(features, ensure_ascii=False, indent=2)
    )


def assess_location(request: MapLocationRequest) -> VenueAnalysisResult:
    """Map features of a location, passed to the LLM as the venue description."""
    return analyze_venue(VenueAnalysisRequest(venue=location_text(analyze_location(request))))

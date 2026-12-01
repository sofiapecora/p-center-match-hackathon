"""Offline API + site card tests (no API key needed)."""

import base64
import io

from fastapi.testclient import TestClient
from reportlab.pdfgen import canvas

from backend import routes
from backend.ingest.models import Evidence, Fact, Zone
from backend.ingest.site_card import build_site_cards
from backend.main import app
from backend.schemas import ChatResponse

client = TestClient(app)


def _pdf_b64() -> str:
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(50, 800, "Hall B: 42x21 meter (882 kvm), sviktande sportgolv. Fri takhöjd 9,9 meter.")
    c.save()
    return base64.b64encode(buf.getvalue()).decode()


def test_chat_offline_accepts_pdf():
    r = client.post("/api/chat", json={"pdfs": [_pdf_b64()], "pdf_names": ["hall.pdf"],
                                       "text": ["Hall B?"], "use_llm": False})
    assert r.status_code == 200
    body = r.json()
    assert body["documents"] == ["hall.pdf"]
    assert body["user_text"] == "Hall B?"
    assert body["sites"] == []                      # no LLM -> no structuring
    assert any("use_llm=False" in w for w in body["warnings"])


def test_chat_rejects_non_pdf():
    r = client.post("/api/chat", json={"pdfs": [base64.b64encode(b"hello world!").decode()]})
    assert r.status_code == 422


def _fact(label, value, number=None, unit=None, provenance="stated"):
    return Fact(label=label, value=value, number=number, unit=unit, value_in_source=True,
                provenance=provenance, evidence=[Evidence(source_id="S1", file="f.pdf", page=1, quote="q")])


def test_site_card_mapping():
    hall = Zone(name="Hall B", kind="hall", fields={
        "indoor_outdoor": [_fact("setting", "indoor")],
        "clear_length": [_fact("length", "42", 42, "m")],
        "clear_width": [_fact("width", "21", 21, "m")],
        "clear_ceiling_height": [_fact("ceiling", "9,9", 9.9, "m")],
        "surface": [_fact("floor", "sviktande sportgolv")],
        "columns_obstacles": [_fact("columns", "no columns drawn", provenance="derived_from_drawing")],
    })
    site = Zone(name="Fyrishov", kind="whole_site", fields={
        "parking": [_fact("parking", "600", 600, "spaces")],
        "accessibility": [_fact("lift", "Personhissar")],
    })
    gross = Zone(name="Hall A-D", kind="combined", fields={"gross_area": [_fact("area", "4 000", 4000, "m2")]})

    cards, facility, unassigned = build_site_cards([hall, site, gross])
    b = cards[0]
    assert b.setting.value == "indoor"
    assert b.dimensions_m.value == [42, 21]
    assert b.ceiling_height_m.value == 9.9
    assert b.usable_area_m2.value == 882 and b.usable_area_m2.provenance == "assumed"
    assert b.clear_rectangle_m.value == [42, 21]
    assert b.clear_rectangle_m.provenance == "derived_from_drawing"
    assert b.parking.note == "facility-wide"              # inherited simple field
    assert "accessibility" not in b.details               # facility details stay in `facility`
    assert facility.details["accessibility"]
    assert b.missing == ["available_hours"]
    # gross area never becomes a usable/activity area
    g = cards[1]
    assert g.reported_area_m2.value == 4000 and g.usable_area_m2.value is None


def test_chat_upload_rejects_other_files():
    r = client.post("/api/chat/upload", files=[("pdfs", ("notes.txt", b"hello", "text/plain"))])
    assert r.status_code == 422
    r = client.post("/api/chat/upload", files=[("images", ("doc.pdf", b"%PDF-1.4 x", "application/pdf"))])
    assert r.status_code == 422                                     # a PDF in the images box


def test_parse_location():
    from backend.location import parse_location

    c = parse_location("59.8586, 17.6389")
    assert (c.kind, c.lat, c.lon) == ("coordinates", 59.8586, 17.6389)
    assert parse_location("59.8586 17.6389").lat == 59.8586
    link = parse_location("https://www.google.com/maps/place/Fyrishov/@59.866,17.62,15z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d59.8669!4d17.6227")
    assert (link.kind, link.lat, link.lon) == ("google_maps_link", 59.8669, 17.6227)   # pin beats map centre
    assert parse_location("https://maps.google.com/?q=59.85,17.63").lon == 17.63
    short = parse_location("https://maps.app.goo.gl/abc123")
    assert short.lat is None and "short link" in short.note
    assert parse_location("Fyrishov, Uppsala").kind == "unparsed"
    assert parse_location("") is None
    assert parse_location("200, 17").kind == "unparsed"          # out of range


FAKE_MAP = {
    "coordinates": {"lat": 59.8669, "lng": 17.6227},
    "radius_m": 500,
    "warnings": [],
    "relief": {"altitude_m": 14, "slope_degrees": 1.4, "description": "flat"},
    "osm": {
        "transport": {"stops": {"Bus": {"total": 6, "closest": [{"name": "Fyrishov", "distance_m": 317},
                                                                  {"name": "Sverkerskolan", "distance_m": 267}]}},
                      "lines": {"Bus": ["1", "10"], "Train": ["50"]}},
        "services": {"Services": {"counts": {"parking": 55}, "closest": [{"type": "parking", "name": None, "distance_m": 30}]},
                     "Education": {"counts": {"school": 1}, "closest": [{"type": "school", "name": "Sverkerskolan", "distance_m": 200}]}},
        "land_cover": {"point_is_in": [], "nearby": {"railway": 94, "residential": 131, "water": 434}},
    },
}


def test_chat_returns_location(monkeypatch):
    monkeypatch.setattr("backend.chat_service.analyze_location", lambda req: FAKE_MAP)   # no network in tests
    r = client.post("/api/chat", json={"text": ["x"], "location": "59.8586, 17.6389", "use_llm": False})
    body = r.json()
    assert body["location"]["lat"] == 59.8586
    assert body["map_features"]["coordinates"]["lat"] == 59.8669


def test_short_link_gets_coordinates_from_map(monkeypatch):
    monkeypatch.setattr("backend.chat_service.analyze_location", lambda req: FAKE_MAP)
    r = client.post("/api/chat", json={"location": "https://maps.app.goo.gl/abc", "use_llm": False})
    loc = r.json()["location"]
    assert (loc["lat"], loc["lon"]) == (59.8669, 17.6227)
    assert "map lookup" in loc["note"]


def test_osm_link():
    from backend.location import parse_location

    assert parse_location("https://www.openstreetmap.org/?mlat=59.33&mlon=18.06").lat == 59.33
    assert parse_location("https://www.openstreetmap.org/#map=17/59.33/18.06").lon == 18.06


def test_map_facts_go_on_cards_without_overwriting():
    from backend.ingest.site_card import apply_map_facts
    from backend.location import map_site_facts

    facts = map_site_facts(FAKE_MAP)
    assert facts["public_transport"][0] == "Bus stop Sverkerskolan: 267 m"     # closest first
    assert "railway: 94 m" in facts["neighbours"] and any("school" in n for n in facts["neighbours"])
    assert facts["parking"][0].startswith("55 parking areas")

    indoor = Zone(name="Hall", kind="hall", fields={"indoor_outdoor": [_fact("s", "indoor")],
                                                    "parking": [_fact("p", "600", 600, "spaces")]})
    field = Zone(name="Field", kind="outdoor_area", fields={"indoor_outdoor": [_fact("s", "outdoor")]})
    cards, facility, _ = build_site_cards([indoor, field])
    apply_map_facts(cards, facility, facts)
    hall, outdoor = cards
    assert hall.parking.provenance == "stated"                 # document value kept
    assert outdoor.parking.provenance == "map_data"            # unknown -> filled from the map
    assert "terrain" not in hall.details                       # indoor: terrain irrelevant
    assert outdoor.details["terrain"][0].startswith("flat")
    assert outdoor.details["public_transport"][0].endswith("[map_data]")


def test_upload_location_only_with_empty_docs_fields(monkeypatch):
    """/docs sends 'string' for an empty file field; a location alone must work."""
    monkeypatch.setattr("backend.chat_service.analyze_location", lambda req: {**FAKE_MAP, "address": {"text": "Ringgatan, Uppsala"}})
    r = client.post("/api/chat/upload", data={"pdfs": "string", "images": "string", "text": "",
                                              "location": "https://www.google.com/maps/@59.3293,18.0686,17z",
                                              "analyze": "false"})          # no LLM call in this test
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["location"]["lat"] == 59.3293
    site = body["sites"][0]
    assert site["name"] == "Ringgatan"
    assert site["missing"][:3] == ["setting", "ceiling_height_m", "dimensions_m"]
    assert site["parking"]["provenance"] == "map_data"


def test_text_only_and_nothing(monkeypatch):
    r = client.post("/api/chat", json={})
    assert r.status_code == 422                         # nothing given

    seen = {}

    def fake_handle(request):                           # no LLM: only check what the route passes on
        seen["request"] = request
        from backend.schemas import ChatResponse
        return ChatResponse(documents=[], user_text=request.text[0], sites=[])

    monkeypatch.setattr("backend.routes.handle_chat", fake_handle)
    r = client.post("/api/chat/upload", data={"text": "Hall 40 x 30 m", "pdfs": "", "images": "", "location": ""})
    assert r.status_code == 200
    assert seen["request"].text == ["Hall 40 x 30 m"] and seen["request"].location is None


def _reading():
    from backend.ingest.models import PlanReading, PlanSpace

    return PlanReading(image_type="floor_plan", is_plan=True, reason="plan", title="FYRISHOV", spaces=[
        PlanSpace(name="HALL B", kind="sports_hall", sport_candidate=True, sport_reason="labelled hall, no columns",
                  setting="indoor", length_m=42, width_m=21, ceiling_height_m=9.9,
                  printed_labels=["LÄNGDMÅTT 42 M", "UNDERTAK 9,9 M"], obstacles="no columns drawn"),
        PlanSpace(name="FOAJÉ C", kind="other", sport_candidate=False, sport_reason="foyer with stairs",
                  setting="indoor"),
    ])


def test_plan_space_source_line():
    from backend.ingest.plan_reader import space_source_text

    line = space_source_text(_reading().spaces[0], "FYRISHOV")
    assert 'space "HALL B"' in line and "42 x 21 m" in line and "ceiling height 9.9 m" in line
    assert '"LÄNGDMÅTT 42 M"' in line and "no columns drawn" in line


def test_plan_hints_and_summary():
    from backend.chat_service import _plan_summary
    from backend.ingest.models import PlanResult
    from backend.ingest.site_card import apply_plan_hints

    plan = PlanResult(image_id="p", file="plan.png", page=None, reading=_reading())
    hall = Zone(name="Hall B", kind="hall", fields={"indoor_outdoor": [_fact("s", "indoor")]})
    cards, _, _ = build_site_cards([hall])
    apply_plan_hints(cards, [plan])
    assert cards[0].sport_candidate.value is True                       # "HALL B" matches "Hall B"
    assert cards[0].sport_candidate.provenance == "derived_from_drawing"

    summary = _plan_summary(plan)
    assert summary.page is None and summary.spaces[0].printed_sizes == "42 x 21 m, ceiling 9.9 m"
    assert summary.spaces[1].sport_candidate is False


def test_photo_is_never_a_plan(monkeypatch):
    from backend.ingest import llm, plan_reader
    from backend.ingest.models import ImageItem, PlanReading, PlanSpace

    fake = PlanReading(image_type="photo", is_plan=True, reason="?", spaces=[
        PlanSpace(name="x", kind="hall", sport_candidate=True, sport_reason="?", setting="indoor")])
    monkeypatch.setattr(llm, "parse", lambda **kw: fake)
    item = ImageItem(image_id="i", file="f.png", page=None, origin="image_file", width=1, height=1,
                     sha256="0", data_b64="")
    r = plan_reader.read_plan(item)
    assert r.is_plan is False and r.spaces == []


def test_measure_with_printed_calibration_and_scale_bar():
    from backend.ingest.models import Box, PlanReading, PlanSpace, ScaleBar
    from backend.ingest.plan_reader import measure

    # 1000 x 1000 px image; Hall B is printed 42 x 21 m and spans 420 x 210 px -> 0.1 m/px
    hall = PlanSpace(name="HALL B", kind="sports_hall", sport_candidate=True, sport_reason="", setting="indoor",
                     length_m=42, width_m=21, box=Box(x0=0.1, y0=0.1, x1=0.52, y1=0.31))
    store = PlanSpace(name="FÖRRÅD", kind="support", sport_candidate=False, sport_reason="", setting="indoor",
                      box=Box(x0=0.6, y0=0.6, x1=0.68, y1=0.65))           # 80 x 50 px -> 8 x 5 m
    bar = ScaleBar(length_m=10, x0=0.8, y0=0.9, x1=0.9, y1=0.9)           # 100 px = 10 m -> 0.1 m/px
    reading = PlanReading(image_type="floor_plan", is_plan=True, reason="", spaces=[hall, store], scale_bar=bar)

    method, check, measured, rejected = measure(reading, 1000, 1000)
    assert method.startswith("calibrated on printed sizes of HALL B") and rejected == []
    assert check == "scale bar and printed sizes differ by 0%"
    assert [(m.name, m.length_m, m.width_m, m.area_m2) for m in measured] == [("FÖRRÅD", 8, 5, 40)]  # hall not re-measured

    # only a scale bar: still measurable
    no_print = reading.model_copy(update={"spaces": [store]})
    method, _, measured, _ = measure(no_print, 1000, 1000)
    assert method == "scale bar" and measured[0].length_m == 8

    # no scale at all: nothing measured
    assert measure(no_print.model_copy(update={"scale_bar": None}), 1000, 1000) == (None, None, [], [])


def test_measured_values_never_beat_or_conflict_with_better_sources():
    from backend.ingest.site_card import _number

    stated = _fact("length", "42", 42, "m")
    m1 = _fact("length", "27.5", 27.5, "m", provenance="measured_from_drawing")
    m2 = _fact("length", "24.5", 24.5, "m", provenance="measured_from_drawing")
    assert _number([m1, stated]).value == 42 and _number([m1, stated]).provenance == "stated"
    two = _number([m1, m2])                    # only measurements: lowest, with a note, no conflict
    assert two.value == 24.5 and "several values" in two.note


def test_misread_printed_size_is_rejected():
    from backend.ingest.models import Box, PlanReading, PlanSpace
    from backend.ingest.plan_reader import measure

    # Hall A printed 44 x 22 over 440 x 220 px (0.1 m/px). Hall B is drawn 420 x 210 px (= 42 x 21 m)
    # but its width label was misread as 31 -> shape does not match -> rejected, then measured.
    a = PlanSpace(name="HALL A", kind="sports_hall", sport_candidate=True, sport_reason="", setting="indoor",
                  length_m=44, width_m=22, box=Box(x0=0.1, y0=0.5, x1=0.54, y1=0.72))
    b = PlanSpace(name="HALL B", kind="sports_hall", sport_candidate=True, sport_reason="", setting="indoor",
                  length_m=42, width_m=31, box=Box(x0=0.1, y0=0.1, x1=0.52, y1=0.31))
    reading = PlanReading(image_type="floor_plan", is_plan=True, reason="", spaces=[a, b])
    method, _, measured, rejected = measure(reading, 1000, 1000)
    assert rejected and rejected[0].startswith("HALL B")
    assert method == "calibrated on printed sizes of HALL A"
    assert [(m.name, m.length_m, m.width_m) for m in measured] == [("HALL B", 42, 21)]


def test_upload_runs_venue_analysis_by_default(monkeypatch):
    seen = {}

    def fake_handle_chat(request):
        seen["analyze"] = request.analyze
        return ChatResponse(documents=[], user_text=None, sites=[])

    monkeypatch.setattr(routes, "handle_chat", fake_handle_chat)
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16

    response = client.post("/api/chat/upload", files=[("images", ("plan.png", png, "image/png"))])

    assert response.status_code == 200
    assert seen["analyze"] is True

"""Chat request -> parsed site cards (+ optional venue analysis per site)."""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout

from fastapi import HTTPException

from backend.ingest.pipeline import InputFile, parse_inputs
from backend.ingest.site_card import (
    apply_map_facts, apply_plan_hints, build_site_cards, card_to_venue_text, empty_card,
)
from backend.location import fill_from_map, map_site_facts, parse_location
from backend.map_tool import analyze_location, location_text
from backend.web import fetch_urls
from backend.schemas import (
    ChatRequest, ChatResponse, MapLocationRequest, PlanSpaceSummary, PlanSummary, VenueAnalysisRequest,
)

MAP_TIMEOUT_S = 120   # public Overpass servers can be slow in dense city areas


def _files(request: ChatRequest) -> list[InputFile]:
    files = []
    for i, data in enumerate(request.pdfs):
        name = request.pdf_names[i] if i < len(request.pdf_names) else f"document{i + 1}.pdf"
        files.append(InputFile(name, base64.b64decode(data)))
    for i, data in enumerate(request.images):
        name = request.image_names[i] if i < len(request.image_names) else f"image{i + 1}"
        files.append(InputFile(name, base64.b64decode(data)))
    return files


def handle_chat(request: ChatRequest, use_cache: bool = True) -> ChatResponse:
    user_text = "\n".join(t.strip() for t in request.text if t.strip()) or None
    has_location = bool(request.location and request.location.strip())
    if not (request.pdfs or request.images or request.urls or user_text or has_location):
        raise HTTPException(status_code=422, detail="Give at least one of: pdfs, images, urls, text or location.")
    _, response = run(_files(request), user_text, request.location, analyze=request.analyze,
                      use_llm=request.use_llm, use_cache=use_cache, urls=request.urls)
    return response


def run(files: list, user_text: str | None, location_input: str | None, analyze: bool = False,
        use_llm: bool = True, use_cache: bool = True, urls: list[str] | None = None):
    """Shared by the API and the CLI. Returns (ParsedBundle, ChatResponse)."""
    location = parse_location(location_input)
    warnings: list[str] = []

    # The map lookup (network, ~30-60 s) and document parsing (LLM) are independent: run both at once.
    executor = ThreadPoolExecutor(max_workers=1)
    map_future = None
    if location_input and location_input.strip():
        map_future = executor.submit(analyze_location, MapLocationRequest(location=location_input.strip()))
    try:
        if urls:                     # web pages -> text documents + linked PDFs/plans (while the map runs)
            web = fetch_urls(urls)
            files = list(files) + web.files
            warnings.extend(f"web: {w}" for w in web.warnings)
        bundle = parse_inputs(files, user_text, use_llm=use_llm, use_cache=use_cache)
        map_features = _map_result(map_future, warnings)
    finally:
        executor.shutdown(wait=False, cancel_futures=True)

    location = fill_from_map(location, map_features)
    if location and location.note and location.lat is None:
        warnings.append(f"location: {location.note}")
    response = bundle_to_response(bundle, user_text, analyze=analyze, map_features=map_features,
                                  location=location)
    response.location = location
    response.warnings.extend(warnings)
    return bundle, response


def _map_result(future, warnings: list[str]) -> dict | None:
    """Wait for the map lookup (it had the whole parsing time already, plus MAP_TIMEOUT_S)."""
    if future is None:
        return None
    try:
        return future.result(timeout=MAP_TIMEOUT_S)
    except FutureTimeout:
        warnings.append(f"map: no result within {MAP_TIMEOUT_S} s")
        return None
    except Exception as e:  # the map lookup is optional; the documents are still parsed
        warnings.append(f"map: {e}")
        return None


def bundle_to_response(bundle, user_text: str | None, analyze: bool = False,
                       map_features: dict | None = None, location=None) -> ChatResponse:
    cards, facility, unassigned = build_site_cards(bundle.zones)
    if not cards and facility is None and (map_features or (location and location.lat is not None)):
        # only a location was given: one empty card so the map facts and the open questions
        # (`missing`) have a place; documents or answers can fill it in later
        address = ((map_features or {}).get("address") or {}).get("text")
        cards = [empty_card(address.split(",")[0] if address else "Site", note=address)]
    apply_map_facts(cards, facility, map_site_facts(map_features))
    apply_plan_hints(cards, bundle.plans)
    if map_features and map_features.get("warnings"):
        bundle.warnings.extend(f"map: {w}" for w in map_features["warnings"])
    response = ChatResponse(
        documents=[d.file for d in bundle.docs],
        user_text=user_text,
        map_features=map_features,
        sites=cards,
        facility=facility,
        plans=[_plan_summary(p) for p in bundle.plans],
        unassigned_facts=unassigned,
        warnings=list(bundle.warnings),
    )
    if analyze and cards:
        from backend.venue_analysis import analyze_venue

        def venue_text(card) -> str:
            text = card_to_venue_text(card, facility)
            return f"{text}\n\n{location_text(map_features)}" if map_features else text

        def run(card):
            try:
                return card.name, analyze_venue(VenueAnalysisRequest(venue=venue_text(card))), None
            except Exception as e:  # analysis is optional; never lose the parsed data because of it
                return card.name, None, f"venue analysis failed for {card.name}: {e}"

        with ThreadPoolExecutor(max_workers=4) as pool:
            for name, result, err in pool.map(run, cards):
                if err:
                    response.warnings.append(err)
                else:
                    response.analyses[name] = result
    return response


def _plan_summary(plan) -> PlanSummary:
    def sizes(sp) -> str | None:
        parts = []
        if sp.length_m is not None and sp.width_m is not None:
            parts.append(f"{sp.length_m:g} x {sp.width_m:g} m")
        if sp.area_m2 is not None:
            parts.append(f"{sp.area_m2:g} m2")
        if sp.ceiling_height_m is not None:
            parts.append(f"ceiling {sp.ceiling_height_m:g} m")
        return ", ".join(parts) or None

    r = plan.reading
    return PlanSummary(
        file=plan.file, page=plan.page, image_type=r.image_type, title=r.title,
        spaces=[PlanSpaceSummary(name=sp.name, kind=sp.kind, sport_candidate=sp.sport_candidate,
                                 reason=sp.sport_reason, printed_sizes=sizes(sp)) for sp in r.spaces],
    )

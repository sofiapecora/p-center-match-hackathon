"""Chat request -> parsed site cards (+ optional venue analysis per site)."""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor

from backend.ingest.pipeline import InputFile, parse_inputs
from backend.ingest.site_card import build_site_cards, card_to_venue_text
from backend.location import parse_location
from backend.schemas import ChatRequest, ChatResponse, PlanReport, VenueAnalysisRequest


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
    bundle = parse_inputs(_files(request), user_text, use_llm=request.use_llm, use_cache=use_cache)
    response = bundle_to_response(bundle, user_text, analyze=request.analyze)
    response.location = parse_location(request.location)
    if response.location and response.location.note:
        response.warnings.append(f"location: {response.location.note}")
    return response


def bundle_to_response(bundle, user_text: str | None, analyze: bool = False) -> ChatResponse:
    cards, facility, unassigned = build_site_cards(bundle.zones)
    response = ChatResponse(
        documents=[d.file for d in bundle.docs],
        user_text=user_text,
        sites=cards,
        facility=facility,
        plan_reports=[PlanReport(file=r.file, page=r.page, report=r.report) for r in bundle.image_reports],
        unassigned_facts=unassigned,
        warnings=list(bundle.warnings),
    )
    if analyze and cards:
        from backend.venue_analysis import analyze_venue

        def run(card):
            try:
                return card.name, analyze_venue(VenueAnalysisRequest(venue=card_to_venue_text(card, facility))), None
            except Exception as e:  # analysis is optional; never lose the parsed data because of it
                return card.name, None, f"venue analysis failed for {card.name}: {e}"

        with ThreadPoolExecutor(max_workers=4) as pool:
            for name, result, err in pool.map(run, cards):
                if err:
                    response.warnings.append(err)
                else:
                    response.analyses[name] = result
    return response

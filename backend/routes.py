import base64
import re

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from backend.chat_service import handle_chat
from backend.schemas import (
    ChatRequest, ChatResponse, VenueAnalysisRequest, VenueAnalysisResult, WebFetchRequest, WebFetchResponse,
    WebFile, WebPage,
)
from backend.web import fetch_urls
from backend.venue_analysis import analyze_venue

router = APIRouter(prefix="/api")


@router.post("/chat")
def receive_chat(payload: ChatRequest) -> ChatResponse:
    """Parse PDFs/images (base64 JSON), web pages, the user's text and/or a location into site cards.

    Every input is optional, but give at least one of pdfs, images, urls, text or location.
    """
    return handle_chat(payload)


def _read_uploads(files: list[UploadFile | str], kind: str) -> tuple[list[str], list[str]]:
    """Base64 data + names of the uploaded files of one box; checks the type by content."""
    data_b64, names = [], []
    for f in files:
        if isinstance(f, str):          # /docs sends "" or "string" when no file is chosen
            continue
        data = f.file.read()
        if not data:
            continue
        name = f.filename or "upload"
        is_pdf = data[:5] == b"%PDF-"
        is_image = data[:8] == b"\x89PNG\r\n\x1a\n" or data[:3] == b"\xff\xd8\xff"
        if (kind == "pdf" and not is_pdf) or (kind == "image" and not is_image):
            expected = "a PDF" if kind == "pdf" else "a PNG or JPG"
            raise HTTPException(status_code=422, detail=f"{name}: expected {expected} in the '{kind}s' field")
        data_b64.append(base64.b64encode(data).decode())
        names.append(name)
    return data_b64, names


def _form_text(value: str) -> str | None:
    value = value.strip()
    return value if value and value != "string" else None


@router.post("/chat/upload")
def receive_chat_upload(
    pdfs: list[UploadFile | str] = File(default=[], description="PDF documents (may contain plans)"),
    images: list[UploadFile | str] = File(default=[], description="Plans/drawings as PNG or JPG"),
    text: str = Form("", description="Your description of the site / what you want to use it for"),
    urls: str = Form("", description="Web pages about the site, one per line (or separated by spaces/commas)"),
    location: str = Form("", description="Google Maps / OpenStreetMap link or coordinates 'lat, lon'"),
    analyze: bool = Form(True, description="Run the venue analysis (sport matching) for every site found"),
) -> ChatResponse:
    """Same as /api/chat, but with file upload boxes (use this from the /docs page).

    Every input is optional, but give at least one of pdfs, images, urls, text or location.
    The venue analysis runs by default as the last step; each analysis has a plain-text `reply`.
    """
    pdf_data, pdf_names = _read_uploads(pdfs, "pdf")
    url_list = [u for u in re.split(r"[\s,]+", urls) if u and u != "string"]
    image_data, image_names = _read_uploads(images, "image")
    text_value = _form_text(text)
    request = ChatRequest(
        pdfs=pdf_data, pdf_names=pdf_names, images=image_data, image_names=image_names,
        text=[text_value] if text_value else [], location=_form_text(location), analyze=analyze,
        urls=url_list,
    )
    return handle_chat(request)


@router.post("/venue-analysis")
def venue_analysis(payload: VenueAnalysisRequest) -> VenueAnalysisResult:
    """Match one venue description against the sport requirements."""
    return analyze_venue(payload)


@router.post("/web/fetch")
def web_fetch(payload: WebFetchRequest) -> WebFetchResponse:
    """Fetch web pages: their text plus linked factsheet PDFs and plan images. No LLM, ~1-5 s.

    Used by the web app server (center-p-project) to add website links to its own reading step.
    """
    result = fetch_urls(payload.urls)
    pages = [WebPage(name=f.name, text=f.web_text) for f in result.files if f.web_text is not None]
    files = [WebFile(name=f.name, kind="pdf" if f.data[:5] == b"%PDF-" else "image",
                     data_b64=base64.b64encode(f.data).decode())
             for f in result.files if f.web_text is None]
    return WebFetchResponse(pages=pages, files=files, warnings=result.warnings)

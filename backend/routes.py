import base64

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from backend.chat_service import handle_chat
from backend.schemas import ChatRequest, ChatResponse, VenueAnalysisRequest, VenueAnalysisResult
from backend.venue_analysis import analyze_venue

router = APIRouter(prefix="/api")


@router.post("/chat")
def receive_chat(payload: ChatRequest) -> ChatResponse:
    """Parse uploaded PDFs/images (base64 JSON) + user text into site cards (one per hall/room/area)."""
    return handle_chat(payload)


@router.post("/chat/upload")
def receive_chat_upload(
    files: list[UploadFile] = File(..., description="PDF, PNG or JPG files"),
    text: str = Form("", description="Your description of the site / what you want to use it for"),
    location: str = Form("", description="Google Maps link or coordinates 'lat, lon' (optional)"),
    analyze: bool = Form(True, description="Run the venue analysis (sport matching) for every site found"),
) -> ChatResponse:
    """Same as /api/chat, but with real file upload (use this from the /docs page).
    The venue analysis runs by default as the last step; each analysis has a plain-text `reply`."""
    pdfs, pdf_names, images, image_names = [], [], [], []
    for f in files:
        data = f.file.read()
        name = f.filename or "upload"
        if data[:5] == b"%PDF-":
            pdfs.append(base64.b64encode(data).decode())
            pdf_names.append(name)
        elif data[:8] == b"\x89PNG\r\n\x1a\n" or data[:3] == b"\xff\xd8\xff":
            images.append(base64.b64encode(data).decode())
            image_names.append(name)
        else:
            raise HTTPException(status_code=422, detail=f"{name}: only PDF, PNG or JPG files are accepted")
    request = ChatRequest(
        pdfs=pdfs, pdf_names=pdf_names, images=images, image_names=image_names,
        text=[text] if text.strip() else [], analyze=analyze, location=location or None,
    )
    return handle_chat(request)


@router.post("/venue-analysis")
def venue_analysis(payload: VenueAnalysisRequest) -> VenueAnalysisResult:
    """Match one venue description against the sport requirements."""
    return analyze_venue(payload)

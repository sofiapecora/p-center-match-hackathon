from fastapi.testclient import TestClient

from backend import routes
from backend.main import app
from backend.schemas import ChatResponse


def test_upload_runs_venue_analysis_by_default(monkeypatch):
    seen = {}

    def fake_handle_chat(request):
        seen["analyze"] = request.analyze
        return ChatResponse(documents=[], user_text=None, sites=[])

    monkeypatch.setattr(routes, "handle_chat", fake_handle_chat)
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16

    response = TestClient(app).post("/api/chat/upload", files={"files": ("plan.png", png, "image/png")})

    assert response.status_code == 200
    assert seen["analyze"] is True

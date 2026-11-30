from fastapi import APIRouter

from backend.schemas import ChatRequest

router = APIRouter(prefix="/api")


@router.post("/chat")
def receive_chat(payload: ChatRequest) -> dict[str, int]:
    return {"images_received": len(payload.images), "text_received": len(payload.text)}

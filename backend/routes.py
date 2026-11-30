"""HTTP routes of the backend API."""

from fastapi import APIRouter

from backend.schemas import HealthResponse

router = APIRouter()


@router.get("/health")
def health() -> HealthResponse:
    """Liveness check, used by the frontend and by deployment health probes."""
    return HealthResponse(status="ok")

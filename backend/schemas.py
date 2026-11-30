"""Request and response models of the backend API."""

from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: str

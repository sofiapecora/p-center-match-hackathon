import base64
import binascii
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class VenueAnalysisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    venue: str = Field(min_length=1)

    @field_validator("venue")
    @classmethod
    def strip_venue(cls, venue: str) -> str:
        stripped = venue.strip()
        if not stripped:
            raise ValueError("venue must not be blank")
        return stripped


class ChatRequest(BaseModel):
    images: list[str]
    text: list[str]

    @field_validator("images")
    @classmethod
    def images_must_be_base64(cls, images: list[str]) -> list[str]:
        for index, image in enumerate(images):
            try:
                base64.b64decode(image, validate=True)
            except binascii.Error as exc:
                raise ValueError(f"images[{index}] is not valid base64") from exc
        return images


class RequirementCheck(BaseModel):
    requirement_id: str = Field(description="ID from the requirements data, e.g. PB-ceiling-001")
    hard: bool = Field(description="True for a hard gate, False for a recommended value")
    status: Literal["met", "below_recommended", "missing"]
    detail: str = Field(description="One short sentence with the venue value and the requirement")


class SportAssessment(BaseModel):
    sport_code: str = Field(description="Sport code from the requirements data, e.g. PB")
    sport_name: str
    verdict: Literal["suitable", "more_information_needed"]
    requirements: list[RequirementCheck]


class VenueAnalysisResult(BaseModel):
    """Output of the venue analysis. Sports that fail a hard requirement are not listed."""

    venue_summary: str
    sports: list[SportAssessment]

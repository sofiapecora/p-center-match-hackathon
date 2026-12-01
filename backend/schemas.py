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
    images: list[str] = Field(default_factory=list, description="Base64 PNG/JPG files (plans, photos)")
    text: list[str] = Field(default_factory=list, description="The user's own description of the site")
    pdfs: list[str] = Field(default_factory=list, description="Base64 PDF documents")
    pdf_names: list[str] = Field(default_factory=list, description="Optional file names, same order as pdfs")
    image_names: list[str] = Field(default_factory=list, description="Optional file names, same order as images")
    urls: list[str] = Field(
        default_factory=list,
        description="Web pages about the site (venue page, municipal page, link to a PDF/plan)",
        examples=[["https://fyrishov.se/idrott/hallar/hall-b/"]],
    )
    location: str | None = Field(
        default=None,
        description="Where the site is: a Google Maps link or coordinates 'lat, lon' (e.g. '59.8586, 17.6389')",
        examples=["59.8586, 17.6389", "https://www.google.com/maps/@59.8586,17.6389,15z"],
    )
    analyze: bool = Field(default=False, description="Also run the venue analysis for every site found")
    use_llm: bool = Field(default=True, description="False = offline keyword filter only (no site cards)")

    @field_validator("images")
    @classmethod
    def images_must_be_base64(cls, images: list[str]) -> list[str]:
        for index, image in enumerate(images):
            try:
                base64.b64decode(image, validate=True)
            except binascii.Error as exc:
                raise ValueError(f"images[{index}] is not valid base64") from exc
        return images

    @field_validator("urls")
    @classmethod
    def urls_must_be_http(cls, urls: list[str]) -> list[str]:
        urls = [u.strip() for u in urls if u.strip()]
        for index, url in enumerate(urls):
            if not url.lower().startswith(("http://", "https://")):
                raise ValueError(f"urls[{index}] must start with http:// or https://")
        return urls

    @field_validator("pdfs")
    @classmethod
    def pdfs_must_be_base64_pdf(cls, pdfs: list[str]) -> list[str]:
        for index, pdf in enumerate(pdfs):
            try:
                head = base64.b64decode(pdf[:12], validate=True)
            except binascii.Error as exc:
                raise ValueError(f"pdfs[{index}] is not valid base64") from exc
            if not head.startswith(b"%PDF-"):
                raise ValueError(f"pdfs[{index}] is not a PDF")
        return pdfs


# --------------------------------------------------------------------------- #
# Parsed site data (output of document ingestion)
# Field names follow `site_card_schema` in data/center_p_requirements_v1.json,
# because the gate tests there read exactly these fields.
# --------------------------------------------------------------------------- #
# stated = document text, derived_from_drawing = printed on a plan, measured_from_drawing =
# measured on a plan with its scale (approximate), user_provided = the user's own description,
# map_data = OpenStreetMap around the location (surroundings, not the building),
# assumed = rule from the requirements data (with a note), unknown = not found
Provenance = Literal["stated", "derived_from_drawing", "measured_from_drawing", "user_provided", "map_data",
                     "assumed", "unknown"]


class CardValue(BaseModel):
    value: list[float] | bool | float | str | None = None
    provenance: Provenance = "unknown"
    note: str | None = None


class SiteCard(BaseModel):
    """One place (hall, room, outdoor area) described by the uploaded documents."""

    name: str
    kind: str = Field(description="hall | room | outdoor_area | building | combined | whole_site")
    setting: CardValue = Field(description="indoor | outdoor | both")
    ceiling_height_m: CardValue
    dimensions_m: CardValue = Field(description="[length, width]")
    reported_area_m2: CardValue = Field(description="area as reported (gross, may include support spaces)")
    usable_area_m2: CardValue
    clear_rectangle_m: CardValue = Field(description="largest free [length, width] without obstacles")
    max_clear_length_m: CardValue
    water_access: CardValue
    obstacles: CardValue
    surface: CardValue
    alterations: CardValue
    parking: CardValue
    available_hours: CardValue
    existing_users: CardValue
    sport_candidate: CardValue = Field(
        default_factory=CardValue,
        description="From a plan: does the space look usable for sport (true/false), with the reason in note",
    )
    details: dict[str, list[str]] = Field(
        default_factory=dict,
        description="Other facts by criterion: accessibility, support_spaces, spectators, lighting, ...",
    )
    missing: list[str] = Field(default_factory=list, description="Key fields still unknown -> ask")
    conflicts: list[str] = Field(default_factory=list)


class Location(BaseModel):
    """Parsed site location input."""

    raw: str
    kind: Literal["coordinates", "google_maps_link", "osm_link", "unparsed"]
    lat: float | None = None
    lon: float | None = None
    note: str | None = None


class PlanSpaceSummary(BaseModel):
    name: str
    kind: str
    sport_candidate: bool
    reason: str
    printed_sizes: str | None = Field(default=None, description="e.g. '42 x 21 m, 882 m2, ceiling 9.9 m'")


class PlanSummary(BaseModel):
    """A plan that was read (PDF drawing page or an image file): the spaces on it, no description."""

    file: str
    page: int | None = Field(description="PDF page, null for an image file")
    image_type: str
    title: str | None = None
    spaces: list[PlanSpaceSummary]


class ChatResponse(BaseModel):
    documents: list[str]
    user_text: str | None
    location: Location | None = None
    map_features: dict | None = Field(
        default=None, description="Address, terrain, transport and services around the location (map tool)"
    )
    sites: list[SiteCard] = Field(description="One card per hall/room/area")
    facility: SiteCard | None = Field(
        default=None, description="Facts about the facility as a whole (parking, lifts, toilets, ...)"
    )
    plans: list[PlanSummary] = Field(default_factory=list, description="Spaces read from plans/drawings")
    unassigned_facts: list[str] = Field(
        default_factory=list, description="Facts found in the documents that could not be tied to a place"
    )
    analyses: dict[str, "VenueAnalysisResult"] = Field(
        default_factory=dict, description="Site name -> venue analysis (only when analyze=true)"
    )
    warnings: list[str] = Field(default_factory=list)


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
    reply: str = Field(description=(
        "Conversational plain-text reply to the user: a short, friendly paragraph (2-4 sentences) "
        "that sums up which sports fit, always ends with a concrete proposal (the most likely sports, "
        "marked tentative, and the measurement that would confirm them), and names the missing information. "
        "No lists, no JSON."
    ))


class WebFetchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    urls: list[str] = Field(min_length=1, max_length=5, description="Web pages to fetch (http/https)")

    @field_validator("urls")
    @classmethod
    def urls_must_be_http(cls, urls: list[str]) -> list[str]:
        urls = [u.strip() for u in urls if u.strip()]
        if not urls:
            raise ValueError("give at least one URL")
        for index, url in enumerate(urls):
            if not url.lower().startswith(("http://", "https://")):
                raise ValueError(f"urls[{index}] must start with http:// or https://")
        return urls


class WebPage(BaseModel):
    name: str = Field(description="Short name: host + path of the final address")
    text: str = Field(description="Main text of the page (menus, scripts, footers removed)")


class WebFile(BaseModel):
    name: str
    kind: Literal["pdf", "image"]
    data_b64: str = Field(description="Base64 of the PDF or PNG/JPEG (web images are converted)")


class WebFetchResponse(BaseModel):
    """Raw material from web pages, for any client that reads it itself (e.g. the web app server)."""

    pages: list[WebPage]
    files: list[WebFile]
    warnings: list[str] = Field(default_factory=list)


class MapLocationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    location: str = Field(min_length=1, description="'lat,lng' or a Google Maps / OpenStreetMap link")
    radius_m: int = Field(default=500, ge=50, le=5000)


ChatResponse.model_rebuild()

"""Data models for the parsing stage (PDF/images -> text[] + images[]).

    PDF / image files ──► text₁[]   (user input + extracted PDF text)
                     └──► images₁[] (page renders, embedded images, image files; base64)

    for each image in images₁:  is it a plan/drawing of the site? → keep or drop (not read here)
    for each PDF page text:     keep only passages with site facts (verbatim, verified)

    ParsedBundle(text = user text + important passages, images = images₂ ⊆ images₁)
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

PageKind = Literal["text", "scanned", "drawing", "photo", "mixed"]


ImageType = Literal[
    "floor_plan", "site_plan", "building_drawing", "section", "plan_map",
    "photo", "rendering", "scanned_text", "table", "chart_or_diagram", "logo_or_decoration", "other",
]
# Only these are kept: plans/drawings of a site, area or building.
KEEP_IMAGE_TYPES: frozenset[str] = frozenset(
    {"floor_plan", "site_plan", "building_drawing", "section", "plan_map"}
)


class ImageSelection(BaseModel):
    """What the LLM returns per image: only a keep/drop decision."""

    image_type: ImageType
    relevant: bool = Field(description="True only for plans/drawings of a site, area or building.")
    reason: str = Field(description="One sentence: why it is (not) kept.")


TextCategory = Literal[
    "dimensions", "area", "ceiling_height", "surface", "obstacles", "rooms_spaces",
    "spectators", "accessibility", "technical",  # lighting, ventilation, sound, rigging, power
    "availability", "owner_operator", "parking_transport", "location", "planning_status", "other",
]


class TextSnippet(BaseModel):
    quote: str = Field(description="Passage copied verbatim from the page text.")
    category: TextCategory
    zone: str | None = Field(default=None, description="Hall/room/area the passage is about, if any.")


class PageTextSelection(BaseModel):
    """What the LLM returns per page: the passages worth keeping."""

    snippets: list[TextSnippet]


class TextItem(BaseModel):
    source_id: str | None = None       # S1, S2, ... (set for pdf_text; used as evidence reference)
    source: Literal["user", "pdf_text"]
    text: str
    file: str | None = None
    page: int | None = None            # 1-based
    category: TextCategory | None = None
    zone: str | None = None
    method: Literal["user", "llm", "regex"] = "user"


# --------------------------------------------------------------------------- #
# Structured parameters per zone (place)
# --------------------------------------------------------------------------- #
FieldName = Literal[
    # the 15 site criteria
    "indoor_outdoor", "clear_length", "clear_width", "clear_activity_area", "clear_ceiling_height",
    "surface", "safety_space_separation", "sound_noise", "lighting", "ventilation",
    "accessibility", "installations_changeover", "storage_support_spaces", "spectators",
    "times_season", "shared_functions",
    # context
    "gross_area", "columns_obstacles", "entrances", "loading_access", "rigging_load_capacity",
    "power_supply", "parking", "public_transport", "owner_operator", "planning_status",
    "alterations_possible", "water_access", "current_use", "location", "other",
]
ZoneKind = Literal["hall", "room", "outdoor_area", "building", "whole_site", "combined", "unassigned"]


class ExtractedFact(BaseModel):
    """What the LLM returns per fact. Values must come from the cited passages."""

    field: FieldName
    label: str = Field(description="Short English label, e.g. 'length', 'max capacity', 'fixed seats'.")
    value: str = Field(description="Value as stated in the source (Swedish wording kept), e.g. '42', 'sviktande sportgolv'.")
    number: float | None = Field(default=None, description="Numeric value if the value is a number (decimal point).")
    unit: str | None = Field(default=None, description="m, m2, persons, kg, A, ... or null")
    approximate: bool = Field(default=False, description="True if the source says ca/cirka/ungefär.")
    measurement_basis: str | None = Field(
        default=None, description="What a size refers to, e.g. 'floor area of Hall B', 'Hall A-D combined (gross)'.")
    source_ids: list[str] = Field(description="IDs of the passages (S1, S2, ...) that state this fact.")
    note: str | None = Field(default=None, description="Short English note, e.g. ambiguity.")


class ExtractedZone(BaseModel):
    name: str = Field(description="Name as in the document, e.g. 'Hall B', 'Hela anläggningen'.")
    kind: ZoneKind
    facts: list[ExtractedFact]


class StructuredExtraction(BaseModel):
    """What the LLM returns for one document."""

    zones: list[ExtractedZone]


class Evidence(BaseModel):
    source_id: str
    file: str | None
    page: int | None
    quote: str


class Fact(BaseModel):
    label: str
    value: str
    number: float | None = None
    unit: str | None = None
    approximate: bool = False
    measurement_basis: str | None = None
    status: Literal["extracted_unconfirmed", "estimate", "conflicting"] = "extracted_unconfirmed"
    value_in_source: bool = Field(description="The number/value text was found in the cited passage(s).")
    provenance: Literal["stated", "derived_from_drawing"] = "stated"
    evidence: list[Evidence]
    note: str | None = None


class Zone(BaseModel):
    name: str
    kind: ZoneKind
    fields: dict[str, list[Fact]]          # field name -> facts
    missing: list[str] = Field(default_factory=list)    # key fields with no value (unknown)
    conflicts: list[str] = Field(default_factory=list)


class ImageItem(BaseModel):
    image_id: str
    file: str
    page: int | None                   # 1-based; None for standalone image files
    origin: Literal["page_render", "embedded", "image_file"]
    page_kind: PageKind | None = None
    media_type: str = "image/png"
    width: int
    height: int
    sha256: str
    data_b64: str = Field(repr=False)
    selection: ImageSelection | None = None


class ImageReport(BaseModel):
    """Plain-text report from the Image Parsing Agent for one kept plan/drawing."""

    image_id: str
    file: str
    page: int | None
    image_type: str | None
    report: str


class DroppedImage(BaseModel):
    image_id: str
    file: str
    page: int | None
    reason: str


class DocInfo(BaseModel):
    file: str
    sha256: str
    pages: int
    page_kinds: dict[int, PageKind]


class ParsedBundle(BaseModel):
    docs: list[DocInfo] = Field(default_factory=list)
    text: list[TextItem] = Field(default_factory=list)
    zones: list[Zone] = Field(default_factory=list)            # parameters per place
    images: list[ImageItem] = Field(default_factory=list)      # images₂ (selected)
    image_reports: list[ImageReport] = Field(default_factory=list)
    dropped_images: list[DroppedImage] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)

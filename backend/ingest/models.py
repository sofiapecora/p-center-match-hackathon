"""Data models for the parsing stage (PDF/images -> text[] + images[]).

    PDF / image files ──► text₁[]   (user input + extracted PDF text)
                     └──► images₁[] (page renders, embedded images, image files; base64)

    for each image in images₁:  is it a plan? → read its spaces (names, printed sizes, sport use)
    for each PDF page text:     keep only passages with site facts (verbatim, verified)

    ParsedBundle(text = user text + important passages, plans = spaces read from plans,
                 images = images₂ ⊆ images₁)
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


class Box(BaseModel):
    """Position on the image as fractions of its width/height (0..1, origin top-left)."""

    x0: float
    y0: float
    x1: float
    y1: float


class ScaleBar(BaseModel):
    length_m: float = Field(description="Length the bar stands for, in metres (e.g. 10 for '10 meter').")
    x0: float = Field(description="Bar start, fraction of image width")
    y0: float = Field(description="Bar start, fraction of image height")
    x1: float = Field(description="Bar end, fraction of image width")
    y1: float = Field(description="Bar end, fraction of image height")


SpaceKind = Literal[
    "sports_hall", "hall", "large_room", "room", "outdoor_area", "support", "other",
]


class PlanSpace(BaseModel):
    """One hall/room/area read from a plan. Numbers only if PRINTED on the plan."""

    name: str = Field(description="Name exactly as printed (e.g. 'HALL B', 'IDROTTSHALL'), or a short "
                                  "description if unlabelled (e.g. 'unlabelled large room, north').")
    kind: SpaceKind
    sport_candidate: bool = Field(description="True if the space looks usable for indoor/outdoor sport: "
                                              "a sports hall, or a large open room/area without columns.")
    sport_reason: str = Field(description="One short sentence why (not).")
    setting: Literal["indoor", "outdoor", "unknown"]
    length_m: float | None = Field(default=None, description="Only if printed (dimension label, schedule).")
    width_m: float | None = Field(default=None, description="Only if printed.")
    area_m2: float | None = Field(default=None, description="Only if printed (e.g. '228,6 m²' -> 228.6).")
    ceiling_height_m: float | None = Field(default=None, description="Only if printed (takhöjd, undertak, RH).")
    printed_labels: list[str] = Field(default_factory=list,
                                      description="The labels the numbers come from, verbatim (e.g. 'LÄNGDMÅTT 42 M').")
    obstacles: str | None = Field(default=None, description="Columns/pillars/inner walls drawn INSIDE the space, "
                                                            "or 'no columns drawn'. Null if unclear.")
    surface: str | None = Field(default=None, description="Floor/ground material only if printed.")
    support_nearby: list[str] = Field(default_factory=list,
                                      description="Labelled support rooms next to it (FRD, OMKL, WC, RWC, DUSCH).")
    box: Box | None = Field(default=None, description="Tight box around the space's floor area (inner walls), "
                                                      "as fractions of the image width/height.")


class PlanReading(BaseModel):
    """What the LLM returns per image: is it a plan, and the spaces on it."""

    image_type: ImageType
    is_plan: bool = Field(description="True for floor/site plans, building drawings, sections, plan maps.")
    reason: str = Field(description="One short sentence.")
    title: str | None = Field(default=None, description="Title block / plan name if printed.")
    scale: str | None = Field(default=None, description="Printed scale text ('1:200', '10 meter'), else null.")
    scale_bar: ScaleBar | None = Field(default=None, description="The drawn scale bar, if there is one.")
    spaces: list[PlanSpace] = Field(default_factory=list)
    other_facts: list[str] = Field(default_factory=list,
                                   description="Other printed site facts, verbatim: entrances, lifts, ramps, "
                                               "parking, 'utomhus', levels.")


# Only what the sport requirements (data/center_p_requirements_v1.json) actually test or reason on.
TextCategory = Literal[
    "setting", "dimensions", "area", "ceiling_height", "obstacles", "surface", "water_access",
    "support_spaces", "accessibility", "ventilation", "sound_noise", "lighting", "power",
    "spectators", "neighbours", "availability_use", "parking_transport", "alterations",
]


class TextSnippet(BaseModel):
    quote: str = Field(description="Passage copied verbatim from the page text.")
    category: TextCategory
    zone: str | None = Field(default=None, description="Hall/room/area the passage is about, if any.")


class PageTextSelection(BaseModel):
    """What the LLM returns per page: the passages worth keeping."""

    snippets: list[TextSnippet]


class TextItem(BaseModel):
    source_id: str | None = None       # S1, S2, ... for pdf_text, U1 for the user's text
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
    # hard gates (site_card_schema): setting, size, ceiling, obstacles, water
    "indoor_outdoor", "clear_length", "clear_width", "clear_activity_area", "gross_area",
    "clear_ceiling_height", "columns_obstacles", "water_access",
    # soft requirements ("reason" records)
    "surface", "storage_support_spaces", "accessibility", "ventilation", "sound_noise",
    "lighting", "power_supply", "spectators", "neighbours",
    # use, sharing and access
    "times_season", "current_use", "parking", "public_transport", "alterations_possible",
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
    provenance: Literal["stated", "derived_from_drawing", "measured_from_drawing", "user_provided"] = "stated"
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
    reading: PlanReading | None = None


class MeasuredSpace(BaseModel):
    """Size measured in code from the plan (box in pixels x metres per pixel). Approximate."""

    name: str
    length_m: float
    width_m: float
    area_m2: float


class PlanResult(BaseModel):
    """A plan that was read: where it came from + what was read + what was measured."""

    image_id: str
    file: str
    page: int | None
    reading: PlanReading
    scale_method: str | None = None        # how metres-per-pixel was found, or None (no measuring)
    scale_check: str | None = None         # e.g. "scale bar vs printed sizes: 3% apart"
    low_resolution: bool = False           # original image was small: printed digits may be misread
    rejected: list[str] = Field(default_factory=list)   # printed sizes that don't fit the drawing
    measured: list[MeasuredSpace] = Field(default_factory=list)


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
    plans: list[PlanResult] = Field(default_factory=list)       # spaces read from plans
    dropped_images: list[DroppedImage] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    timings_s: dict[str, float] = Field(default_factory=dict)   # seconds per pipeline stage

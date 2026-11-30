"""Matching results and the mock that produces them.

Nothing here talks to a backend yet. `mock_match` ignores most of what it is
given and returns one hand-written example, so the frontend can be built and
demoed before the matching service exists. The dataclasses are the shape the
real service is expected to return.

All geometry is in metres, with the origin at the north-west corner of the
building: x grows east, y grows south.
"""

import zlib
from dataclasses import dataclass
from datetime import date
from typing import Literal

ZoneKind = Literal[
    "minigolf",
    "casting",
    "boule",
    "billiards",
    "archery",
    "social",
    "service",
    "storage",
    "spare",
    "circulation",
]

SPORT_KINDS: frozenset[ZoneKind] = frozenset(
    {"minigolf", "casting", "boule", "billiards", "archery"}
)

CENTER_P_SPORTS = (
    "Minigolf",
    "Billiards",
    "Boule",
    "Archery",
    "Casting",
    "Disc golf",
    "Shooting sports",
)


@dataclass(frozen=True)
class Site:
    name: str
    address: str
    width_m: float
    depth_m: float
    clear_height_m: float
    grid_x: tuple[float, ...]
    """Column grid lines along the width, including both outer walls."""
    grid_y: tuple[float, ...]
    """Column grid lines along the depth, including both outer walls."""
    entrance: tuple[float, float]
    """Start and end x of the main entrance in the south wall."""
    loading_door: tuple[float, float]
    """Start and end y of the roller door in the east wall."""

    @property
    def floor_area(self) -> float:
        return self.width_m * self.depth_m

    @property
    def columns(self) -> list[tuple[float, float]]:
        return [(x, y) for x in self.grid_x for y in self.grid_y]


@dataclass(frozen=True)
class Fact:
    label: str
    value: str
    source: str


@dataclass(frozen=True)
class Zone:
    name: str
    kind: ZoneKind
    x: float
    y: float
    w: float
    h: float
    count: int = 0
    """Holes, pitches, tables, lanes or targets, depending on the kind."""
    distance: float = 0.0
    """Shooting distance in metres, for archery."""
    facing: Literal["east", "west"] = "east"
    """Shooting direction, for archery."""
    tag: str = ""
    """Short label for the small overview plan. Empty means no label."""

    @property
    def area(self) -> float:
        return self.w * self.h


@dataclass(frozen=True)
class KeyFigure:
    label: str
    value: str
    note: str


@dataclass(frozen=True)
class Check:
    condition: str
    """What the request says about the site."""
    requirement: str
    """What the sport needs."""
    fits: bool


@dataclass(frozen=True)
class Question:
    id: str
    text: str
    why: str


@dataclass(frozen=True)
class Match:
    slug: str
    name: str
    sports: tuple[str, ...]
    summary: str
    reasons: tuple[str, ...]
    """Short reasons for the overview card."""
    reasoning: tuple[tuple[str, str], ...]
    """(topic, paragraph) pairs for the detail view."""
    figures: tuple[KeyFigure, ...]
    checks: tuple[Check, ...]
    questions: tuple[Question, ...]
    zones: tuple[Zone, ...]

    @property
    def kind(self) -> str:
        return "Combination" if len(self.sports) > 1 else "Single sport"

    @property
    def area_used(self) -> float:
        return sum(z.area for z in self.zones if z.kind not in ("spare", "circulation"))

    @property
    def area_spare(self) -> float:
        return sum(z.area for z in self.zones if z.kind == "spare")


@dataclass(frozen=True)
class MatchResult:
    request_id: str
    created: date
    description: str
    attachments: tuple[str, ...]
    site: Site
    facts: tuple[Fact, ...]
    matches: tuple[Match, ...]
    questions: tuple[Question, ...]
    """Questions about the request as a whole, asked on the overview."""


EXAMPLE_DESCRIPTION = """\
We own the old Bergs Möbler warehouse on Industrigatan 7. Single storey, roughly \
48 × 38 m, steel frame with columns about every 12 m. Free height under the beams \
is a bit over 6 m. Concrete floor, not sure how level it is. The roof was redone \
in 2019; there is heating but it's old.

It's 150 m from Norrbacka school and there's a bus stop right outside. We'd like \
it to become something for sport that is open in the evenings and brings in people \
who aren't already in a club: teenagers, older people, families. The budget for \
the conversion is tight, so a full sports hall is out of the question."""

_SITE = Site(
    name="Former Bergs Möbler warehouse",
    address="Industrigatan 7",
    width_m=48,
    depth_m=38,
    clear_height_m=6.0,
    grid_x=(0, 12, 24, 36, 48),
    grid_y=(0, 19, 38),
    entrance=(4, 7),
    loading_door=(24, 29),
)

# Zones that every option shares: entrance, changing rooms and the foyer.
_CHANGING = Zone("Changing & WC", "service", 14, 31, 8, 7)
_STORE = Zone("Store", "storage", 14, 28, 8, 3)

_MINIGOLF_CASTING = Match(
    slug="minigolf-casting",
    name="Minigolf & casting",
    sports=("Minigolf", "Casting"),
    summary=(
        "An 18-hole felt minigolf course on the north side and a target casting "
        "court in the south-east bay, sharing one reception and café."
    ),
    reasons=(
        "Both sports fit under 6 m and leave the steel frame as it is.",
        "Drop-in friendly: families, teenagers and 65+ can play without joining a club.",
        "Felt lanes come as modules, which keeps the conversion cheap.",
    ),
    reasoning=(
        (
            "Space",
            "The north side (30 × 19 m) takes 18 felt lanes in three rows without "
            "touching a column. Target casting needs a clear throw of about 20 m; the "
            "south-east bay gives 22 m to the farthest target, with a net in front "
            "of the east wall.",
        ),
        (
            "Height",
            "Minigolf needs nothing special. Overhead casts reach about 4.5 m, so "
            "6 m under the beams leaves room for lights and ducts.",
        ),
        (
            "Use over the day",
            "School classes can use both sports in daytime, with Norrbacka 150 m "
            "away. Evenings and weekends are drop-in. Casting clubs usually train one "
            "or two weekday evenings, which fills the quieter hours.",
        ),
        (
            "Cost",
            "The lanes are bought as modules and laid on the existing slab once it "
            "is levelled. Casting needs targets and a net, little else. Most of the "
            "money goes to levelling, lighting and fitting out the café.",
        ),
    ),
    figures=(
        KeyFigure("Clear height needed", "4.5 m", "You have about 6 m."),
        KeyFigure("Staff on site", "1–2", "Reception doubles as the café till."),
    ),
    checks=(
        Check(
            "About 1\u00a0800 m² open floor, columns every 12 m",
            "18 felt lanes need about 550 m² free of columns",
            True,
        ),
        Check("Clear height about 6 m", "Overhead casting needs at least 4.5 m", True),
        Check(
            "Concrete floor, levelness unknown",
            "Felt lanes tolerate about ±3 mm over 2 m",
            False,
        ),
        Check(
            "School 150 m away",
            "Both sports work for school classes from about age 7",
            True,
        ),
        Check(
            "Roller door in the east wall",
            "Casting throws toward that wall, so the door stays shut during sessions",
            False,
        ),
        Check(
            "Tight budget",
            "Prefabricated lanes and simple targets, no sports-hall floor",
            True,
        ),
    ),
    questions=(
        Question(
            "roller-door",
            "Casting throws toward the east wall. Do you still need the roller door "
            "there for deliveries?",
            "If so, we turn the casting court and lose about 4 m of throw.",
        ),
        Question(
            "club",
            "Is there a bangolf or casting club nearby that could run sessions?",
            "A club partner lowers the staffing estimate.",
        ),
        Question(
            "cafe",
            "Who would run the café: you, a tenant, or the operator of the hall?",
            "Decides whether the café needs its own entrance and store.",
        ),
    ),
    zones=(
        Zone("Minigolf · 18 holes", "minigolf", 0, 0, 30, 19, count=18, tag="Minigolf"),
        Zone("Target casting", "casting", 22, 21, 26, 17, count=5, tag="Casting"),
        Zone("Free for phase 2", "spare", 30, 0, 18, 19),
        Zone("Foyer", "circulation", 0, 19, 22, 9),
        Zone("Reception & café", "social", 0, 28, 14, 10),
        _CHANGING,
        _STORE,
    ),
)

_BOULE_BILLIARDS = Match(
    slug="boule-billiards",
    name="Boule & billiards",
    sports=("Boule", "Billiards"),
    summary=(
        "Eight indoor boule pitches and six pool tables around a lounge bar: a "
        "social venue that runs from lunchtime to late evening."
    ),
    reasons=(
        "Calm sports that suit 65+ in daytime and younger adults in the evening.",
        "A bar or café can carry part of the running costs.",
        "Boule lies on the slab under a thin gravel layer, so no levelling.",
    ),
    reasoning=(
        (
            "Space",
            "Eight 15 × 4 m pitches fill the north side in two blocks of four, "
            "between the column lines. Six tables with full cue clearance fit in the "
            "south-east bay, next to the lounge.",
        ),
        (
            "Who comes when",
            "Boule clubs and pensioners' associations tend to book weekday daytime "
            "slots; billiards and the bar take over in the evening. That spreads use "
            "over about twelve hours a day.",
        ),
        (
            "Revenue",
            "Of the three options this one earns the most on its own: table rental, "
            "pitch booking and the bar. It is the best fit if the operator has to "
            "cover the rent.",
        ),
        (
            "Risks",
            "Gravel dust needs its own extraction and a door between the boule hall "
            "and the lounge. A serving licence brings requirements on layout and "
            "opening hours.",
        ),
    ),
    figures=(
        KeyFigure("Clear height needed", "2.5 m", "Fits almost any building."),
        KeyFigure("Staff on site", "2–3", "Bar staff in the evenings."),
    ),
    checks=(
        Check(
            "North side 48 × 19 m without columns",
            "8 pitches of 15 × 4 m in two blocks",
            True,
        ),
        Check(
            "Concrete floor, levelness unknown",
            "Boule tolerates it; the gravel layer evens out the surface",
            True,
        ),
        Check(
            "Old heating",
            "Billiard cloth and cues need stable humidity, about 40–60 %",
            False,
        ),
        Check(
            "New target groups wanted",
            "Strong for 65+, moderate for teenagers",
            True,
        ),
        Check(
            "Bus stop at the door",
            "Evening visitors can come without a car; little parking needed",
            True,
        ),
        Check(
            "Neighbours not mentioned",
            "Late bar opening may need a permit",
            False,
        ),
    ),
    questions=(
        Question(
            "licence",
            "Would you accept a bar with a serving licence in the building?",
            "Without it, evening use and the revenue estimate both drop.",
        ),
        Question(
            "extraction",
            "Is there an extraction unit, or room on the roof for one?",
            "Gravel dust from the pitches must not reach the billiards room.",
        ),
    ),
    zones=(
        Zone("Boule · 8 pitches", "boule", 0, 0, 34, 19, count=8, tag="Boule"),
        Zone("Lounge & bar", "social", 34, 0, 14, 19),
        Zone("Billiards · 6 tables", "billiards", 26, 21, 22, 17, count=6, tag="Billiards"),
        Zone("Foyer", "circulation", 0, 19, 26, 9),
        Zone("Reception & kiosk", "social", 0, 28, 14, 10),
        _CHANGING,
        _STORE,
    ),
)

_ARCHERY = Match(
    slug="archery",
    name="Archery",
    sports=("Archery",),
    summary=(
        "An 18 m range with ten lanes and a 10 m beginner range, both shooting "
        "toward solid end walls and sharing one waiting zone."
    ),
    reasons=(
        "The north side is 48 m long without columns: room for an 18 m range and "
        "a beginner range.",
        "Archery clubs are short of indoor ranges in winter; one can be the anchor "
        "tenant.",
        "Leaves about 270 m² for another tenant, which helps the budget.",
    ),
    reasoning=(
        (
            "Space",
            "The main range runs along the north wall: 18 m from shooting line to "
            "targets, a waiting zone behind the line and a net in front of the west "
            "wall. The beginner range shoots the other way, so both share the "
            "waiting zone in the middle.",
        ),
        (
            "Safety",
            "Both ranges shoot toward a solid wall with no doors. Everyone enters "
            "from the foyer, behind the shooting lines.",
        ),
        (
            "Who uses it",
            "Clubs give a steady base of evening bookings. Para-archery and school "
            "try-it sessions fit in the daytime. It draws fewer drop-in visitors "
            "than the other two options.",
        ),
        (
            "Cost",
            "Target butts, nets and lighting along the target line. No floor finish "
            "needed beyond levelling the waiting zone.",
        ),
    ),
    figures=(
        KeyFigure("Clear height needed", "3.5 m", "You have about 6 m."),
        KeyFigure("Staff on site", "0–1", "Club-run with key access."),
    ),
    checks=(
        Check(
            "North side 48 × 19 m without columns",
            "18 m range plus waiting zone and 3 m behind the targets",
            True,
        ),
        Check(
            "West wall not described",
            "Must be solid, with no doors or windows behind the targets",
            False,
        ),
        Check(
            "Clear height about 6 m",
            "Lights and ducts above the arrow path, at least 3.5 m",
            True,
        ),
        Check(
            "Drop-in visitors wanted",
            "Archery needs supervision; drop-in only at set times",
            False,
        ),
        Check(
            "School 150 m away",
            "Try-it sessions for classes with a club instructor",
            True,
        ),
    ),
    questions=(
        Question(
            "west-wall",
            "Are there windows or doors in the west wall that aren't on the drawing?",
            "Anything behind the target line has to be closed off or protected.",
        ),
        Question(
            "anchor-club",
            "Is there an archery club in the municipality looking for winter "
            "training space?",
            "With an anchor club the range can run without its own staff.",
        ),
        Question(
            "tenant",
            "Would you let the remaining 270 m² to another tenant?",
            "We can then suggest uses that don't clash with shooting hours.",
        ),
    ),
    zones=(
        Zone(
            "Archery · 18 m range",
            "archery",
            0,
            0,
            29,
            19,
            count=10,
            distance=18,
            facing="west",
            tag="Archery",
        ),
        Zone(
            "Beginner range · 10 m",
            "archery",
            29,
            0,
            19,
            19,
            count=6,
            distance=10,
            facing="east",
        ),
        Zone("Foyer", "circulation", 0, 19, 34, 9),
        Zone("Reception & café", "social", 0, 28, 14, 10),
        _CHANGING,
        Zone("Bow store & workshop", "storage", 22, 28, 12, 10),
        Zone("Free for another tenant", "spare", 34, 19, 14, 19),
    ),
)

_OVERVIEW_QUESTIONS = (
    Question(
        "floor",
        "How level is the concrete floor? If you know it, give the height "
        "difference over a 3 m straightedge.",
        "Felt lanes and billiard tables are sensitive to it; boule is not.",
    ),
    Question(
        "heating",
        "Can the hall be kept at 18 °C through the winter, and is there separate "
        "ventilation?",
        "Decides whether the indoor-only options are realistic all year.",
    ),
    Question(
        "operator",
        "Who do you see running the place day to day: a club, the municipality or "
        "a private operator?",
        "Changes which option carries its own costs.",
    ),
)


def _facts(attachments: tuple[str, ...]) -> tuple[Fact, ...]:
    drawing = f"Drawing: {attachments[0]}" if attachments else "Assumed, please confirm"
    return (
        Fact("Floor area", "About 1\u00a0824 m² (48 × 38 m)", "Description"),
        Fact("Clear height", "About 6 m under the beams", "Description"),
        Fact("Structure", "Steel frame, columns about every 12 m", "Description"),
        Fact("Floor", "Concrete slab, levelness unknown", "Description"),
        Fact("Openings", "Entrance in the south wall, roller door in the east wall", drawing),
        Fact("Surroundings", "School 150 m away, bus stop at the door", "Description"),
        Fact("Goals", "Evening use; teenagers, 65+ and families", "Description"),
        Fact("Constraints", "Tight conversion budget, no full sports hall", "Description"),
    )


def request_id(description: str) -> str:
    """A short, stable reference for a request, derived from its text."""
    return f"R-{zlib.crc32(description.encode()) % 9000 + 1000}"


def mock_match(description: str, attachments: list[str] | tuple[str, ...] = ()) -> MatchResult:
    """Return the example result, labelled with the caller's request.

    Stands in for the matching service: the description and attachments are
    stored on the result but don't change the matches.
    """
    attachments = tuple(attachments)
    return MatchResult(
        request_id=request_id(description),
        created=date.today(),
        description=description,
        attachments=attachments,
        site=_SITE,
        facts=_facts(attachments),
        matches=(_MINIGOLF_CASTING, _BOULE_BILLIARDS, _ARCHERY),
        questions=_OVERVIEW_QUESTIONS,
    )

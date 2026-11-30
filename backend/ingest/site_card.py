"""Extracted zones -> SiteCards in the format of `site_card_schema` (requirements data).

Deterministic, no LLM. Rules:
- numbers/areas/ceiling come only from the zone itself (never from the whole facility)
- service facts (parking, accessibility, support spaces, ...) are inherited from the
  whole-site zone when the place has none, marked "facility-wide"
- "assumed" values follow the requirements' own instructions (usable area = L x W,
  clear rectangle = dimensions when no obstacles are stated) and always carry a note
"""

from __future__ import annotations

import json

from backend.schemas import CardValue, SiteCard

from .models import Fact, Zone

CARD_KINDS = {"hall", "room", "outdoor_area", "building", "combined"}
# Card fields the gate tests depend on; unknown ones are listed as `missing`.
GATE_FIELDS = ["setting", "ceiling_height_m", "dimensions_m", "usable_area_m2", "clear_rectangle_m",
               "surface", "available_hours"]
# zone field -> detail group shown under `details`
# zone field -> detail group (soft requirements in the requirements data)
DETAIL_GROUPS = {
    "accessibility": "accessibility",
    "storage_support_spaces": "support_spaces",
    "ventilation": "ventilation",
    "sound_noise": "sound_noise",
    "lighting": "lighting",
    "power_supply": "power",
    "spectators": "spectators",
    "neighbours": "neighbours",
    "public_transport": "public_transport",
}
FACILITY_NOTE = "facility-wide"
_NEGATIVE = ("no ", "none", "inga ", "ingen ", "inte ", "not ", "without ", "utan ")


def _is_absence(f: Fact) -> bool:
    """'no columns drawn', 'inga pelare' -> states that there are NO obstacles."""
    return f.value.strip().casefold().startswith(_NEGATIVE)


def _n(x: float) -> float | int:
    return int(x) if x == int(x) else x


def _fmt(f: Fact) -> str:
    v = f"{'ca ' if f.approximate else ''}{f.value}{' ' + f.unit if f.unit else ''}"
    label = f.label.strip()
    return v if not label or label.casefold() in f.value.casefold() else f"{label}: {v}"


def _prov(facts: list[Fact]) -> str:
    """Strongest source wins: document text > floor plan > the user's own description."""
    for p in _TRUST:
        if any(f.provenance == p for f in facts):
            return p
    return "unknown"


_TRUST = ("stated", "derived_from_drawing", "user_provided", "measured_from_drawing")


def _number(facts: list[Fact]) -> CardValue:
    nums = [f for f in facts if f.number is not None]
    if not nums:
        return CardValue()
    best = min(_TRUST.index(f.provenance) for f in nums)       # only the most reliable source type
    nums = [f for f in nums if _TRUST.index(f.provenance) == best]
    values = sorted({f.number for f in nums})
    note = "approximate (ca)" if any(f.approximate for f in nums) else None
    if len(values) > 1:
        # schema: use the lowest clear value over the activity zone
        note = f"several values stated ({', '.join(str(_n(v)) for v in values)}); lowest used"
    return CardValue(value=_n(values[0]), provenance=_prov(nums), note=note)


def _text(facts: list[Fact], inherited: bool = False) -> CardValue:
    if not facts:
        return CardValue()
    prov = _prov(facts)
    # mixed sources: tag the items that don't come from the main source
    parts = [_fmt(f) + ("" if f.provenance == prov else f" [{f.provenance}]") for f in facts]
    return CardValue(value="; ".join(parts), provenance=prov, note=FACILITY_NOTE if inherited else None)


def _build_card(zone: Zone, site: Zone | None) -> SiteCard:
    def own(field: str) -> list[Fact]:
        return zone.fields.get(field, [])

    def own_or_site(field: str) -> tuple[list[Fact], bool]:
        if own(field) or site is None or site is zone:
            return own(field), False
        return site.fields.get(field, []), bool(site.fields.get(field))

    # setting
    setting = CardValue()
    for f in own("indoor_outdoor"):
        v = f.value.strip().casefold()
        if v in {"indoor", "outdoor", "both"}:
            setting = CardValue(value=v, provenance=_prov([f]))
            break

    # sizes (own zone only)
    ceiling = _number(own("clear_ceiling_height"))
    length, width = _number(own("clear_length")), _number(own("clear_width"))
    dims = CardValue()
    if length.value is not None and width.value is not None:
        side_facts = own("clear_length") + own("clear_width")
        dims = CardValue(value=[length.value, width.value], provenance=_prov(side_facts),
                         note="approximate (ca)" if any(f.approximate for f in side_facts) else None)
    elif length.value is not None or width.value is not None:
        dims = CardValue(note=f"only one side stated: length={length.value}, width={width.value}")

    reported = _number(own("gross_area"))
    usable = _number(own("clear_activity_area"))
    if usable.value is None and dims.value is not None:
        usable = CardValue(value=_n(dims.value[0] * dims.value[1]), provenance="assumed",
                           note="length x width; support spaces not deducted")

    obstacle_facts = own("columns_obstacles")
    obstacles = _text(obstacle_facts)
    present = [f for f in obstacle_facts if not _is_absence(f)]
    rect, max_len = CardValue(), CardValue()
    if dims.value is not None:
        if present:
            rect = CardValue(note="obstacles stated; free rectangle not known")
        elif obstacle_facts:   # documents/plan say there are none
            rect = CardValue(value=dims.value, provenance=_prov(obstacle_facts),
                             note=f"full floor; {obstacles.value}")
            max_len = CardValue(value=dims.value[0], provenance=rect.provenance, note=rect.note)
        elif dims.provenance == "measured_from_drawing":
            rect = CardValue(value=dims.value, provenance="measured_from_drawing",
                             note="box around the space on the plan; irregular rooms have a smaller free area")
            max_len = CardValue(value=dims.value[0], provenance="measured_from_drawing", note=rect.note)
        else:
            rect = CardValue(value=dims.value, provenance="assumed",
                             note="no columns or obstacles mentioned in the documents; check on site")
            max_len = CardValue(value=dims.value[0], provenance="assumed", note=rect.note)

    water = CardValue()
    for f in own("water_access"):
        v = f.value.strip().casefold()
        if v in {"true", "false"}:
            water = CardValue(value=v == "true", provenance=_prov([f]))
            break

    card = SiteCard(
        name=zone.name,
        kind=zone.kind,
        setting=setting,
        ceiling_height_m=ceiling,
        dimensions_m=dims,
        reported_area_m2=reported,
        usable_area_m2=usable,
        clear_rectangle_m=rect,
        max_clear_length_m=max_len,
        water_access=water,
        obstacles=obstacles,
        surface=_text(own("surface")),
        alterations=_text(*own_or_site("alterations_possible")),
        parking=_text(*own_or_site("parking")),
        available_hours=_text(*own_or_site("times_season")),
        existing_users=_text(*own_or_site("current_use")),
        conflicts=list(zone.conflicts),
    )

    for field, group in DETAIL_GROUPS.items():
        for f in own(field):      # facility-wide details live once in `facility`
            tag = " [user_provided]" if f.provenance == "user_provided" else ""
            card.details.setdefault(group, []).append(_fmt(f) + tag)

    card.missing = [k for k in GATE_FIELDS if getattr(card, k).value is None]
    return card


def build_site_cards(zones: list[Zone]) -> tuple[list[SiteCard], SiteCard | None, list[str]]:
    """Returns (place cards, facility card, unassigned facts)."""
    site = next((z for z in zones if z.kind == "whole_site"), None)
    places = [z for z in zones if z.kind in CARD_KINDS]
    facility = _build_card(site, None) if site is not None else None
    if facility is not None:
        facility.missing = []    # gate fields are judged per place, not for the facility
    if not places and site is not None:
        places = [site]          # documents only describe the facility as a whole
    cards = [_build_card(z, site) for z in places]
    unassigned = [
        f"{field}: {_fmt(f)}"
        for z in zones if z.kind == "unassigned"
        for field, facts in z.fields.items() for f in facts
    ]
    return cards, facility, unassigned


def card_to_venue_text(card: SiteCard, facility: SiteCard | None = None) -> str:
    """Compact text for `analyze_venue` (VenueAnalysisRequest.venue)."""
    data = card.model_dump(exclude={"details", "conflicts", "missing"})
    lines = [f"Site: {data.pop('name')} ({data.pop('kind')})"]
    for key, cv in data.items():
        if cv["value"] is None:
            lines.append(f"{key}: unknown")
        else:
            extra = ", ".join(x for x in (cv["provenance"], cv["note"]) if x)
            lines.append(f"{key}: {json.dumps(cv['value'], ensure_ascii=False)} ({extra})")
    for group, items in card.details.items():
        lines.append(f"{group}: " + "; ".join(items))
    if card.conflicts:
        lines.append("conflicts: " + "; ".join(card.conflicts))
    if facility is not None and facility is not card:
        lines.append(f"\nShared facility ({facility.name}):")
        for group, items in facility.details.items():
            lines.append(f"{group}: " + "; ".join(items))
    return "\n".join(lines)


MAP_TAG = " [map_data]"


def apply_map_facts(cards: list[SiteCard], facility: SiteCard | None, facts: dict[str, list[str]]) -> None:
    """Add surroundings from the map lookup. Never overwrites document or user values.

    - parking: filled only on cards where it is still unknown
    - public_transport / neighbours: about the whole site -> the facility card (or each card)
    - terrain / water_nearby: only relevant outdoors -> cards whose setting is not indoor
    """
    if not facts:
        return
    if facts.get("parking"):
        for card in cards + ([facility] if facility else []):
            if card.parking.value is None:
                card.parking = CardValue(value=facts["parking"][0], provenance="map_data",
                                         note="OpenStreetMap, surroundings of the location")
    site_targets = [facility] if facility else cards
    for group in ("public_transport", "neighbours"):
        for card in site_targets:
            card.details.setdefault(group, []).extend(item + MAP_TAG for item in facts.get(group, []))
    for card in cards:
        if card.setting.value != "indoor":
            for group in ("terrain", "water_nearby"):
                if facts.get(group):
                    card.details.setdefault(group, []).extend(item + MAP_TAG for item in facts[group])


def empty_card(name: str, kind: str = "building", note: str | None = None) -> SiteCard:
    """A card with every value unknown (e.g. when only a location is known)."""
    unknown = {f: CardValue() for f in SiteCard.model_fields if SiteCard.model_fields[f].annotation is CardValue}
    card = SiteCard(name=name, kind=kind, **unknown)
    if note:
        card.details["address"] = [note + MAP_TAG]
    card.missing = list(GATE_FIELDS)
    return card


def _key(name: str) -> str:
    return "".join(ch for ch in name.casefold() if ch.isalnum())


def apply_plan_hints(cards: list[SiteCard], plans: list) -> None:
    """Plan says whether a space looks usable for sport -> `sport_candidate` on the matching card."""
    for plan in plans:
        for space in plan.reading.spaces:
            for card in cards:
                if _key(card.name) == _key(space.name) and card.sport_candidate.value is None:
                    card.sport_candidate = CardValue(value=space.sport_candidate,
                                                     provenance="derived_from_drawing", note=space.sport_reason)

"""Structuring: selected passages + plan spaces + the user's text -> parameters per zone.

One call for all documents together (same hall in two documents ends up in one zone).
Only the fields the sport requirements use are extracted (see models.FieldName).

The LLM only cites source IDs (S1.. passages, R1.. plan spaces, U1 user text). Evidence is
attached here in code, so a fact can never point at text that doesn't exist. Then
deterministic checks: value present in the cited source, conflicts, missing key fields.
"""

from __future__ import annotations

import os
import re
from collections import defaultdict

from . import llm
from .models import Evidence, Fact, PlanResult, StructuredExtraction, TextItem, Zone
from .plan_reader import measured_source_text, space_source_text

PROMPT_VERSION = "structure-v8"
EFFORT = os.getenv("CENTERP_STRUCTURE_EFFORT", "low")   # tested: same cards as medium, ~2x faster

# Key fields for the gate tests; missing ones are listed per zone as unknown.
KEY_FIELDS = [
    "indoor_outdoor", "clear_length", "clear_width", "clear_activity_area", "clear_ceiling_height",
    "surface", "times_season",
]
PLACE_KINDS = {"hall", "room", "outdoor_area", "building"}
# Fields whose value is normalised by the model (indoor/outdoor, true/false), not quoted.
NORMALISED_FIELDS = {"indoor_outdoor", "water_access"}
# Fields that should have one value per zone: different numbers here = conflict.
SINGLE_VALUE_FIELDS = {"clear_length", "clear_width", "clear_activity_area", "clear_ceiling_height", "gross_area"}

SYSTEM_PROMPT = """\
You turn site information into structured parameters for a tool that checks whether a place \
can host precision sports. Sources, each with an ID:
- S1, S2, ...: passages from Swedish documents (page, optional zone/category hints)
- R1, R2, ...: spaces read from plans/drawings. "printed sizes" are labels on the plan. Lines \
"measured on the plan" are approximate measurements with the plan's scale: use them ONLY for \
a value no passage and no printed label gives, and set approximate=true. Document passages \
(S) are the most reliable source. If a plan and a passage give different values for the same \
zone, extract both. Use the plan's "sport candidate" line only as context, not as a fact.
- U1: the user's own description. It is a real source: facts the user states (e.g. parking \
spaces, opening hours, ceiling height) are extracted and cited as U1. Sentences about what \
the user wants (e.g. "we want archery") are not facts about the site.

Group facts by ZONE (the place they describe):
- one zone per hall, room or outdoor area, named as in the sources (e.g. "Hall A", "Hall B")
- facts about the whole facility (parking, lifts, toilets) go in one zone of kind \
"whole_site", named after the facility or "Hela anläggningen"
- facts about several halls together (e.g. "Hall A och B ... med Hall C och D ... 4 000 kvm") \
go in a zone of kind "combined", e.g. "Hall A+B+C+D"
- a plan space and a passage about the same hall/room (same or clearly matching name, e.g. \
"HALL B" and "Hall B") are ONE zone: use the document's spelling of the name.
- a passage with no zone (e.g. drawing label "LÄNGDMÅTT 42 M") goes into a zone ONLY if \
another source states the same value for that zone; cite both. Otherwise use a zone of kind \
"unassigned" named "Ej tilldelad".
- if the user describes a place without a name, call it "Site" (kind building/hall/outdoor_area)
- Never mix values of different halls. Never copy a fact into several zones unless the source \
says it applies to each.

Extract ONLY these fields (skip everything else, e.g. rigging points, loading docks, lift \
cabin sizes, internet, PA systems, catering, owners, planning process):
- indoor_outdoor: `value` exactly "indoor", "outdoor" or "both". Use it when a source says so \
(inomhus/utomhus), the zone is an indoor room type (hall, idrottshall, sporthall, lokal), or a \
plan space has setting indoor/outdoor.
- clear_length / clear_width: the longer side is length. "42x21 meter" -> 42 and 21.
- clear_activity_area: floor/playing area of that zone (golvyta, spelyta). gross_area: BTA, \
total building/site area, area including support spaces, combined halls. Always fill \
measurement_basis for areas.
- clear_ceiling_height: fri takhöjd / undertak / rumshöjd for the zone.
- columns_obstacles: ONLY things INSIDE the activity area that block it: columns, pillars, \
internal walls, level changes. Stands, foyers or walls around the hall are not obstacles. If a \
source says there are none (e.g. "no columns drawn"), record that, starting the value with "no"/"none".
- water_access: `value` "true"/"false", only if stated.
- surface: floor/ground material, levelness, floor load.
- storage_support_spaces: förråd, omklädningsrum, toaletter, RWC, dusch.
- accessibility: lift exists, ramp, accessible WC, step-free route, door widths.
- ventilation, sound_noise (acoustics, noise), lighting (lux, daylight, windows, blackout), \
power_supply (outlets exist / where; no amperage lists).
- spectators: one fact per number (label "max capacity", "fixed seats").
- neighbours: adjacent homes, schools, paths, roads, noise-sensitive uses.
- times_season: opening hours, season, availability, booking. current_use: who uses it today.
- parking, public_transport, alterations_possible.
- One fact per value: split "42x21 meter (882 kvm), sviktande sportgolv" into length, width, \
area and surface, all citing the same ID.

Rules:
- Use ONLY information in the sources. No outside knowledge, no computing, no estimating.
- `value`: a number exactly as written ("9,9", "3 500", "42"), or a VERBATIM excerpt of ONE \
source for text (no merging, no added words).
- `number`: the same number with a decimal point (9.9, 3500), or null. `unit`: only for \
numbers (m, m2, persons, spaces, ...).
- approximate=true if the source says ca/cirka/ungefär/omkring/about.
- Every fact cites at least one source ID that states it.
- If the user and a document give different values, extract both (each with its own ID).
"""


def _render_passages(items: list[TextItem]) -> str:
    lines = []
    for t in items:
        hints = [t.file or "", f"page {t.page}"]
        if t.zone:
            hints.append(f"zone hint: {t.zone}")
        if t.category:
            hints.append(f"category: {t.category}")
        text = re.sub(r"\s+", " ", t.text.strip())
        lines.append(f"[{t.source_id}] ({', '.join(h for h in hints if h)}) {text}")
    return "\n".join(lines)


# ---- deterministic checks ---------------------------------------------------
def _squash(s: str) -> str:
    return re.sub(r"[\s   ]+", "", s).casefold()


def _number_forms(n: float) -> list[str]:
    if n == int(n):
        return [str(int(n))]
    s = f"{n:.6g}"
    return [s, s.replace(".", ",")]


def value_in_sources(value: str, number: float | None, sources: list[str]) -> bool:
    hay = _squash(" ".join(sources))
    if number is not None:
        return any(form in hay for form in _number_forms(number))
    return bool(value.strip()) and _squash(value) in hay


def _plan_sources(plans: list[PlanResult]) -> tuple[dict[str, tuple[PlanResult, str]], set[str]]:
    """R1, R2, ... -> (plan, one-line text), plus the IDs of measured (approximate) lines."""
    sources: dict[str, tuple[PlanResult, str]] = {}
    measured_ids: set[str] = set()
    for plan in plans:
        name = plan.reading.title or (f"{plan.file} p{plan.page}" if plan.page else plan.file)
        lines = [(space_source_text(sp, name), False) for sp in plan.reading.spaces]
        lines += [(measured_source_text(m, name, plan.scale_method or "scale"), True) for m in plan.measured]
        if plan.reading.other_facts:
            lines.append((f'plan "{name}": other printed facts: ' + "; ".join(plan.reading.other_facts), False))
        for line, is_measured in lines:
            rid = f"R{len(sources) + 1}"
            sources[rid] = (plan, line)
            if is_measured:
                measured_ids.add(rid)
    return sources, measured_ids


def structure_all(
    items: list[TextItem],
    plans: list[PlanResult],
    user_text: str | None,
    use_cache: bool = True,
) -> tuple[list[Zone], list[str]]:
    """Returns (zones, warnings). `items` are pdf_text passages with source IDs S1.."""
    report_by_id, measured_ids = _plan_sources(plans)
    if not items and not report_by_id and not user_text:
        return [], []
    by_id = {t.source_id: t for t in items}
    sections = []
    if items:
        sections.append(f"<passages>\n{_render_passages(items)}\n</passages>")
    if report_by_id:
        sections.append("<plans>\n" + "\n".join(f"[{rid}] {line}" for rid, (_, line) in report_by_id.items())
                        + "\n</plans>")
    if user_text:
        sections.append(f'<user_description id="U1">\n{user_text}\n</user_description>')
    prompt = "\n\n".join(sections)

    extraction = llm.parse(
        label="structure",
        system=SYSTEM_PROMPT,
        content=[{"type": "text", "text": prompt}],
        schema=StructuredExtraction,
        cache_key=["structure", PROMPT_VERSION, EFFORT, prompt],
        use_cache=use_cache,
        max_tokens=32000,
        stream=True,
        effort=EFFORT,
    )

    warnings: list[str] = []
    zones: list[Zone] = []
    for ez in extraction.zones:
        fields: dict[str, list[Fact]] = defaultdict(list)
        for ef in ez.facts:
            ids = [i for i in ef.source_ids if i in by_id or i in report_by_id or (i == "U1" and user_text)]
            if not ids:
                warnings.append(f"{ez.name}: dropped '{ef.field}={ef.value}' (no valid source cited)")
                continue
            evidence, source_texts = [], []
            for i in ids:
                if i in by_id:
                    t = by_id[i]
                    evidence.append(Evidence(source_id=i, file=t.file, page=t.page, quote=t.text))
                    source_texts.append(t.text)
                elif i in report_by_id:
                    plan, line = report_by_id[i]
                    evidence.append(Evidence(source_id=i, file=plan.file, page=plan.page, quote=line))
                    source_texts.append(line)
                else:
                    evidence.append(Evidence(source_id="U1", file=None, page=None, quote=user_text))
                    source_texts.append(user_text)
            if any(i in by_id for i in ids):
                provenance = "stated"
            elif any(i in report_by_id and i not in measured_ids for i in ids):
                provenance = "derived_from_drawing"
            elif any(i in measured_ids for i in ids):
                provenance = "measured_from_drawing"
            else:
                provenance = "user_provided"
            fields[ef.field].append(Fact(
                label=ef.label, value=ef.value, number=ef.number, unit=ef.unit,
                approximate=ef.approximate, measurement_basis=ef.measurement_basis,
                status="estimate" if ef.approximate else "extracted_unconfirmed",
                value_in_source=ef.field in NORMALISED_FIELDS or value_in_sources(ef.value, ef.number, source_texts),
                provenance=provenance, evidence=evidence, note=ef.note,
            ))

        conflicts = []
        for field, facts in fields.items():
            if field not in SINGLE_VALUE_FIELDS:
                continue
            # measured sizes are approximate: they never count as a conflict
            nums = [f for f in facts if f.number is not None and f.provenance != "measured_from_drawing"]
            if len({(f.number, f.unit) for f in nums}) > 1:
                for f in nums:
                    f.status = "conflicting"
                vals = ", ".join(
                    f"{f.value} {f.unit or ''} ({f.provenance}"
                    + (f", {f.evidence[0].file} p{f.evidence[0].page}" if f.evidence[0].page else "") + ")"
                    for f in nums)
                conflicts.append(f"{field}: different values stated: {vals}")

        missing = [k for k in KEY_FIELDS if k not in fields] if ez.kind in PLACE_KINDS else []
        zones.append(Zone(name=ez.name, kind=ez.kind, fields=dict(fields), missing=missing, conflicts=conflicts))
    return zones, warnings

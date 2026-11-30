"""Structuring: selected text passages -> parameters grouped per zone (hall / room / area).

The LLM only cites passage IDs (S1, S2, ...). Evidence (quote, file, page) is attached here
in code from our own text items, so a fact can never point at text that doesn't exist.
Then deterministic checks: value present in the cited passage, conflicts, missing key fields.
"""

from __future__ import annotations

import re
from collections import defaultdict

from . import llm
from .models import Evidence, Fact, ImageReport, StructuredExtraction, TextItem, Zone

PROMPT_VERSION = "structure-v4"

# Key criteria the matching engine needs; missing ones are listed per zone as unknown.
KEY_FIELDS = [
    "indoor_outdoor", "clear_length", "clear_width", "clear_activity_area", "clear_ceiling_height",
    "surface", "accessibility", "storage_support_spaces", "times_season",
]
PLACE_KINDS = {"hall", "room", "outdoor_area", "building"}
# Fields that should have one value per zone: different numbers here = conflict.
# Fields whose value is normalised by the model (indoor/outdoor, true/false), not quoted.
NORMALISED_FIELDS = {"indoor_outdoor", "water_access"}
SINGLE_VALUE_FIELDS = {"clear_length", "clear_width", "clear_activity_area", "clear_ceiling_height", "gross_area"}

SYSTEM_PROMPT = """\
You turn passages from Swedish municipal/venue documents into structured site parameters for \
a tool that matches sites to precision sports. Each passage has an ID (S1, S2, ...), page, and \
optional zone/category hints.

You may also get drawing reports (IDs R1, R2, ...) written by an image agent that read a floor \
plan. From a report use ONLY values tagged [read] or [measured]. Ignore anything tagged \
[estimated], [interpretation], [unknown] or [from_text] (those come from the passages anyway), \
and ignore its sport screening and questions. Cite the R ID for facts taken from a report.

Group the facts by ZONE (the place they describe):
- one zone per hall, room or outdoor area, named as in the document (e.g. "Hall A", "Hall B")
- facts about the whole facility (parking, lifts, toilets, servering, internet, ...) go in one \
zone of kind "whole_site", named after the facility or "Hela anläggningen"
- facts about several halls together (e.g. "Hall A och B ... med Hall C och D ... 4 000 kvm") \
go in a zone of kind "combined" named after the halls, e.g. "Hall A+B+C+D"
- a passage with no zone (e.g. a drawing label "LÄNGDMÅTT 42 M") may be put in a zone ONLY if \
another passage states the same value for that zone; then cite both IDs and note "drawing \
label matches <zone>". Otherwise put it in a zone of kind "unassigned" named "Ej tilldelad".
- Never mix values of different halls. Never copy a fact into several zones unless the passage \
explicitly says it applies to each of them.

Fields:
- indoor_outdoor: `value` must be exactly "indoor", "outdoor" or "both". Use it when a passage \
says so (inomhus/utomhus) or the zone is named as an indoor room type (hall, idrottshall, \
sporthall, gymnastiksal, lokal), or a report states the setting as [read].
- water_access: `value` "true"/"false", only if a passage states water/brygga/sjö access or its absence.
- current_use: who/what uses the place today, if stated.
- clear_length / clear_width: the longer side is length. "42x21 meter" -> length 42 m, width 21 m.
- clear_activity_area: floor/playing area of that zone (golvyta, spelyta). gross_area: BTA, \
total building/site area, combined areas. Always fill measurement_basis for areas and sizes.
- clear_ceiling_height: fri takhöjd / undertak height for the zone.
- surface: floor type (sviktande sportgolv, betong, konstgräs, ...).
- spectators: one fact per number (e.g. label "max capacity" 800 persons, label "fixed seats" 330).
- accessibility: lifts, ramps, accessible WC (handikapptoalett/RWC), step-free routes.
- storage_support_spaces: förråd, omklädningsrum, toaletter, kök, servering, mötesrum.
- entrances, loading_access (lastkaj, inlastning, lyftbord), rigging_load_capacity (takfästen), \
power_supply (uttag), lighting, sound_noise, ventilation, parking, public_transport, \
owner_operator, times_season, planning_status, location, other.
- One fact per value: split "42x21 meter (882 kvm), sviktande sportgolv" into length, width, \
area and surface, all citing the same ID.

Rules:
- Use ONLY information stated in the passages. No outside knowledge, no computing, no estimating.
- `value`: for a number, the number exactly as written ("9,9", "3 500", "42"). For text, a \
VERBATIM excerpt of ONE passage (e.g. "sviktande sportgolv", "Handikapptoalett finns"): no \
merging of passages, no abbreviating, no added words or punctuation. If a passage holds several \
numbers (e.g. lift "HxBxL: 2,3 x 1,1 x 2,1 ... 1075 kg / 14 Personer"), make one fact per number \
(height 2.3 m, width 1.1 m, depth 2.1 m, load 1075 kg, capacity 14 persons).
- `number`: the same number with a decimal point (9.9, 3500), or null for text values. \
`unit`: only for numbers (m, m2, kg, persons, A, ...); null for text values.
- approximate=true if the source says ca/cirka/ungefär/omkring.
- Every fact must cite at least one passage or report ID that states it.
- The user's description is context only (what they are interested in); never a source.
"""


def _render_passages(items: list[TextItem]) -> str:
    lines = []
    for t in items:
        hints = [f"page {t.page}"]
        if t.zone:
            hints.append(f"zone hint: {t.zone}")
        if t.category:
            hints.append(f"category: {t.category}")
        text = re.sub(r"\s+", " ", t.text.strip())
        lines.append(f"[{t.source_id}] ({', '.join(hints)}) {text}")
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


def structure_document(
    items: list[TextItem],
    user_text: str | None,
    file: str,
    reports: list[ImageReport] | None = None,
    use_cache: bool = True,
) -> tuple[list[Zone], list[str]]:
    """Returns (zones, warnings). `reports`: Image Parsing Agent output for this document's plans."""
    reports = reports or []
    if not items and not reports:
        return [], []
    by_id = {t.source_id: t for t in items}
    report_by_id = {f"R{n}": r for n, r in enumerate(reports, start=1)}
    passages = _render_passages(items)
    prompt = f"Document: {file}\n\n<passages>\n{passages}\n</passages>"
    for rid, r in report_by_id.items():
        prompt += f"\n\n<drawing_report id=\"{rid}\" page=\"{r.page}\">\n{r.report}\n</drawing_report>"
    if user_text:
        prompt += f"\n\n<user_description>\n{user_text}\n</user_description>"

    extraction = llm.parse(
        label=f"{file} structure",
        system=SYSTEM_PROMPT,
        content=[{"type": "text", "text": prompt}],
        schema=StructuredExtraction,
        cache_key=["structure", PROMPT_VERSION, file, prompt],
        use_cache=use_cache,
        max_tokens=32000,
        stream=True,
    )

    warnings: list[str] = []
    zones: list[Zone] = []
    for ez in extraction.zones:
        fields: dict[str, list[Fact]] = defaultdict(list)
        for ef in ez.facts:
            ids = [i for i in ef.source_ids if i in by_id or i in report_by_id]
            if not ids:
                warnings.append(f"{file} / {ez.name}: dropped '{ef.field}={ef.value}' (no valid source cited)")
                continue
            evidence, source_texts = [], []
            for i in ids:
                if i in by_id:
                    t = by_id[i]
                    evidence.append(Evidence(source_id=i, file=t.file, page=t.page, quote=t.text))
                    source_texts.append(t.text)
                else:
                    r = report_by_id[i]
                    evidence.append(Evidence(source_id=i, file=r.file, page=r.page,
                                             quote=f"drawing report for {r.image_id}"))
                    source_texts.append(r.report)
            in_source = (
                ef.field in NORMALISED_FIELDS
                or value_in_sources(ef.value, ef.number, source_texts)
            )
            fields[ef.field].append(Fact(
                label=ef.label, value=ef.value, number=ef.number, unit=ef.unit,
                approximate=ef.approximate, measurement_basis=ef.measurement_basis,
                status="estimate" if ef.approximate else "extracted_unconfirmed",
                value_in_source=in_source,
                provenance="stated" if any(i in by_id for i in ids) else "derived_from_drawing",
                evidence=evidence, note=ef.note,
            ))

        conflicts = []
        for field, facts in fields.items():
            if field not in SINGLE_VALUE_FIELDS:
                continue
            groups: dict[str, list[Fact]] = defaultdict(list)
            for f in facts:
                if f.number is not None:
                    groups[f.label.casefold().strip()].append(f)
            for label, group in groups.items():
                if len({(f.number, f.unit) for f in group}) > 1:
                    for f in group:
                        f.status = "conflicting"
                    vals = ", ".join(f"{f.value} {f.unit or ''} ({f.evidence[0].file} p{f.evidence[0].page})".strip()
                                     for f in group)
                    conflicts.append(f"{field} / {label}: different values stated: {vals}")

        missing = [k for k in KEY_FIELDS if k not in fields] if ez.kind in PLACE_KINDS else []
        zones.append(Zone(name=ez.name, kind=ez.kind, fields=dict(fields), missing=missing, conflicts=conflicts))
    return zones, warnings

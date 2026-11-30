"""Simple output: only the important info per area, no sources/evidence/base64.

The full ParsedBundle (with sources) is still written separately for traceability.
"""

from __future__ import annotations

from pathlib import Path

from .models import Fact, ParsedBundle

AREA_FIELDS = {"clear_activity_area", "gross_area"}


def _fmt(f: Fact, field: str) -> str:
    v = f"{'ca ' if f.approximate else ''}{f.value}{' ' + f.unit if f.unit else ''}"
    if field in AREA_FIELDS and f.measurement_basis:
        v += f" ({f.measurement_basis})"
    if f.status == "conflicting":
        v += " [CONFLICTING]"
    return v


def simple_output(bundle: ParsedBundle, image_dir: Path | None = None) -> dict:
    areas = []
    for z in bundle.zones:
        params: dict[str, str | list[str]] = {}
        for field, facts in z.fields.items():
            if len(facts) == 1:
                params[field] = _fmt(facts[0], field)
            else:
                params[field] = [f"{f.label}: {_fmt(f, field)}" for f in facts]
        area = {"name": z.name, "type": z.kind, "parameters": params}
        if z.missing:
            area["unknown"] = z.missing
        if z.conflicts:
            area["conflicts"] = z.conflicts
        areas.append(area)

    plans = []
    for r in bundle.image_reports:
        plan = {"image_id": r.image_id, "file": r.file, "page": r.page, "type": r.image_type}
        if image_dir:
            plan["image_file"] = str(image_dir / f"{r.image_id}.png")
        plan["report"] = r.report.splitlines()
        plans.append(plan)

    out = {
        "documents": [{"file": d.file, "pages": d.pages} for d in bundle.docs],
        "user_description": next((t.text for t in bundle.text if t.source == "user"), None),
        "areas": areas,
        "plans": plans,
    }
    if bundle.warnings:
        out["warnings"] = bundle.warnings
    return out

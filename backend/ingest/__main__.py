"""CLI (same output as POST /api/chat):

    uv run python -m backend.ingest data/raw/Faktablad-Hall-A-och-B.pdf \
        --text "Vi funderar på Hall B" --out out/fyrishov.json [--save-images out/img] [--analyze]
"""

from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path

from backend.chat_service import run


def _print_value(name: str, cv) -> None:
    if cv.value is None:
        return
    extra = ", ".join(x for x in (cv.provenance, cv.note) if x)
    print(f"  {name:20} {json.dumps(cv.value, ensure_ascii=False)}  ({extra})")


def main() -> None:
    ap = argparse.ArgumentParser(prog="backend.ingest")
    ap.add_argument("files", nargs="*", type=Path, help="PDF/PNG/JPG files (optional with --text)")
    ap.add_argument("--text", default=None, help="free-text description from the user")
    ap.add_argument("--location", default=None, help="Google Maps link or 'lat, lon'")
    ap.add_argument("--url", action="append", default=[], help="web page about the site (repeatable)")
    ap.add_argument("--out", type=Path, default=None, help="write the response JSON here")
    ap.add_argument("--analyze", action="store_true", help="also run the venue analysis per site")
    ap.add_argument("--no-llm", action="store_true", help="offline: keyword filter only, no site cards")
    ap.add_argument("--no-cache", action="store_true")
    ap.add_argument("--save-images", type=Path, default=None, help="dump kept plan images as PNG")
    ap.add_argument("--debug", action="store_true", help="also write <out>.debug.json with all sources")
    args = ap.parse_args()

    bundle, response = run(args.files, args.text, args.location, analyze=args.analyze,
                           use_llm=not args.no_llm, use_cache=not args.no_cache, urls=args.url)

    for d in bundle.docs:
        print(f"{d.file}: {d.pages} pages, kinds={d.page_kinds}")
    print(f"plans kept: {len(bundle.images)}  images dropped: {len(bundle.dropped_images)}")
    for card in response.sites + ([response.facility] if response.facility else []):
        print(f"\n== {card.name} ({card.kind}) ==")
        for name in ["setting", "ceiling_height_m", "dimensions_m", "reported_area_m2", "usable_area_m2",
                     "clear_rectangle_m", "max_clear_length_m", "water_access", "obstacles", "surface",
                     "alterations", "parking", "available_hours", "existing_users", "sport_candidate"]:
            _print_value(name, getattr(card, name))
        for group, items in card.details.items():
            print(f"  {group:20} {len(items)} item(s)")
        if card.missing:
            print(f"  MISSING: {', '.join(card.missing)}")
        for c in card.conflicts:
            print(f"  CONFLICT: {c}")
    for name, result in response.analyses.items():
        print(f"\n== analysis: {name} ==")
        for s in result.sports:
            print(f"  {s.sport_name}: {s.verdict}")
    for plan in response.plans:
        where = f"{plan.file} p{plan.page}" if plan.page else plan.file
        print(f"\nplan {where} ({plan.image_type}): " + ", ".join(
            f"{sp.name}{' [sport]' if sp.sport_candidate else ''}" for sp in plan.spaces))
    for d in bundle.dropped_images:
        print(f"  not a plan: {d.image_id} ({d.reason})")
    if response.location:
        loc = response.location
        print(f"\nlocation: {loc.kind} lat={loc.lat} lon={loc.lon}" + (f" ({loc.note})" if loc.note else ""))
    for w in response.warnings:
        print(f"WARNING: {w}")
    if bundle.timings_s:
        print("timings (s): " + ", ".join(f"{k}={v}" for k, v in bundle.timings_s.items()))

    if args.save_images:
        args.save_images.mkdir(parents=True, exist_ok=True)
        for img in bundle.images:
            (args.save_images / f"{img.image_id}.png").write_bytes(base64.standard_b64decode(img.data_b64))
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(response.model_dump_json(indent=2))
        print(f"\nwrote {args.out}")
        if args.debug:
            debug = bundle.model_dump(mode="json")
            for img in debug["images"]:
                img["data_b64"] = f"<{len(img['data_b64'])} chars base64>"
            debug_path = args.out.with_suffix(".debug.json")
            debug_path.write_text(json.dumps(debug, indent=2, ensure_ascii=False))
            print(f"wrote {debug_path}")


if __name__ == "__main__":
    main()

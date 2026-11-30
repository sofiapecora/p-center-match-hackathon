"""CLI:  uv run python -m centerp_match.ingest data/raw/fyrishov.pdf plan.png \
            --text "Vi vill bygga om Hall B" --out out/parsed.json [--no-llm] [--save-images out/img]
"""

from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path

from .pipeline import parse_inputs
from .summary import simple_output


def main() -> None:
    ap = argparse.ArgumentParser(prog="centerp_match.ingest")
    ap.add_argument("files", nargs="+", type=Path)
    ap.add_argument("--text", default=None, help="free-text description from the user")
    ap.add_argument("--out", type=Path, default=None, help="write the simple JSON here (full details go to <name>.full.json)")
    ap.add_argument("--no-llm", action="store_true", help="skip image selection, keep all images")
    ap.add_argument("--no-cache", action="store_true")
    ap.add_argument("--save-images", type=Path, default=None, help="dump selected images as PNG")
    args = ap.parse_args()

    bundle = parse_inputs(args.files, args.text, use_llm=not args.no_llm, use_cache=not args.no_cache)

    for d in bundle.docs:
        print(f"{d.file}: {d.pages} pages, kinds={d.page_kinds}")
    print(f"text items: {len(bundle.text)}  "
          f"images selected: {len(bundle.images)}  dropped: {len(bundle.dropped_images)}")
    for z in bundle.zones:
        print(f"\n== {z.name} ({z.kind}) ==")
        for field, facts in z.fields.items():
            for f in facts:
                pages = ",".join(sorted({f"p{e.page}" for e in f.evidence}))
                flags = ("" if f.value_in_source else "  [value not found in source!]") + (
                    f"  [{f.status}]" if f.status != "extracted_unconfirmed" else "")
                basis = f"  ({f.measurement_basis})" if f.measurement_basis else ""
                print(f"  {field:24} {f.label}: {f.value} {f.unit or ''}{basis}  <- {pages}{flags}")
        if z.missing:
            print(f"  missing: {', '.join(z.missing)}")
        for c in z.conflicts:
            print(f"  CONFLICT: {c}")
    print()
    for img in bundle.images:
        print(f"  kept {img.image_id}: {img.selection.reason if img.selection else 'not screened'}")
    for d in bundle.dropped_images:
        print(f"  dropped {d.image_id}: {d.reason}")
    for w in bundle.warnings:
        print(f"  WARNING: {w}")

    if args.save_images:
        args.save_images.mkdir(parents=True, exist_ok=True)
        for img in bundle.images:
            (args.save_images / f"{img.image_id}.png").write_bytes(base64.standard_b64decode(img.data_b64))
    for r in bundle.image_reports:
        print(f"  image parsing agent report for {r.image_id}: {len(r.report.splitlines())} lines")

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        simple = simple_output(bundle, args.save_images)
        args.out.write_text(json.dumps(simple, indent=2, ensure_ascii=False))
        full_path = args.out.with_suffix(".full.json")
        full_path.write_text(bundle.model_dump_json(indent=2))
        written = [str(args.out), str(full_path)]
        for r in bundle.image_reports:      # reports are also easiest to read as .txt
            txt = args.out.with_name(f"{args.out.stem}.{r.image_id}.report.txt")
            txt.write_text(r.report + "\n")
            written.append(str(txt))
        print("wrote:\n  " + "\n  ".join(written))

if __name__ == "__main__":
    main()

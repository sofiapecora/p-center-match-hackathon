"""Orchestration: inputs -> ParsedBundle(text[], images₂[])."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .extract import IMAGE_SUFFIXES, extract_image_file, extract_pdf
from .models import DroppedImage, ImageItem, ParsedBundle, TextItem
from .text_filter import select_text_regex

MAX_WORKERS = 8


def parse_inputs(
    paths: list[Path],
    user_text: str | None = None,
    use_llm: bool = True,
    use_cache: bool = True,
) -> ParsedBundle:
    bundle = ParsedBundle()

    # ---- 1. split every input into page texts and images₁ ----------------------
    if user_text and user_text.strip():
        bundle.text.append(TextItem(source="user", text=user_text.strip(), method="user"))

    pages: list[TextItem] = []                     # full page texts (not kept in the output)
    images1: list[ImageItem] = []
    for p in map(Path, paths):
        suffix = p.suffix.lower()
        if suffix == ".pdf":
            info, texts, imgs = extract_pdf(p)
            bundle.docs.append(info)
            pages.extend(texts)
            images1.extend(imgs)
            for pno, kind in info.page_kinds.items():
                if kind == "scanned":
                    bundle.warnings.append(
                        f"{p.name} p{pno}: scanned page without a text layer; its text is not extracted"
                    )
        elif suffix in IMAGE_SUFFIXES:
            images1.append(extract_image_file(p))
        else:
            bundle.warnings.append(f"{p.name}: unsupported file type, skipped")

    page_text = {(t.file, t.page): t.text for t in pages}

    # ---- no LLM: regex text filter, images pass through unselected --------------
    if not use_llm:
        for t in pages:
            bundle.text.extend(select_text_regex(t.text, t.file, t.page))
        for n, t in enumerate((t for t in bundle.text if t.source == "pdf_text"), start=1):
            t.source_id = f"S{n}"
        bundle.warnings.append("use_llm=False: no structuring into zones")
        bundle.images = images1
        if images1:
            bundle.warnings.append(f"use_llm=False: {len(images1)} image(s) passed through unselected")
        return bundle

    # ---- 2. text: keep only important passages ----------------------------------
    # ---- 3. images: keep only plans/drawings -------------------------------------
    from .llm import LLMError
    from .text_filter import select_text_llm
    from .vision import select_image

    def text_job(t: TextItem):
        try:
            items, rejected = select_text_llm(t.text, t.file, t.page, use_cache=use_cache)
            return t, items, rejected, None
        except LLMError as e:
            return t, None, 0, str(e)

    def image_job(item: ImageItem):
        ctx = page_text.get((item.file, item.page), "") if item.page else ""
        try:
            return item, select_image(item, ctx, use_cache=use_cache), None
        except LLMError as e:
            return item, None, str(e)

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        text_futures = [pool.submit(text_job, t) for t in pages]
        image_futures = [pool.submit(image_job, i) for i in images1]
        text_results = [f.result() for f in text_futures]
        image_results = [f.result() for f in image_futures]

    for page, items, rejected, err in text_results:
        if err is not None:
            # Fail safe: fall back to the regex filter so the page isn't lost.
            bundle.warnings.append(f"text selection failed, used regex filter instead: {err}")
            bundle.text.extend(select_text_regex(page.text, page.file, page.page))
            continue
        bundle.text.extend(items)
        if rejected:
            bundle.warnings.append(
                f"{page.file} p{page.page}: {rejected} quote(s) from the model were not found "
                "verbatim in the page text and were discarded"
            )

    for item, selection, err in image_results:
        if err is not None:
            # Fail open: keep the image so a human can still look at it.
            bundle.warnings.append(f"image selection failed, image kept: {err}")
            bundle.images.append(item)
            continue
        item.selection = selection
        if selection.relevant:
            bundle.images.append(item)
        else:
            bundle.dropped_images.append(
                DroppedImage(image_id=item.image_id, file=item.file, page=item.page, reason=selection.reason)
            )

    # ---- 4. structure: passages -> parameters per zone (one call per document) ---
    # ---- 5. image parsing agent: one report per kept plan/drawing ----------------
    from .floorplan import parse_plan_image
    from .structure import structure_document

    pdf_items = [t for t in bundle.text if t.source == "pdf_text"]
    for n, t in enumerate(pdf_items, start=1):
        t.source_id = f"S{n}"
    files = list(dict.fromkeys(t.file for t in pdf_items))

    def structure_job(file: str):
        try:
            return structure_document(
                [t for t in pdf_items if t.file == file], user_text, file, use_cache=use_cache
            ), None
        except LLMError as e:
            return ([], []), str(e)

    def image_context(item: ImageItem) -> str:
        parts = []
        if user_text:
            parts.append(f"User description: {user_text}")
        if item.page and (item.file, item.page) in page_text:
            parts.append(f"Text on PDF page {item.page}:\n{page_text[(item.file, item.page)]}")
        others = [t for t in pdf_items if t.file == item.file and t.page != item.page]
        if others:
            parts.append("Important passages from other pages of the document:\n" + "\n".join(
                f"- (p{t.page}) {' '.join(t.text.split())}" for t in others))
        return "\n\n".join(parts)

    def report_job(item: ImageItem):
        try:
            return parse_plan_image(item, image_context(item), use_cache=use_cache), None
        except LLMError as e:
            return None, str(e)

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        structure_futures = [pool.submit(structure_job, f) for f in files]
        report_futures = [pool.submit(report_job, i) for i in bundle.images]
        for fut in structure_futures:
            (zones, warns), err = fut.result()
            if err is not None:
                bundle.warnings.append(f"structuring failed, no zones for this document: {err}")
                continue
            bundle.zones.extend(zones)
            bundle.warnings.extend(warns)
        for fut in report_futures:
            report, err = fut.result()
            if err is not None:
                bundle.warnings.append(f"image parsing agent failed: {err}")
            else:
                bundle.image_reports.append(report)

    return bundle

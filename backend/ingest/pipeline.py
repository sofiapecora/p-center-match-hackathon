"""Orchestration: inputs -> ParsedBundle(text[], images₂[])."""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

from .extract import extract_image_bytes, extract_pdf_bytes, sha256_bytes
from .models import DocInfo, DroppedImage, ImageItem, ParsedBundle, TextItem
from .text_filter import select_text_regex

MAX_WORKERS = 8


WEB_CHUNK_CHARS = 3500      # web text is split into "pages" of about this size


@dataclass
class InputFile:
    """An input: name (used for type detection and provenance) + raw bytes.
    For a web page, `web_text` holds the page's extracted text and `data` is empty."""

    name: str
    data: bytes
    web_text: str | None = None


def _web_pages(name: str, text: str) -> list[TextItem]:
    pages, buf = [], ""
    for line in text.splitlines():
        if buf and len(buf) + len(line) > WEB_CHUNK_CHARS:
            pages.append(buf)
            buf = ""
        buf += line + "\n"
    if buf.strip():
        pages.append(buf)
    return [TextItem(source="pdf_text", text=t.strip(), file=name, page=n) for n, t in enumerate(pages, start=1)]


def _is_pdf(f: InputFile) -> bool:
    return f.data[:5] == b"%PDF-" or f.name.lower().endswith(".pdf")


def parse_inputs(
    paths: list[Path | InputFile],
    user_text: str | None = None,
    use_llm: bool = True,
    use_cache: bool = True,
) -> ParsedBundle:
    bundle = ParsedBundle()
    t0 = time.perf_counter()

    def lap(stage: str) -> None:
        nonlocal t0
        now = time.perf_counter()
        bundle.timings_s[stage] = round(now - t0, 1)
        t0 = now

    # ---- 1. split every input into page texts and images₁ ----------------------
    if user_text and user_text.strip():
        bundle.text.append(TextItem(source="user", text=user_text.strip(), method="user"))

    pages: list[TextItem] = []                     # full page texts (not kept in the output)
    images1: list[ImageItem] = []
    for raw in paths:
        f = raw if isinstance(raw, InputFile) else InputFile(Path(raw).name, Path(raw).read_bytes())
        if f.web_text is not None:                      # a web page: its text, chunked like PDF pages
            texts = _web_pages(f.name, f.web_text)
            bundle.docs.append(DocInfo(file=f.name, sha256=sha256_bytes(f.web_text.encode()), pages=len(texts),
                                       page_kinds={t.page: "text" for t in texts}))
            pages.extend(texts)
        elif _is_pdf(f):
            info, texts, imgs = extract_pdf_bytes(f.name, f.data)
            bundle.docs.append(info)
            pages.extend(texts)
            images1.extend(imgs)      # drawing/scanned/photo pages + larger embedded images
            for pno, kind in info.page_kinds.items():
                if kind == "scanned":
                    bundle.warnings.append(
                        f"{f.name} p{pno}: scanned page without a text layer; its text is not extracted"
                    )
        else:
            try:
                images1.append(extract_image_bytes(f.name, f.data))   # a plan given as its own file
            except Exception:
                bundle.warnings.append(f"{f.name}: not a PDF, PNG or JPG, skipped")

    page_text = {(t.file, t.page): t.text for t in pages}
    lap("extract")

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
    # ---- 3. images: is it a plan? -> read its spaces (one call per image) ---------
    from .llm import LLMError
    from .plan_reader import read_and_measure
    from .text_filter import has_candidates, select_text_llm

    def text_job(t: TextItem):
        if not has_candidates(t.text):        # no numbers/units, no site keywords -> no LLM call
            return t, [], 0, None
        try:
            items, rejected = select_text_llm(t.text, t.file, t.page, use_cache=use_cache)
            return t, items, rejected, None
        except LLMError as e:
            return t, None, 0, str(e)

    def image_job(item: ImageItem):
        ctx = page_text.get((item.file, item.page), "") if item.page else ""
        try:
            return item, read_and_measure(item, ctx, use_cache=use_cache), None
        except LLMError as e:
            return item, None, str(e)

    # text pages and images are independent: all in parallel
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        text_futures = [pool.submit(text_job, t) for t in pages]
        image_futures = [pool.submit(image_job, i) for i in images1]
        text_results = [f.result() for f in text_futures]
        image_results = [f.result() for f in image_futures]
    lap("text_and_plans")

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

    for item, plan, err in image_results:
        if err is not None:
            bundle.warnings.append(f"plan reading failed, image skipped: {err}")
            continue
        item.reading = plan.reading
        if plan.reading.is_plan:
            bundle.images.append(item)
            bundle.plans.append(plan)
            if plan.scale_check:
                bundle.warnings.append(f"{item.image_id}: {plan.scale_check}")
            bundle.warnings.extend(f"{item.image_id}: {r} (ignored)" for r in plan.rejected)
            if plan.low_resolution:
                bundle.warnings.append(f"{item.image_id}: low-resolution image; printed values such as "
                                       "ceiling heights may be misread - check them or upload a sharper plan")
        else:
            bundle.dropped_images.append(
                DroppedImage(image_id=item.image_id, file=item.file, page=item.page, reason=plan.reading.reason)
            )

    # ---- 4. structure: passages + plan spaces + user text -> parameters per zone ----
    from .structure import structure_all

    pdf_items = [t for t in bundle.text if t.source == "pdf_text"]
    for n, t in enumerate(pdf_items, start=1):
        t.source_id = f"S{n}"

    # one structuring call for everything: all documents, plans and the user's text
    try:
        zones, warns = structure_all(pdf_items, bundle.plans, user_text, use_cache=use_cache)
        bundle.zones.extend(zones)
        bundle.warnings.extend(warns)
    except LLMError as e:
        bundle.warnings.append(f"structuring failed, no site cards: {e}")
    lap("structure")

    return bundle

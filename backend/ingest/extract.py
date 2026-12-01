"""Deterministic step: PDF / image files -> text₁[] and images₁[] (no LLM)."""

from __future__ import annotations

import base64
import hashlib
import io
from pathlib import Path

import pymupdf
from PIL import Image

from .models import DocInfo, ImageItem, PageKind, TextItem

IMAGE_FORMATS = {"PNG", "JPEG"}      # accepted standalone image files
RENDER_DPI = 150
DRAWING_DPI = 200          # plans: small labels need more pixels
MAX_SIDE_PX = 1568          # vision works at this size; larger only costs time (tested: 42 s -> 7 s, same accuracy)
MIN_EMBEDDED_PX = 200       # ignore icons/logos smaller than this on either side


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def classify_page(page: pymupdf.Page) -> PageKind:
    """Cheap heuristic from text amount, image coverage and vector-path count."""
    chars = len(page.get_text("text").strip())
    page_area = abs(page.rect) or 1.0
    img_area = 0.0
    for info in page.get_image_info():
        r = pymupdf.Rect(info["bbox"]) & page.rect
        img_area += abs(r)
    img_cov = min(img_area / page_area, 1.0)
    n_paths = len(page.get_drawings())

    if chars < 50 and img_cov > 0.6:
        return "scanned"
    if n_paths > 300 or (n_paths > 80 and chars < 1500):
        return "drawing"
    if img_cov > 0.5 and chars < 300:
        return "photo"
    if img_cov > 0.15 or n_paths > 80:
        return "mixed"
    return "text"


def _to_png_item(img: Image.Image, **kw) -> ImageItem:
    if max(img.size) > MAX_SIDE_PX:
        img = img.copy()
        img.thumbnail((MAX_SIDE_PX, MAX_SIDE_PX))
    if img.mode not in ("RGB", "L"):
        img = img.convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    data = buf.getvalue()
    return ImageItem(
        media_type="image/png",
        width=img.width,
        height=img.height,
        sha256=sha256_bytes(data),
        data_b64=base64.standard_b64encode(data).decode("ascii"),
        **kw,
    )


def extract_pdf(path: Path, dpi: int = RENDER_DPI) -> tuple[DocInfo, list[TextItem], list[ImageItem]]:
    return extract_pdf_bytes(path.name, path.read_bytes(), dpi)


def extract_pdf_bytes(
    name: str, raw: bytes, dpi: int = RENDER_DPI, render_images: bool = True
) -> tuple[DocInfo, list[TextItem], list[ImageItem]]:
    """render_images=False: text + page classification only (no rendering, much faster)."""
    doc = pymupdf.open(stream=raw, filetype="pdf")
    stem = Path(name).stem
    texts: list[TextItem] = []
    images: list[ImageItem] = []
    page_kinds: dict[int, PageKind] = {}
    seen_xrefs: set[int] = set()

    for i, page in enumerate(doc):
        pno = i + 1
        kind = classify_page(page)
        page_kinds[pno] = kind

        page_text = page.get_text("text").strip()
        if page_text:
            texts.append(TextItem(source="pdf_text", text=page_text, file=name, page=pno))

        if not render_images:
            continue
        if kind != "text":
            # Whole page goes to vision: drawings, scans, photos, mixed layouts.
            pix = page.get_pixmap(dpi=DRAWING_DPI if kind == "drawing" else dpi)
            img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
            images.append(_to_png_item(
                img, image_id=f"{stem}-p{pno}", file=name, page=pno,
                origin="page_render", page_kind=kind,
            ))
            continue

        # Text page: still pick up meaningful embedded images (photos, plan snippets).
        for n, info in enumerate(page.get_images(full=True)):
            xref = info[0]
            if xref in seen_xrefs:      # logos repeated on every page
                continue
            seen_xrefs.add(xref)
            try:
                pix = pymupdf.Pixmap(doc, xref)
                if pix.n - pix.alpha >= 4:          # CMYK -> RGB
                    pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
                if pix.width < MIN_EMBEDDED_PX or pix.height < MIN_EMBEDDED_PX:
                    continue
                img = Image.open(io.BytesIO(pix.tobytes("png")))
            except Exception:  # broken/odd image streams are not worth failing on
                continue
            images.append(_to_png_item(
                img, image_id=f"{stem}-p{pno}-img{n + 1}", file=name, page=pno,
                origin="embedded", page_kind=kind,
            ))

    info = DocInfo(file=name, sha256=sha256_bytes(raw), pages=doc.page_count, page_kinds=page_kinds)
    doc.close()
    return info, texts, images


def extract_image_file(path: Path) -> ImageItem:
    return extract_image_bytes(path.name, path.read_bytes())


def extract_image_bytes(name: str, raw: bytes) -> ImageItem:
    img = Image.open(io.BytesIO(raw))
    if img.format not in IMAGE_FORMATS:
        raise ValueError(f"{name}: unsupported image format {img.format}")
    img.load()
    return _to_png_item(img, image_id=Path(name).stem, file=name, page=None, origin="image_file")

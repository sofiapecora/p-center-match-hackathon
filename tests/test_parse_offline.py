"""Offline tests for the parsing stage (no API key needed)."""

from pathlib import Path

import pymupdf
import pytest
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

from backend.ingest import parse_inputs
from backend.ingest.extract import extract_pdf


@pytest.fixture
def site_pdf(tmp_path: Path) -> Path:
    """Page 1: text. Page 2: a 'drawing' with many vector lines and short labels."""
    p = tmp_path / "site_a.pdf"
    c = canvas.Canvas(str(p), pagesize=A4)
    c.drawString(50, 800, "Lokal A - ombyggnad. Yta 1 200 m² inklusive förråd och omklädning.")
    c.drawString(50, 780, "Invändiga mått 40 x 30 m. Takhöjd 5 m. Golv: plant betonggolv.")
    c.showPage()
    for i in range(120):
        c.line(50 + i * 4, 100, 50 + i * 4, 700)
    c.drawString(200, 720, "Hall 40 x 30 m")
    c.showPage()
    c.save()
    return p


def test_extract_splits_text_and_images(site_pdf: Path):
    info, texts, images = extract_pdf(site_pdf)
    assert info.pages == 2
    assert info.page_kinds[1] == "text"
    assert info.page_kinds[2] == "drawing"
    assert texts[0].page == 1 and "Takhöjd 5 m" in texts[0].text
    # only the drawing page is rendered for vision
    assert [i.page for i in images] == [2]
    assert images[0].origin == "page_render" and images[0].data_b64


def test_scanned_pdf_goes_to_images(site_pdf: Path, tmp_path: Path):
    src = pymupdf.open(site_pdf)
    out = pymupdf.open()
    for page in src:
        pix = page.get_pixmap(dpi=100)
        new = out.new_page(width=page.rect.width, height=page.rect.height)
        new.insert_image(new.rect, pixmap=pix)
    scanned = tmp_path / "site_a_scanned.pdf"
    out.save(scanned)

    info, texts, images = extract_pdf(scanned)
    assert info.page_kinds == {1: "scanned", 2: "scanned"}
    assert texts == []
    assert len(images) == 2


def test_no_llm_mode(site_pdf: Path):
    b = parse_inputs([site_pdf], user_text="Vi vill bygga om lokalen.", use_llm=False)
    assert b.text[0].source == "user"
    assert any(t.source == "pdf_text" for t in b.text)
    assert len(b.images) == 1       # the drawing page, unread (no LLM)
    assert b.warnings



def test_regex_text_filter_keeps_facts_only():
    from backend.ingest.text_filter import select_text_regex

    page = "Välkommen till vår fina arena!\nHall B: 42x21 meter (882 kvm), sviktande sportgolv.\nHall B: fri takhöjd 9,9 meter.\nKontakta oss gärna."
    kept = [t.text for t in select_text_regex(page, "f.pdf", 1)]
    assert kept == ["Hall B: 42x21 meter (882 kvm), sviktande sportgolv.", "Hall B: fri takhöjd 9,9 meter."]


def test_quote_verification():
    from backend.ingest.text_filter import quote_in_page

    page = "Golvyta\nHall B: 42x21 meter (882 kvm), sviktande\nsportgolv.\nYta 1 200 m²"
    assert quote_in_page("Hall B: 42x21 meter (882 kvm), sviktande sportgolv.", page)
    assert quote_in_page("Yta 1 200 m²", page)
    assert not quote_in_page("Hall B: 45x25 meter", page)


def test_value_in_sources():
    from backend.ingest.structure import value_in_sources

    src = ["Hall B: 42x21 meter (882 kvm), sviktande sportgolv.", "Hall A – max 3 500 personer."]
    assert value_in_sources("42", 42.0, src)
    assert value_in_sources("3 500", 3500.0, src)
    assert value_in_sources("sviktande sportgolv", None, src)
    assert not value_in_sources("45", 45.0, src)
    assert value_in_sources("9,9", 9.9, ["fri takhöjd 9,9 meter"])

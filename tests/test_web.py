"""Website input tests (offline: a fake transport instead of real websites)."""

import io

import httpx
import pytest
from PIL import Image
from reportlab.pdfgen import canvas

from backend import web
from backend.ingest.pipeline import parse_inputs

PAGE = """<html><head><title>Hall B | Fyrishov</title><script>var x = 1;</script></head><body>
<header><nav><a href="/">Hem</a><a href="/idrott">Idrott</a></nav></header>
<main><h1>Hall B</h1>
<p>Hall B har sviktande sportgolv, 42x21 meter (882 kvm).</p>
<table><tr><td>Fri takhöjd</td><td>9,9 meter</td></tr></table>
<a href="/files/Faktablad-Hall-A-och-B.pdf">Faktablad Hall A och B</a>
<a href="/files/meny.pdf">Restaurangmeny</a>
<img src="/img/planritning.webp" alt="Planritning hall B">
<img src="/img/logo.png" alt="Logo">
</main><footer>Kontakt: info@example.org</footer></body></html>"""


def _pdf() -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(50, 800, "Faktablad: Hall B 42x21 meter")
    c.save()
    return buf.getvalue()


def _webp() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (300, 300), "white").save(buf, format="WEBP")
    return buf.getvalue()


def _handler(request: httpx.Request) -> httpx.Response:
    path = request.url.path
    if path == "/hall-b":
        return httpx.Response(200, headers={"content-type": "text/html; charset=utf-8"}, content=PAGE.encode())
    if path == "/old":
        return httpx.Response(301, headers={"location": "/hall-b"})
    if path == "/to-internal":
        return httpx.Response(302, headers={"location": "http://127.0.0.1/admin"})
    if path.endswith(".pdf"):
        return httpx.Response(200, headers={"content-type": "application/pdf"}, content=_pdf())
    if path.endswith(".webp"):
        return httpx.Response(200, headers={"content-type": "image/webp"}, content=_webp())
    return httpx.Response(404)


@pytest.fixture
def client(monkeypatch):
    real = web.socket.getaddrinfo

    def fake_dns(host, *a, **k):              # example.org -> a public address, without the network
        return [(0, 0, 0, "", ("93.184.216.34", 0))] if host == "example.org" else real(host, *a, **k)

    monkeypatch.setattr(web.socket, "getaddrinfo", fake_dns)
    return httpx.Client(transport=httpx.MockTransport(_handler))


def test_html_to_text_skips_menus_and_scripts():
    title, text, links, images = web.html_to_text(PAGE)
    assert title == "Hall B | Fyrishov"
    assert "42x21 meter (882 kvm)" in text and "Fri takhöjd | 9,9 meter" in text
    assert "Idrott" not in text and "var x" not in text and "Kontakt" not in text   # nav, script, footer


def test_pick_links_keeps_factsheets_and_plans_only():
    _, _, links, images = web.html_to_text(PAGE)
    pdfs, imgs = web.pick_links("https://example.org/hall-b", links, images)
    assert pdfs == ["https://example.org/files/Faktablad-Hall-A-och-B.pdf"]          # not the menu
    assert imgs == ["https://example.org/img/planritning.webp"]                       # not the logo


def test_fetch_page_with_linked_pdf_and_plan(client):
    r = web.fetch_url("https://example.org/old", client)                              # follows the redirect
    names = [f.name for f in r.files]
    assert names == ["example.org/hall-b", "example.org/files/Faktablad-Hall-A-och-B.pdf",
                     "example.org/img/planritning.webp"]
    page, pdf, plan = r.files
    assert "9,9 meter" in page.web_text and page.data == b""
    assert pdf.data[:5] == b"%PDF-"
    assert plan.data[:8] == b"\x89PNG\r\n\x1a\n"                                      # WebP converted to PNG


def test_internal_addresses_are_refused(client):
    assert "not allowed" in web.fetch_url("http://127.0.0.1/admin", client).warnings[0]
    assert "not allowed" in web.fetch_url("https://example.org/to-internal", client).warnings[0]  # via redirect
    assert "only http(s)" in web.fetch_url("file:///etc/passwd", client).warnings[0]


def test_web_text_goes_through_the_pipeline(client):
    files = web.fetch_url("https://example.org/hall-b", client).files
    bundle = parse_inputs(files, None, use_llm=False)
    assert [d.file for d in bundle.docs] == ["example.org/hall-b", "example.org/files/Faktablad-Hall-A-och-B.pdf"]
    kept = [t.text for t in bundle.text if t.file == "example.org/hall-b"]
    assert any("42x21 meter" in t for t in kept)                                     # keyword filter keeps facts



def test_web_fetch_endpoint(client, monkeypatch):
    from fastapi.testclient import TestClient

    from backend.main import app

    real_fetch = web.fetch_url
    monkeypatch.setattr(web, "fetch_url", lambda url, c=None: real_fetch(url, client))   # fake website
    r = TestClient(app).post("/api/web/fetch", json={"urls": ["https://example.org/hall-b"]})
    assert r.status_code == 200
    body = r.json()
    assert body["pages"][0]["name"] == "example.org/hall-b" and "42x21 meter" in body["pages"][0]["text"]
    assert [f["kind"] for f in body["files"]] == ["pdf", "image"]
    assert TestClient(app).post("/api/web/fetch", json={"urls": ["ftp://x"]}).status_code == 422

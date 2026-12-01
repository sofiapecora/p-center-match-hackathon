"""Website input: URL -> files for the ingestion pipeline (same path as uploaded PDFs/images).

For each URL:
- an HTML page  -> its main text (menus, scripts, footers skipped) as a "web document",
                   plus up to MAX_LINKED_PDFS linked PDFs and MAX_LINKED_IMAGES plan-like images
                   (factsheets, planritningar) chosen by keywords in the link/alt text
- a PDF / image -> handled exactly like an uploaded file

Safety: http(s) only, no private/internal addresses (also after redirects), size and time limits.
"""

from __future__ import annotations

import io
import ipaddress
import re
import socket
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

import httpx
from PIL import Image

from backend.ingest.pipeline import InputFile

USER_AGENT = "center-p-match/0.1 (site information lookup)"
TIMEOUT_S = 20
MAX_BYTES = 20 * 1024 * 1024
MAX_REDIRECTS = 5
MAX_LINKED_PDFS = 3
MAX_LINKED_IMAGES = 3
MIN_TEXT_CHARS = 80              # less than this: probably a JavaScript-only page

# words in a link / image that suggest site facts or a plan
LINK_KEYWORDS = ("faktablad", "fakta", "planritning", "ritning", "plan", "situationsplan", "planlösning",
                 "bygglov", "karta", "hall", "lokal", "mått", "factsheet", "floor", "layout", "map")
# images need plan-specific words (a photo named "Hall-B" is not a plan)
IMAGE_KEYWORDS = ("planritning", "ritning", "plan", "situationsplan", "planlösning", "karta", "floor",
                  "layout", "map")
MIN_IMAGE_PX = 200               # thumbnails and icons are skipped
SKIP_TAGS = {"script", "style", "noscript", "svg", "nav", "footer", "header", "form", "button", "iframe",
             "template", "select"}
BLOCK_TAGS = {"p", "div", "li", "ul", "ol", "br", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "table",
              "section", "article", "main", "aside", "dt", "dd", "dl", "figcaption", "blockquote"}


class WebError(RuntimeError):
    pass


# ---- safety ---------------------------------------------------------------------
def check_url(url: str) -> str:
    """Only public http(s) addresses (the backend fetches what users type)."""
    parsed = urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise WebError(f"{url}: only http(s) links are supported")
    try:
        infos = socket.getaddrinfo(parsed.hostname, None)
    except socket.gaierror as e:
        raise WebError(f"{url}: host not found") from e
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise WebError(f"{url}: private or internal addresses are not allowed")
    return url.strip()


@dataclass
class _Fetched:
    url: str              # final URL after redirects
    content_type: str
    charset: str | None
    data: bytes


def _get(client: httpx.Client, url: str) -> _Fetched:
    """GET with manual redirects so every hop passes check_url; size-limited."""
    for _ in range(MAX_REDIRECTS + 1):
        check_url(url)
        with client.stream("GET", url) as r:
            if r.is_redirect and "location" in r.headers:
                url = urljoin(url, r.headers["location"])
                continue
            if r.status_code >= 400:
                raise WebError(f"{url}: HTTP {r.status_code}")
            chunks, size = [], 0
            for chunk in r.iter_bytes():
                size += len(chunk)
                if size > MAX_BYTES:
                    raise WebError(f"{url}: larger than {MAX_BYTES // (1024 * 1024)} MB")
                chunks.append(chunk)
            ctype = r.headers.get("content-type", "")
            charset = re.search(r"charset=([\w-]+)", ctype)
            return _Fetched(url, ctype.split(";")[0].strip().lower(), charset and charset.group(1), b"".join(chunks))
    raise WebError(f"{url}: too many redirects")


# ---- HTML -> text + links -----------------------------------------------------------
class _PageParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.title = ""
        self.links: list[tuple[str, str]] = []        # (href, link text)
        self.images: list[tuple[str, str]] = []       # (src, alt)
        self._skip = 0
        self._in_title = False
        self._href: str | None = None
        self._link_text: list[str] = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in SKIP_TAGS:
            self._skip += 1
        elif tag == "title" and not self.title:
            self._in_title = True
        elif tag == "a" and a.get("href"):
            self._href, self._link_text = a["href"], []
        elif tag == "img" and (a.get("src") or a.get("data-src")):
            self.images.append((a.get("src") or a.get("data-src"), a.get("alt") or ""))
        if tag in BLOCK_TAGS:
            self.parts.append("\n")
        elif tag in ("td", "th"):
            self.parts.append(" | ")

    def handle_endtag(self, tag):
        if tag in SKIP_TAGS and self._skip:
            self._skip -= 1
        elif tag == "title":
            self._in_title = False
        elif tag == "a" and self._href is not None:
            self.links.append((self._href, " ".join(self._link_text).strip()))
            self._href = None
        if tag in BLOCK_TAGS:
            self.parts.append("\n")

    def handle_data(self, data):
        if self._in_title:
            self.title += data
            return
        if self._href is not None:
            self._link_text.append(data.strip())
        if not self._skip:
            self.parts.append(data)


def html_to_text(html: str) -> tuple[str, str, list[tuple[str, str]], list[tuple[str, str]]]:
    """Returns (title, text, links, images)."""
    p = _PageParser()
    p.feed(html)
    lines = [re.sub(r"[ \t\u00a0]+", " ", line).strip(" |") for line in "".join(p.parts).splitlines()]
    # a line that is only a link's text is a menu item (side menus are not always inside <nav>)
    link_only = {t for _, t in p.links if t and len(t) < 60}
    text, seen = [], set()
    for line in lines:
        if line and line not in seen and line not in link_only:   # also drops repeated boilerplate
            seen.add(line)
            text.append(line)
    return p.title.strip(), "\n".join(text), p.links, p.images


def _score(*texts: str) -> int:
    t = " ".join(texts).casefold()
    return sum(k in t for k in LINK_KEYWORDS)


def pick_links(base: str, links, images) -> tuple[list[str], list[str]]:
    """Linked PDFs and plan-like images worth downloading (keyword match, best first)."""
    pdfs = sorted({(-_score(h, t), urljoin(base, h)) for h, t in links
                   if ".pdf" in h.casefold() and _score(h, t) > 0})
    def img_score(src: str, alt: str) -> int:
        t = f"{src} {alt}".casefold()
        return sum(k in t for k in IMAGE_KEYWORDS)

    imgs = sorted({(-img_score(s, alt), urljoin(base, s)) for s, alt in images
                   if img_score(s, alt) > 0 and not s.startswith("data:")})
    return [u for _, u in pdfs][:MAX_LINKED_PDFS], [u for _, u in imgs][:MAX_LINKED_IMAGES]


# ---- fetching ------------------------------------------------------------------------
def _as_png(data: bytes) -> bytes | None:
    """Web images are often WebP/GIF: convert to PNG for the plan reader. Thumbnails -> None."""
    try:
        img = Image.open(io.BytesIO(data))
        if min(img.size) < MIN_IMAGE_PX:
            return None
        if img.format in ("PNG", "JPEG"):
            return data
        buf = io.BytesIO()
        img.convert("RGB").save(buf, format="PNG")
        return buf.getvalue()
    except Exception:
        return None


def _name(url: str) -> str:
    p = urlparse(url)
    return (p.netloc + p.path).rstrip("/") or url


@dataclass
class WebResult:
    files: list[InputFile] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def _fetch_file(client: httpx.Client, url: str, kind: str) -> InputFile | None:
    data = _get(client, url).data
    if kind == "pdf":
        return InputFile(_name(url), data) if data[:5] == b"%PDF-" else None
    png = _as_png(data)
    return InputFile(_name(url), png) if png else None


def fetch_url(url: str, client: httpx.Client | None = None) -> WebResult:
    """One URL -> files for parse_inputs (web text document + linked PDFs/images)."""
    result = WebResult()
    own = client is None
    client = client or httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT_S, follow_redirects=False)
    try:
        r = _get(client, url)
        ctype, data = r.content_type, r.data
        name = _name(r.url)              # final address after redirects
        if data[:5] == b"%PDF-" or ctype == "application/pdf":
            result.files.append(InputFile(name, data))
            return result
        if ctype.startswith("image/"):
            png = _as_png(data)
            if png:
                result.files.append(InputFile(name, png))
            return result

        try:
            html = data.decode(r.charset or "utf-8", errors="replace")
        except LookupError:
            html = data.decode("utf-8", errors="replace")
        title, text, links, images = html_to_text(html)
        if len(text) < MIN_TEXT_CHARS:
            result.warnings.append(f"{url}: almost no text in the page (it may need JavaScript)")
        else:
            page_text = text if not title or text.startswith(title) else f"{title}\n\n{text}"
            result.files.append(InputFile(name, b"", web_text=page_text))
        pdf_urls, img_urls = pick_links(r.url, links, images)
        for link, kind in [(u, "pdf") for u in pdf_urls] + [(u, "image") for u in img_urls]:
            try:
                f = _fetch_file(client, link, kind)
                if f:
                    result.files.append(f)
            except (WebError, httpx.HTTPError) as e:
                result.warnings.append(f"linked {kind} skipped: {e}")
    except httpx.HTTPError as e:
        result.warnings.append(f"{url}: could not fetch ({type(e).__name__})")
    except WebError as e:
        result.warnings.append(str(e))
    finally:
        if own:
            client.close()
    return result


def fetch_urls(urls: list[str]) -> WebResult:
    """All URLs in parallel."""
    total = WebResult()
    urls = list(dict.fromkeys(u.strip() for u in urls if u.strip()))
    if not urls:
        return total
    with ThreadPoolExecutor(max_workers=min(4, len(urls))) as pool:
        for r in pool.map(fetch_url, urls):
            total.files.extend(r.files)
            total.warnings.extend(r.warnings)
    return total

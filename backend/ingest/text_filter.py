"""Text selection: keep only the passages of a PDF page that carry site facts.

LLM mode: Claude returns verbatim quotes; each quote is checked against the page text and
dropped if it is not actually there (no invented text gets through).
Regex mode (no LLM): keep lines with a number+unit or a Swedish site keyword.
"""

from __future__ import annotations

import re

from . import llm
from .models import PageTextSelection, TextItem

PROMPT_VERSION = "text-v2"
EFFORT = "low"      # verbatim selection is a simple task; low effort keeps it fast

SYSTEM_PROMPT = """\
You read one page of a Swedish municipal or venue document for a tool that matches sites to \
precision sports (minigolf, billiards, pétanque, archery, casting, flying disc, shooting).

Select ONLY passages that state one of these facts about a concrete site, hall, room or area:
- setting: inomhus / utomhus, or what kind of space it is (hall, lokal, plan, park)
- dimensions (längd, bredd, mått, "42x21 meter"), area (m², kvm, BTA, golvyta, spelyta)
- ceiling height (takhöjd, fri höjd, rumshöjd, undertak)
- obstacles: pelare, columns, internal walls, level changes, slopes
- surface / floor: material, levelness, floor load (golv, sviktgolv, betong, asfalt, \
konstgräs, gräs, grus, stenmjöl, bärighet)
- water access: sjö, hav, bassäng, brygga
- support spaces: förråd/storage, omklädningsrum, toalett/WC/RWC, dusch
- accessibility: hiss (only that it exists), ramp, handikapptoalett, tillgänglighetsanpassad, \
step-free route, door widths
- ventilation; sound/noise/acoustics (buller, akustik); lighting (lux, daylight, windows, \
mörkläggning/blackout)
- power: eluttag, electricity (only that it exists / where)
- spectators: läktare, seats, publikkapacitet
- neighbours: adjacent homes, schools, paths, roads, noise-sensitive uses
- availability and current use: öppettider, säsong, bokning, who uses it today
- parking (parkering, platser), public transport (kollektivtrafik, hållplats)
- alterations: what can be changed / rebuilt

Skip everything else, including: lift cabin sizes, loading docks, rigging/ceiling load points, \
internet, PA/sound systems, catering, owners and contact details, planning process and dates, \
prices, history, marketing, policy goals, headers/footers, tables of contents.

Rules:
- `quote` must be copied EXACTLY from the page text (same words, numbers, decimal commas). \
Do not paraphrase, translate, fix typos or merge text from different places. Keep each quote \
short: one fact or one small group of related facts.
- Set `zone` when the passage is about a specific hall/room/area (e.g. "Hall B"); never \
merge facts of different halls into one quote.
- If the page has nothing relevant, return an empty list.
"""

# ---- verification ------------------------------------------------------------
_HYPHEN_BREAK = re.compile(r"(\w)-\s*\n\s*(\w)")


def _norm(s: str) -> str:
    s = _HYPHEN_BREAK.sub(r"\1\2", s)
    s = s.replace("\u00a0", " ").replace("\u2009", " ").replace("\u202f", " ").replace("\u00ad", "")
    return re.sub(r"\s+", " ", s).strip().casefold()


def quote_in_page(quote: str, page_text: str) -> bool:
    return bool(quote.strip()) and _norm(quote) in _norm(page_text)


# ---- LLM selection -----------------------------------------------------------
def select_text_llm(
    page_text: str, file: str, page: int, use_cache: bool = True
) -> tuple[list[TextItem], int]:
    """Returns (verified items, number of quotes rejected because they weren't on the page)."""
    sel = llm.parse(
        label=f"{file} p{page} text",
        system=SYSTEM_PROMPT,
        content=[{"type": "text", "text": f"File {file}, page {page}.\n\n<page_text>\n{page_text}\n</page_text>"}],
        schema=PageTextSelection,
        cache_key=["text", PROMPT_VERSION, EFFORT, file, str(page), page_text],
        use_cache=use_cache,
        effort=EFFORT,
        max_tokens=4000,
    )
    items, rejected = [], 0
    for s in sel.snippets:
        if not quote_in_page(s.quote, page_text):
            rejected += 1
            continue
        items.append(TextItem(
            source="pdf_text", text=s.quote.strip(), file=file, page=page,
            category=s.category, zone=s.zone, method="llm",
        ))
    return items, rejected


# ---- regex fallback ----------------------------------------------------------
_NUM_UNIT = re.compile(
    r"\d+(?:[ \u00a0\u2009\u202f]\d{3})*(?:[,.]\d+)?\s*(?:[x\u00d7]\s*\d+(?:[,.]\d+)?\s*)?"
    r"(?:m²|m2|kvm|m\b|meter|lux|dB|kg|platser|personer)",
    re.IGNORECASE,
)
_KEYWORDS = re.compile(
    r"\b(inomhus|utomhus|yta|area|bta|bra|golvyta|mått|längd|bredd|spelyta|aktivitetsyta|"
    r"takhöjd|fri höjd|rumshöjd|undertak|golv|sviktgolv|sviktande|betong|asfalt|konstgräs|gräs|"
    r"grus|stenmjöl|bärighet|pelare|sjö|brygga|bassäng|förråd|omklädning\w*|toalett\w*|wc|rwc|"
    r"dusch|handikapptoalett|hiss\w*|ramp|tillgänglig\w*|ledstråk|läktare\w*|publik\w*|"
    r"ventilation|belysning|dagsljus|fönster|mörkläggning|buller|akustik|eluttag|el|"
    r"bostäder|grannar|parkering\w*|kollektivtrafik|hållplats|öppettider|säsong|bokning|"
    r"ombyggnad|hall|idrottshall|sporthall|lokal)\b",
    re.IGNORECASE,
)


def select_text_regex(page_text: str, file: str, page: int) -> list[TextItem]:
    items = []
    for line in page_text.splitlines():
        line = line.strip()
        if len(line) < 3:
            continue
        if _NUM_UNIT.search(line) or _KEYWORDS.search(line):
            items.append(TextItem(source="pdf_text", text=line, file=file, page=page, method="regex"))
    return items


def has_candidates(page_text: str) -> bool:
    """Cheap pre-check: a page with no number+unit and no site keyword is skipped (no LLM call)."""
    return bool(_NUM_UNIT.search(page_text) or _KEYWORDS.search(page_text))

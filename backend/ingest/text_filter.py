"""Text selection: keep only the passages of a PDF page that carry site facts.

LLM mode: Claude returns verbatim quotes; each quote is checked against the page text and
dropped if it is not actually there (no invented text gets through).
Regex mode (no LLM): keep lines with a number+unit or a Swedish site keyword.
"""

from __future__ import annotations

import re

from . import llm
from .models import PageTextSelection, TextItem

PROMPT_VERSION = "text-v1"

SYSTEM_PROMPT = """\
You read one page of a Swedish municipal document (detailed plan, planning programme, \
building drawing, venue factsheet, premises plan, strategy) for a tool that matches sites \
to precision sports (minigolf, billiards, pétanque, archery, casting, flying disc, shooting).

Select ONLY the passages that state facts about a concrete site, area, building, hall or room:
- dimensions (längd, bredd, mått, "42x21 meter"), areas (m², kvm, BTA, BRA, planområde), \
ceiling height (takhöjd, fri höjd, undertak)
- surface / floor (golv, sviktgolv, betong, asfalt, konstgräs, grus), columns/obstacles (pelare)
- rooms and support spaces (hall, förråd, omklädningsrum, toalett/WC/RWC, kök, servering, \
mötesrum, entré, reception, lastkaj), spectators (läktare, publikkapacitet)
- accessibility (hiss, ramp, handikapptoalett, tillgänglighetsanpassad, ledstråk)
- lighting, ventilation, noise/acoustics, fixed installations, load/rigging capacity
- opening hours, season, booking, owner/operator
- parking, public transport, location/address
- planning status and dates (detaljplan, samråd, granskning, antagen, laga kraft, överklagad)

Skip: general prose, marketing, policy goals, visions, contact details, page headers/footers, \
table-of-contents, and anything not about a specific place.

Rules:
- `quote` must be copied EXACTLY from the page text (same words, numbers, decimal commas). \
Do not paraphrase, translate, fix typos or merge text from different places. Keep each quote \
short: one fact or one small group of related facts (one line up to a few sentences).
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
        cache_key=["text", PROMPT_VERSION, file, str(page), page_text],
        use_cache=use_cache,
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
    r"\b(yta|area|bta|bra|loa|nta|mått|längd|bredd|spelyta|aktivitetsyta|planområde|"
    r"takhöjd|fri höjd|rumshöjd|undertak|golv|sviktgolv|sviktande|betong|asfalt|konstgräs|"
    r"grus|stenmjöl|pelare|förråd|omklädning\w*|toalett\w*|wc|rwc|handikapptoalett|hiss\w*|"
    r"ramp|tillgänglig\w*|ledstråk|läktare\w*|publik\w*|ventilation|belysning|buller|akustik|"
    r"parkering\w*|kollektivtrafik|hållplats|öppettider|säsong|bokning|fastighetsägare|"
    r"förvaltare|detaljplan|plankarta|planbeskrivning|planprogram|bygglov|samråd|granskning|"
    r"antagen|laga kraft|överklagad)\b",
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

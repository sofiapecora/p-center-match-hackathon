"""HTML for the display-only parts of the app ("drawing set" design).

Plain functions that return HTML strings for `st.html`. Inputs, buttons, tabs
and forms stay native Streamlit widgets; these blocks only carry typography
and layout that theming can't express. Styles live in ui/theme.css under the
`cpm-` prefix. Every piece of text is escaped here, so callers can pass user
input safely.
"""

from collections.abc import Iterable, Sequence
from datetime import date
from html import escape

from ui.pictograms import slug
from utils.matching import Check, Fact, Match, Question, Site

THOUSANDS = "\u00a0"  # no-break space, Swedish style: 1 824 m² (a narrow one nearly vanishes in some fonts)


def num(value: float) -> str:
    return f"{value:,.0f}".replace(",", THOUSANDS)


def m2(value: float) -> str:
    return f"{num(value)} m²"


def iso(day: date) -> str:
    return day.isoformat()


def _e(text: str) -> str:
    return escape(text, quote=True)


def page_title(title: str) -> str:
    """Page heading. The lead goes separately (see `lead`), in the left column."""
    return f'<header class="cpm-page-head"><h1>{_e(title)}</h1></header>'


def lead(text: str) -> str:
    return f'<p class="cpm-lead">{_e(text)}</p>'


def site_title(site: Site) -> str:
    return f'<h1 class="cpm-site-title">{_e(site.name)}</h1>'


def facts_row(items: Sequence[tuple[str, str]]) -> str:
    """A ruled row of label/value pairs, like a drawing's title block."""
    cells = "".join(f"<div><dt>{_e(label)}</dt><dd>{_e(value)}</dd></div>" for label, value in items)
    return f'<dl class="cpm-facts">{cells}</dl>'


def request_facts(site: Site, request_id: str, created: date, options: int) -> str:
    return facts_row(
        [
            ("Address", site.address),
            ("Floor area", m2(site.floor_area)),
            ("Clear height", f"{site.clear_height_m:.1f} m"),
            ("Options", str(options)),
            ("Request", request_id),
            ("Date", iso(created)),
        ]
    )


def facts_table(facts: Iterable[Fact]) -> str:
    rows = "".join(
        f"<tr><th scope='row'>{_e(f.label)}</th><td>{_e(f.value)}</td><td class='cpm-src'>{_e(f.source)}</td></tr>"
        for f in facts
    )
    return (
        '<table class="cpm-table">'
        "<thead><tr><th scope='col'>Topic</th><th scope='col'>Read as</th>"
        "<th scope='col'>Source</th></tr></thead>"
        f"<tbody>{rows}</tbody></table>"
    )


def quote(text: str, label: str) -> str:
    paragraphs = "".join(f"<p>{_e(p)}</p>" for p in text.split("\n\n") if p.strip())
    return f'<figure class="cpm-quote"><figcaption>{_e(label)}</figcaption><blockquote>{paragraphs}</blockquote></figure>'


def fits_count(match: Match) -> str:
    return f"{sum(c.fits for c in match.checks)} of {len(match.checks)}"


def pict(sport: str) -> str:
    """A sport's line pictogram, decorative (the sport is named next to it)."""
    return f'<span class="cpm-pict cpm-pict-{_e(slug(sport))}" aria-hidden="true"></span>'


def picts(sports: Iterable[str]) -> str:
    return '<div class="cpm-picts">' + "".join(pict(s) for s in sports) + "</div>"


def lineup(sports: Sequence[str]) -> str:
    """The sports as a team sheet: shirt number, pictogram, name, two columns."""
    rows = "".join(
        f'<li><span class="cpm-shirt" aria-hidden="true">{n}</span>{pict(s)}<span>{_e(s)}</span></li>'
        for n, s in enumerate(sports, start=1)
    )
    return f'<ol class="cpm-lineup">{rows}</ol>'


def flight(duration_s: float, label: str = "Reading your request") -> str:
    """An arrow crossing the range to the target, timed to the analysis steps.

    The arrow's flight is the progress bar: it lands as the last step ends.
    The duration goes in as a custom property; ui/theme.css has a fallback.
    """
    return (
        f'<div class="cpm-flight" role="img" aria-label="{_e(label)}" '
        f'style="--cpm-flight-s: {duration_s:.2f}s">'
        '<span class="cpm-lane"></span>'
        '<span class="cpm-arrow"></span>'
        f'<span class="cpm-target">{pict("Archery")}</span>'
        "</div>"
    )


def sheet_card_head(match: Match) -> str:
    return (
        '<div class="cpm-card-head">'
        f"{picts(match.sports)}"
        f"<h3>{_e(match.name)}</h3>"
        f'<p class="cpm-meta">{_e(match.kind)}</p>'
        "</div>"
    )


def figures(rows: Sequence[tuple[str, str]]) -> str:
    body = "".join(f"<tr><th scope='row'>{_e(k)}</th><td>{_e(v)}</td></tr>" for k, v in rows)
    return f'<table class="cpm-figs"><tbody>{body}</tbody></table>'


def card_figures(match: Match) -> str:
    rows = [("In use", m2(match.area_used))]
    if match.area_spare:
        rows.append(("Free", m2(match.area_spare)))
    rows.append(("Fits your request", fits_count(match)))
    return figures(rows)


def dash_list(items: Iterable[str]) -> str:
    return '<ul class="cpm-dash">' + "".join(f"<li>{_e(i)}</li>" for i in items) + "</ul>"


def ruled_list(items: Iterable[str], *, columns: int = 1) -> str:
    """Unnumbered list with a hairline between rows."""
    extra = " cpm-cols-2" if columns == 2 else ""
    return f'<ul class="cpm-ruled{extra}">' + "".join(f"<li>{_e(i)}</li>" for i in items) + "</ul>"


def section(title: str, body: str = "") -> str:
    return f'<section class="cpm-section"><h3>{_e(title)}</h3>{body}</section>'


def note(text: str) -> str:
    return f'<p class="cpm-note">{_e(text)}</p>'


def detail_head(match: Match) -> str:
    return (
        '<header class="cpm-detail-head">'
        f"{picts(match.sports)}"
        f"<h2>{_e(match.name)}</h2>"
        f'<p class="cpm-lead">{_e(match.summary)}</p>'
        f'<p class="cpm-meta">{_e(match.kind)}: {_e(" + ".join(match.sports))}</p>'
        "</header>"
    )


def key_figures(items: Sequence[tuple[str, str, str]]) -> str:
    """Large figures in a ruled row: (label, value, note)."""
    cells = "".join(
        f"<div><dt>{_e(label)}</dt><dd>{_e(value)}</dd><p>{_e(note_)}</p></div>"
        for label, value, note_ in items
    )
    return f'<dl class="cpm-keyfigs">{cells}</dl>'


def match_figures(site: Site, match: Match) -> str:
    return key_figures(
        [
            ("Floor area in use", m2(match.area_used), f"Of {m2(site.floor_area)} in the building."),
            ("Left free", m2(match.area_spare), "For a later phase or another tenant."),
            *((f.label, f.value, f.note) for f in match.figures),
        ]
    )


def reasoning(paragraphs: Iterable[tuple[str, str]]) -> str:
    body = "".join(f"<p><b>{_e(topic)}.</b> {_e(text)}</p>" for topic, text in paragraphs)
    return f'<div class="cpm-reasoning">{body}</div>'


def checks(items: Iterable[Check]) -> str:
    rows = "".join(
        f'<li class="{"cpm-fits" if c.fits else "cpm-open"}">'
        f'<span class="cpm-mark">{"Fits" if c.fits else "To check"}</span>'
        f"<b>{_e(c.condition)}</b><span>{_e(c.requirement)}</span></li>"
        for c in items
    )
    return f'<ul class="cpm-checks">{rows}</ul>'


def question_text(label: str, question: Question) -> str:
    return (
        '<div class="cpm-question">'
        f'<span class="cpm-qno">{_e(label)}</span>'
        f"<p>{_e(question.text)}</p>"
        f'<p class="cpm-why">{_e(question.why)}</p>'
        "</div>"
    )


def answer(text: str) -> str:
    return f'<p class="cpm-answer">{_e(text)}</p>'


def questions_intro(answered: int, total: int) -> str:
    return (
        '<div class="cpm-q-intro">'
        "<h2>Questions from the platform</h2>"
        f'<p class="cpm-count"><b>{answered}</b>/{total} answered</p>'
        f"<p>{_e('Answers sharpen all three options. Skip anything you do not know yet.')}</p>"
        "</div>"
    )


def footer(text: str) -> str:
    return f'<footer class="cpm-foot">{_e(text)}</footer>'

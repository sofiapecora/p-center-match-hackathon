"""Line pictograms for the seven Center P sports, after Otl Aicher's 1972 set.

`st.html` strips inline SVG, so the icons reach the page as CSS: each sport
gets a class `cpm-pict-<slug>` that sets `--cpm-icon` to a URL-encoded SVG
data URI. `.cpm-pict` in ui/theme.css uses it as a mask, so an icon takes
the text colour of wherever it sits. URL-encoding also keeps every
less-than sign out of the CSS (see the gotcha in docs/ARCHITECTURE.md).

All icons share a 24-unit box and a 1.5-unit square-capped stroke.
"""

from urllib.parse import quote

_STROKE = 'fill="none" stroke="black" stroke-width="1.5" stroke-linecap="square" stroke-linejoin="miter"'

# Inner SVG markup per sport. Filled shapes set fill="black" themselves.
_SHAPES: dict[str, str] = {
    # Flag on a pole above the hole, ball on the green.
    "Minigolf": (
        '<path d="M12 20V3l7 3-7 3"/>'
        '<path d="M6 20h12"/>'
        '<circle cx="5" cy="16.5" r="1.6" fill="black" stroke="none"/>'
    ),
    # Cue meeting the cue ball, object ball beyond.
    "Billiards": (
        '<path d="M3 21l8-8"/>'
        '<circle cx="13.5" cy="10.5" r="2.5"/>'
        '<circle cx="19" cy="5" r="2.5"/>'
    ),
    # Two boules and the jack.
    "Boule": (
        '<circle cx="7" cy="15" r="4.25"/>'
        '<circle cx="17" cy="15" r="4.25"/>'
        '<circle cx="12" cy="6" r="1.75" fill="black" stroke="none"/>'
    ),
    # Target face.
    "Archery": (
        '<circle cx="12" cy="12" r="9.25"/>'
        '<circle cx="12" cy="12" r="5.5"/>'
        '<circle cx="12" cy="12" r="2" fill="black" stroke="none"/>'
    ),
    # Rod and the arc of the line out to the casting weight.
    "Casting": (
        '<path d="M3 21L15 5"/>'
        '<path d="M15 5c5 0 6.5 6 6 13"/>'
        '<rect x="19.75" y="18.5" width="2.5" height="2.5" fill="black" stroke="none"/>'
    ),
    # Basket: pole, chain band, tray, foot.
    "Disc golf": (
        '<path d="M12 3v18"/>'
        '<path d="M7 4h10"/>'
        '<path d="M8 4.5l2 7M16 4.5l-2 7"/>'
        '<path d="M6.5 12h11l-1 3h-9z"/>'
        '<path d="M9 21h6"/>'
    ),
    # Sight picture: ring and crosshair.
    "Shooting sports": (
        '<circle cx="12" cy="12" r="6.5"/>'
        '<path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>'
        '<circle cx="12" cy="12" r="1.25" fill="black" stroke="none"/>'
    ),
}


def slug(sport: str) -> str:
    """CSS-safe name for a sport: 'Disc golf' -> 'disc-golf'."""
    return sport.lower().replace(" ", "-")


def svg(sport: str) -> str:
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" {_STROKE}>{_SHAPES[sport]}</svg>'


def data_uri(sport: str) -> str:
    return "data:image/svg+xml," + quote(svg(sport), safe="")


def sports() -> tuple[str, ...]:
    return tuple(_SHAPES)


def css() -> str:
    """One rule per sport setting --cpm-icon. Contains no less-than sign."""
    return "\n".join(f'.cpm-pict-{slug(s)}{{--cpm-icon:url("{data_uri(s)}")}}' for s in _SHAPES)

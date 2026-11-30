"""Concept floor plans for a match, drawn as SVG.

One SVG user unit is one metre, so zones from `utils.matching` are drawn
without conversion. `render_plan` returns an SVG string for `st.image`.
(`st.html` can't show it: its sanitizer strips SVG.) Because the SVG is shown
as an image, it can't load the app's self-hosted web font: text uses Proxima
Nova only where it is installed, otherwise Arial/Helvetica. Pattern IDs are still prefixed per plan, so plans stay valid if
they are ever inlined together.

Two variants:
- detailed=False: just the building, for the overview cards.
- detailed=True: a plan sheet with grid axes, dimensions, scale bar, an area
  schedule and a title block, for the match detail view.
"""

from collections.abc import Callable
from dataclasses import dataclass
from html import escape
from math import ceil

from utils.matching import SPORT_KINDS, Match, Site, Zone, ZoneKind

# Palette: https://coolors.co/43c59e-f7f4f3-3d7068-14453d-040f0f
# mint #43C59E and paper #F7F4F3 appear through the tints below.
TEAL = "#3D7068"
PINE = "#14453D"
INK = "#040F0F"

# Derived from the palette: tints are mixed with white, greys are teal in paper.
INK_SOFT = TEAL
LINE_SOFT = "#87A5A0"  # teal 60 % in paper
GRID = "#ADBFBB"  # teal 40 % in paper
HATCH = "#BFCDCA"  # teal 30 % in paper
SHEET = "#F7F4F3"  # paper, same as the page ground
FLOOR = "#FFFFFF"
FONT = "'Proxima Nova', proxima-nova, Arial, Helvetica, 'Liberation Sans', sans-serif"


@dataclass(frozen=True)
class Tone:
    fill: str
    """Zone floor."""
    line: str
    """Outlines and small marks."""
    detail: str = FLOOR
    """Furniture fill: lanes, pitches, target butts."""


# Sports are coloured by their place in the match, not by sport, so the two
# sports in a combination always differ: first mint, then teal.
SPORT_TONES = (
    Tone(fill="#D9F3EC", line="#33987C", detail="#A1E2CF"),  # mint 20 % / deep / 50 %
    Tone(fill="#D8E2E1", line=TEAL, detail="#9EB8B4"),  # teal 20 % / teal / 50 %
)
ROOM_TONES: dict[ZoneKind, Tone] = {
    "social": Tone(fill="#EEEAE8", line=LINE_SOFT),
    "service": Tone(fill="url(#hatch)", line=LINE_SOFT),
    "storage": Tone(fill="url(#cross)", line=LINE_SOFT),
    "spare": Tone(fill="none", line=LINE_SOFT),
    "circulation": Tone(fill="none", line="none"),
}

LABEL_STRIP = 2.4  # metres kept free at the top of each zone for its label


def _n(value: float) -> str:
    """Format a coordinate compactly: 12.0 -> '12', 0.125 -> '0.12'."""
    return f"{value:.2f}".rstrip("0").rstrip(".")


def _m2(value: float) -> str:
    """Area with a no-break space as thousands separator: 1 824 m²."""
    return f"{value:,.0f} m²".replace(",", "\u00a0")


class _Svg:
    def __init__(self, pid: str) -> None:
        self.pid = pid
        self.parts: list[str] = []

    def fill(self, value: str) -> str:
        """Point pattern fills like url(#hatch) at this plan's own pattern IDs."""
        return value.replace("url(#", f"url(#{self.pid}-")

    def raw(self, markup: str) -> None:
        self.parts.append(markup)

    def rect(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        *,
        fill: str = "none",
        stroke: str = "none",
        sw: float = 0.08,
        dash: str | None = None,
        rx: float = 0,
    ) -> None:
        extra = f' stroke-dasharray="{dash}"' if dash else ""
        extra += f' rx="{_n(rx)}"' if rx else ""
        self.parts.append(
            f'<rect x="{_n(x)}" y="{_n(y)}" width="{_n(w)}" height="{_n(h)}" '
            f'fill="{fill}" stroke="{stroke}" stroke-width="{_n(sw)}"{extra}/>'
        )

    def line(
        self,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        *,
        stroke: str = INK,
        sw: float = 0.08,
        dash: str | None = None,
    ) -> None:
        extra = f' stroke-dasharray="{dash}"' if dash else ""
        self.parts.append(
            f'<line x1="{_n(x1)}" y1="{_n(y1)}" x2="{_n(x2)}" y2="{_n(y2)}" '
            f'stroke="{stroke}" stroke-width="{_n(sw)}"{extra}/>'
        )

    def circle(
        self,
        cx: float,
        cy: float,
        r: float,
        *,
        fill: str = "none",
        stroke: str = "none",
        sw: float = 0.06,
    ) -> None:
        self.parts.append(
            f'<circle cx="{_n(cx)}" cy="{_n(cy)}" r="{_n(r)}" fill="{fill}" '
            f'stroke="{stroke}" stroke-width="{_n(sw)}"/>'
        )

    def path(self, d: str, *, stroke: str = INK, sw: float = 0.06, fill: str = "none") -> None:
        self.parts.append(f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{_n(sw)}"/>')

    def text(
        self,
        x: float,
        y: float,
        content: str,
        *,
        size: float = 0.7,
        fill: str = INK,
        anchor: str = "start",
        weight: int = 400,
        spacing: float = 0,
        italic: bool = False,
        rotate: float = 0,
        bg: str | None = None,
    ) -> None:
        """Draw text. `bg` paints a box behind it so lines underneath don't cross it."""
        extra = f' letter-spacing="{_n(spacing)}"' if spacing else ""
        extra += ' font-style="italic"' if italic else ""
        markup = (
            f'<text x="{_n(x)}" y="{_n(y)}" font-size="{_n(size)}" fill="{fill}" '
            f'text-anchor="{anchor}" font-weight="{weight}"{extra}>{escape(content)}</text>'
        )
        if bg:
            # Generous estimate: these sans fonts average under 0.6 em per character.
            width = len(content) * (size * 0.6 + spacing) + 0.3
            left = {"start": x - 0.15, "middle": x - width / 2, "end": x - width + 0.15}[anchor]
            box = (
                f'<rect x="{_n(left)}" y="{_n(y - size * 0.85)}" width="{_n(width)}" '
                f'height="{_n(size * 1.15)}" fill="{bg}"/>'
            )
            markup = box + markup
        if rotate:
            markup = f'<g transform="rotate({_n(rotate)} {_n(x)} {_n(y)})">{markup}</g>'
        self.parts.append(markup)


def _defs(pid: str) -> str:
    return (
        "<defs>"
        f'<pattern id="{pid}-hatch" patternUnits="userSpaceOnUse" width="0.6" height="0.6" '
        'patternTransform="rotate(45)">'
        f'<rect width="0.6" height="0.6" fill="{FLOOR}"/>'
        f'<line x1="0" y1="0" x2="0" y2="0.6" stroke="{HATCH}" stroke-width="0.06"/>'
        "</pattern>"
        f'<pattern id="{pid}-cross" patternUnits="userSpaceOnUse" width="0.7" height="0.7" '
        'patternTransform="rotate(45)">'
        f'<rect width="0.7" height="0.7" fill="{FLOOR}"/>'
        f'<path d="M0 0V0.7M0 0H0.7" stroke="{HATCH}" stroke-width="0.05"/>'
        "</pattern>"
        "</defs>"
    )


# --- Sport and room furniture ------------------------------------------------
# Each function draws inside zone z, below its label strip.


def _inner(z: Zone, bottom: float = 0.6) -> tuple[float, float, float, float]:
    """Drawable area of a zone below its label strip: x, y, w, h."""
    return z.x, z.y + LABEL_STRIP, z.w, z.h - LABEL_STRIP - bottom


def _minigolf(svg: _Svg, z: Zone, detailed: bool, tone: Tone) -> None:
    outline = tone.line
    x0, y0, w, h = _inner(z)
    cols = 3
    rows = ceil(z.count / cols)
    col_pitch = (w - 2) / cols
    row_pitch = h / rows
    length, width = min(7.0, col_pitch - 2.2), 1.2
    for i in range(z.count):
        col, row = divmod(i, rows)
        if col % 2:  # snake so hole 7 sits next to hole 6
            row = rows - 1 - row
        lx = x0 + 1 + col * col_pitch + (col_pitch - length) / 2
        ly = y0 + row * row_pitch + (row_pitch - width) / 2
        svg.rect(lx, ly, length, width, fill=tone.detail, stroke=outline, sw=0.06, rx=0.3)
        svg.line(lx + 0.7, ly + 0.25, lx + 0.7, ly + width - 0.25, stroke=outline, sw=0.05)
        svg.circle(lx + length - 0.7, ly + width / 2, 0.14, fill=INK)
        mid = lx + length / 2
        match i % 4:
            case 1:
                svg.circle(mid, ly + width / 2, 0.22, fill=FLOOR, stroke=outline, sw=0.05)
            case 2:
                svg.rect(mid - 0.1, ly, 0.2, 0.42, fill=outline)
                svg.rect(mid - 0.1, ly + width - 0.42, 0.2, 0.42, fill=outline)
            case 3:
                svg.rect(mid - 0.6, ly + 0.15, 1.2, width - 0.3, fill=svg.fill(tone.fill), rx=0.25)
        if detailed:
            svg.text(lx - 0.25, ly + 0.82, str(i + 1), size=0.62, fill=INK_SOFT, anchor="end")


def _casting(svg: _Svg, z: Zone, detailed: bool, tone: Tone) -> None:
    outline = tone.line
    x0, y0, w, h = _inner(z)
    cy = y0 + h / 2
    bx = x0 + 2.0
    svg.rect(bx - 1, cy - 1, 2, 2, fill=FLOOR, stroke=outline, sw=0.08)
    net_x = x0 + w - 0.8
    svg.line(net_x, y0, net_x, y0 + h, stroke=outline, sw=0.08, dash="0.5 0.25")
    distances = (10, 13, 16, 19, 22)[: z.count]
    offsets = (-4.4, 3.6, -0.8, 5.2, -5.4)
    for d, off in zip(distances, offsets):
        tx, ty = bx + d, cy + off
        svg.line(bx, cy, tx, ty, stroke=GRID, sw=0.05, dash="0.35 0.25")
        for r in (1.0, 0.65, 0.3):
            svg.circle(tx, ty, r, fill=FLOOR, stroke=outline, sw=0.06)
        svg.circle(tx, ty, 0.08, fill=outline)
        if detailed:
            svg.text(tx, ty + 1.75, f"{d} m", size=0.58, fill=INK_SOFT, anchor="middle")


def _boule(svg: _Svg, z: Zone, detailed: bool, tone: Tone) -> None:
    outline = tone.line
    x0, y0, w, h = _inner(z, bottom=0.4)
    blocks = 2
    rows = ceil(z.count / blocks)
    pitch_l, pitch_w = 15.0, min(4.0, h / rows)
    block_w = (w - 1) / blocks
    for i in range(z.count):
        block, row = divmod(i, rows)
        px = x0 + 0.5 + block * block_w + (block_w - pitch_l) / 2
        py = y0 + row * pitch_w
        svg.rect(px, py, pitch_l, pitch_w, fill=tone.detail, stroke=outline, sw=0.07)
        for cx in (px + 1.5, px + pitch_l - 1.5):
            svg.circle(cx, py + pitch_w / 2, 0.25, stroke=outline, sw=0.05)
        if detailed:
            svg.text(
                px + pitch_l / 2,
                py + pitch_w / 2 + 0.22,
                f"P{i + 1}",
                size=0.6,
                fill=INK_SOFT,
                anchor="middle",
            )


def _billiards(svg: _Svg, z: Zone, detailed: bool, tone: Tone) -> None:
    outline = tone.line
    x0, y0, w, h = _inner(z)
    cell_w, cell_h = 5.9, 4.7  # table plus cue clearance
    table_w, table_h = 2.84, 1.62
    cols = max(1, int((w - 1) // cell_w))
    rows = ceil(z.count / cols)
    gx = x0 + (w - cols * cell_w) / 2
    gy = y0 + (h - rows * cell_h) / 2
    for i in range(z.count):
        row, col = divmod(i, cols)
        cx = gx + col * cell_w + cell_w / 2
        cy = gy + row * cell_h + cell_h / 2
        if detailed:
            svg.rect(
                cx - cell_w / 2 + 0.2,
                cy - cell_h / 2 + 0.2,
                cell_w - 0.4,
                cell_h - 0.4,
                stroke=GRID,
                sw=0.04,
                dash="0.3 0.2",
            )
        tx, ty = cx - table_w / 2, cy - table_h / 2
        svg.rect(tx, ty, table_w, table_h, fill=PINE, stroke=INK, sw=0.05, rx=0.1)
        svg.rect(tx + 0.16, ty + 0.16, table_w - 0.32, table_h - 0.32, fill=outline)
        for px in (tx + 0.16, cx, tx + table_w - 0.16):
            for py in (ty + 0.16, ty + table_h - 0.16):
                svg.circle(px, py, 0.09, fill=INK)


def _archery(svg: _Svg, z: Zone, detailed: bool, tone: Tone) -> None:
    outline = tone.line
    x0, y0, w, h = _inner(z, bottom=1.6)
    west = z.facing == "west"
    sign = -1 if west else 1
    target_x = x0 + 3.0 if west else x0 + w - 3.0
    net_x = x0 + 1.2 if west else x0 + w - 1.2
    shoot_x = target_x - sign * z.distance
    wait_x = shoot_x - sign * 3.5
    lane_w = h / z.count
    svg.line(net_x, y0, net_x, y0 + h, stroke=outline, sw=0.08, dash="0.5 0.25")
    for i in range(z.count + 1):
        ly = y0 + i * lane_w
        svg.line(shoot_x, ly, target_x, ly, stroke=GRID, sw=0.04, dash="0.4 0.3")
    for i in range(z.count):
        cy = y0 + (i + 0.5) * lane_w
        svg.rect(target_x - 0.25, cy - 0.55, 0.5, 1.1, fill=tone.detail, stroke=outline, sw=0.05)
        svg.circle(target_x + sign * 0.75, cy, 0.32, fill=FLOOR, stroke=outline, sw=0.05)
        svg.circle(target_x + sign * 0.75, cy, 0.12, fill=outline)
    svg.line(shoot_x, y0, shoot_x, y0 + h, stroke=outline, sw=0.16)
    svg.line(wait_x, y0, wait_x, y0 + h, stroke=outline, sw=0.06, dash="0.25 0.2")
    if detailed:
        # Dimension from shooting line to targets, along the bottom lane edge.
        dy = y0 + h + 0.5
        svg.line(shoot_x, dy, target_x, dy, stroke=INK_SOFT, sw=0.04)
        for x in (shoot_x, target_x):
            svg.line(x - 0.2, dy + 0.2, x + 0.2, dy - 0.2, stroke=INK_SOFT, sw=0.05)
        svg.text(
            (shoot_x + target_x) / 2,
            dy + 0.7,
            f"{z.distance:g} m",
            size=0.55,
            fill=INK_SOFT,
            anchor="middle",
        )


def _social(svg: _Svg, z: Zone, detailed: bool, tone: Tone) -> None:
    outline = tone.line
    x0, y0, w, h = _inner(z)
    svg.rect(x0 + 1, y0 + 0.4, min(6.0, w * 0.45), 0.9, fill=FLOOR, stroke=outline, sw=0.06)
    ty = y0 + 3.4
    while ty < z.y + z.h - 2.4:
        tx = x0 + 1.8
        while tx < x0 + w - 1.2:
            svg.circle(tx, ty, 0.45, fill=FLOOR, stroke=outline, sw=0.05)
            for dx, dy in ((0.75, 0), (-0.75, 0), (0, 0.75), (0, -0.75)):
                svg.circle(tx + dx, ty + dy, 0.17, fill=outline)
            tx += 2.8
        ty += 2.8


FURNITURE: dict[ZoneKind, Callable[[_Svg, Zone, bool, Tone], None]] = {
    "minigolf": _minigolf,
    "casting": _casting,
    "boule": _boule,
    "billiards": _billiards,
    "archery": _archery,
    "social": _social,
}


# --- Building ----------------------------------------------------------------


def _tones(match: Match) -> dict[ZoneKind, Tone]:
    """Tone per zone kind: rooms are fixed, sports go mint then teal in zone order."""
    tones = dict(ROOM_TONES)
    sports = [k for k in dict.fromkeys(z.kind for z in match.zones) if k in SPORT_KINDS]
    for i, kind in enumerate(sports):
        tones[kind] = SPORT_TONES[i % len(SPORT_TONES)]
    return tones


def _zones(svg: _Svg, match: Match, tones: dict[ZoneKind, Tone], detailed: bool) -> None:
    for z in match.zones:
        if z.kind == "circulation":
            continue
        tone = tones[z.kind]
        dash = "0.6 0.35" if z.kind == "spare" else None
        svg.rect(z.x, z.y, z.w, z.h, fill=svg.fill(tone.fill), stroke=tone.line, sw=0.1, dash=dash)
        if draw := FURNITURE.get(z.kind):
            draw(svg, z, detailed, tone)


def _zone_labels(svg: _Svg, match: Match, detailed: bool) -> None:
    for z in match.zones:
        colour = INK_SOFT if z.kind in ("circulation", "spare") else PINE
        if detailed:
            italic = z.kind == "spare"
            bg = FLOOR if z.kind in ("service", "storage") else None
            svg.text(z.x + 0.7, z.y + 1.15, z.name, size=0.72, fill=colour, weight=600, italic=italic, bg=bg)
            if z.kind != "circulation":
                svg.text(z.x + 0.7, z.y + 2.0, _m2(z.area), size=0.56, fill=INK_SOFT, bg=bg)
        elif z.tag:
            svg.text(z.x + 0.8, z.y + 1.95, z.tag.upper(), size=1.55, fill=colour, weight=600, spacing=0.12)


def _shell(svg: _Svg, site: Site, detailed: bool) -> None:
    w, d = site.width_m, site.depth_m
    # Columns
    for cx, cy in site.columns:
        svg.rect(cx - 0.25, cy - 0.25, 0.5, 0.5, fill=INK)
    # Outer wall
    svg.rect(0, 0, w, d, stroke=INK, sw=0.35)
    # Entrance: double door in the south wall, opening inward.
    e0, e1 = site.entrance
    mid, leaf = (e0 + e1) / 2, (e1 - e0) / 2
    svg.rect(e0, d - 0.3, e1 - e0, 0.6, fill=FLOOR)
    svg.line(e0, d, e0, d - leaf, sw=0.07)
    svg.line(e1, d, e1, d - leaf, sw=0.07)
    svg.path(f"M{_n(e0)} {_n(d - leaf)}A{_n(leaf)} {_n(leaf)} 0 0 1 {_n(mid)} {_n(d)}", sw=0.04)
    svg.path(f"M{_n(e1)} {_n(d - leaf)}A{_n(leaf)} {_n(leaf)} 0 0 0 {_n(mid)} {_n(d)}", sw=0.04)
    # Roller door in the east wall.
    r0, r1 = site.loading_door
    svg.rect(w - 0.3, r0, 0.6, r1 - r0, fill=FLOOR)
    svg.line(w, r0, w, r1, sw=0.08, dash="0.3 0.2")
    if detailed:
        svg.text(mid, d + 1.3, "ENTRANCE", size=0.6, fill=INK_SOFT, anchor="middle", spacing=0.08)
        svg.text(w + 1.1, (r0 + r1) / 2, "ROLLER DOOR", size=0.55, fill=INK_SOFT, anchor="middle", rotate=90)


def _grid_and_dimensions(svg: _Svg, site: Site) -> None:
    w, d = site.width_m, site.depth_m
    bubble_r, bubble_at = 0.8, -5.4
    for i, x in enumerate(site.grid_x):
        svg.line(x, bubble_at + bubble_r, x, d, stroke=GRID, sw=0.04, dash="1.2 0.3 0.2 0.3")
        svg.circle(x, bubble_at, bubble_r, fill=SHEET, stroke=INK_SOFT, sw=0.05)
        svg.text(x, bubble_at + 0.27, str(i + 1), size=0.75, fill=INK_SOFT, anchor="middle")
    for i, y in enumerate(site.grid_y):
        svg.line(bubble_at + bubble_r, y, w, y, stroke=GRID, sw=0.04, dash="1.2 0.3 0.2 0.3")
        svg.circle(bubble_at, y, bubble_r, fill=SHEET, stroke=INK_SOFT, sw=0.05)
        svg.text(bubble_at, y + 0.27, "ABCDEFGH"[i], size=0.75, fill=INK_SOFT, anchor="middle")

    def tick(x: float, y: float) -> None:
        svg.line(x - 0.22, y + 0.22, x + 0.22, y - 0.22, stroke=INK, sw=0.06)

    # Top: grid spacing, then overall width.
    for level, points in ((-1.8, site.grid_x), (-3.4, (0, w))):
        svg.line(points[0] - 0.4, level, points[-1] + 0.4, level, stroke=INK_SOFT, sw=0.04)
        for a, b in zip(points, points[1:]):
            tick(a, level)
            svg.text((a + b) / 2, level - 0.25, f"{b - a:.1f}", size=0.6, fill=INK_SOFT, anchor="middle", bg=SHEET)
        tick(points[-1], level)
    # Left: grid spacing, then overall depth.
    for level, points in ((-1.8, site.grid_y), (-3.4, (0, d))):
        svg.line(level, points[0] - 0.4, level, points[-1] + 0.4, stroke=INK_SOFT, sw=0.04)
        for a, b in zip(points, points[1:]):
            tick(level, a)
            mid = (a + b) / 2
            svg.text(level - 0.25, mid, f"{b - a:.1f}", size=0.6, fill=INK_SOFT, anchor="middle", rotate=-90, bg=SHEET)
        tick(level, points[-1])


def _scale_and_north(svg: _Svg, site: Site) -> None:
    x0, y = 26.0, site.depth_m + 1.6
    for i in range(4):
        fill = INK if i % 2 == 0 else SHEET
        svg.rect(x0 + i * 2.5, y, 2.5, 0.3, fill=fill, stroke=INK, sw=0.04)
    for value in (0, 5, 10):
        svg.text(x0 + value, y + 1.1, str(value), size=0.55, fill=INK_SOFT, anchor="middle")
    svg.text(x0 + 10.6, y + 0.32, "m", size=0.55, fill=INK_SOFT)
    nx, ny = 42.0, site.depth_m + 2.1
    svg.circle(nx, ny, 0.9, stroke=INK_SOFT, sw=0.05)
    svg.path(f"M{_n(nx)} {_n(ny - 0.75)}L{_n(nx + 0.4)} {_n(ny + 0.5)}L{_n(nx)} {_n(ny + 0.2)}Z", fill=INK, sw=0)
    svg.text(nx + 1.4, ny + 0.25, "N", size=0.7, fill=INK_SOFT, weight=600)


def _sheet_panel(
    svg: _Svg, site: Site, match: Match, tones: dict[ZoneKind, Tone], number: int, x0: float
) -> None:
    """Area schedule and title block to the right of the building."""
    pw = 21.0
    right = x0 + pw
    svg.text(x0, 0.6, f"MATCH {number}", size=0.6, fill=INK_SOFT, spacing=0.12)
    svg.text(x0, 2.1, match.name, size=1.2, weight=600, fill=PINE)
    svg.text(x0, 3.2, f"{match.kind}: {' + '.join(match.sports)}", size=0.6, fill=INK_SOFT)
    svg.line(x0, 4.3, right, 4.3, stroke=GRID, sw=0.05)
    svg.text(x0, 5.6, "AREA SCHEDULE", size=0.55, fill=INK_SOFT, spacing=0.12)

    y = 7.0
    for z in match.zones:
        if z.kind == "circulation":
            continue
        tone = tones[z.kind]
        dash = "0.3 0.15" if z.kind == "spare" else None
        svg.rect(x0, y - 0.7, 1.0, 0.85, fill=svg.fill(tone.fill), stroke=tone.line, sw=0.06, dash=dash)
        svg.text(x0 + 1.6, y, z.name, size=0.62)
        svg.text(right, y, _m2(z.area), size=0.62, anchor="end")
        y += 1.4

    svg.line(x0, y - 0.5, right, y - 0.5, stroke=GRID, sw=0.05)
    y += 0.6
    totals = [("In use", match.area_used)]
    if match.area_spare:
        totals.append(("Free", match.area_spare))
    totals.append(("Building", site.floor_area))
    for label, value in totals:
        svg.text(x0 + 1.6, y, label, size=0.62, weight=600 if label == "In use" else 400)
        svg.text(right, y, _m2(value), size=0.62, anchor="end", weight=600 if label == "In use" else 400)
        y += 1.2

    # Title block
    top = site.depth_m - 8.4
    svg.rect(x0, top, pw, 8.4, stroke=INK, sw=0.06)
    svg.line(x0, top + 2.4, right, top + 2.4, stroke=INK, sw=0.04)
    svg.line(x0, top + 6.0, right, top + 6.0, stroke=INK, sw=0.04)
    svg.text(x0 + 0.6, top + 1.0, "PROJECT", size=0.45, fill=INK_SOFT, spacing=0.1)
    svg.text(x0 + 0.6, top + 1.9, f"{site.name}, {site.address}", size=0.58)
    svg.text(x0 + 0.6, top + 3.4, "DRAWING", size=0.45, fill=INK_SOFT, spacing=0.1)
    svg.text(x0 + 0.6, top + 4.3, "Concept layout, ground floor", size=0.58)
    svg.text(x0 + 0.6, top + 5.3, f"Clear height {site.clear_height_m:g} m", size=0.58, fill=INK_SOFT)
    svg.text(x0 + 0.6, top + 7.4, "Center P Match", size=0.58, weight=600)
    svg.text(right - 0.6, top + 7.4, "Sketch, not for construction", size=0.5, fill=INK_SOFT, anchor="end")


def render_plan(site: Site, match: Match, *, number: int = 1, detailed: bool = True) -> str:
    """Return an SVG concept plan of `match` laid out in `site`."""
    pid = f"{match.slug}-{'sheet' if detailed else 'thumb'}"
    svg = _Svg(pid)
    tones = _tones(match)
    if detailed:
        left, top = -6.6, -6.6
        panel_x = site.width_m + 4.0
        width = panel_x + 21.0 + 1.0 - left
        height = site.depth_m + 4.2 - top
        svg.rect(left, top, width, height, fill=SHEET)
        _grid_and_dimensions(svg, site)
    else:
        left, top = -0.8, -0.8
        width, height = site.width_m + 1.6, site.depth_m + 1.6

    svg.rect(0, 0, site.width_m, site.depth_m, fill=FLOOR)
    _zones(svg, match, tones, detailed)
    _shell(svg, site, detailed)
    _zone_labels(svg, match, detailed)
    if detailed:
        _scale_and_north(svg, site)
        _sheet_panel(svg, site, match, tones, number, panel_x)

    px_per_m = 16 if detailed else 9
    label = (
        f"Concept floor plan for {match.name.lower()} in {site.name}"
        + (", with area schedule and title block" if detailed else "")
    )
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{_n(left)} {_n(top)} {_n(width)} {_n(height)}" '
        f'width="{round(width * px_per_m)}" height="{round(height * px_per_m)}" '
        f'font-family="{FONT}"><title>{escape(label)}</title>'
        + _defs(pid)
        + "".join(svg.parts)
        + "</svg>"
    )

"""Stick-figure scene of the sports Center P supports, for the banner.

Drawn after the team's hand sketch of the banner. Each part is the inner
markup of an SVG drawing 48 units high and as wide as it needs: the figure in
ink (`f`), the equipment in pine (`k`), with `b` for solid balls and marks,
`c` for fine lines such as chains and `t` for dotted flight lines. Things
further away sit higher and are smaller.

`SCENE` lists the parts in banner order, each with a size, a slight tilt and
whether it hangs from the top or stands on the bottom of the banner, so they
zigzag loosely like the sketch; the shooter in the lower row aims at the
plates in the upper one. The banner spreads them across the window
(ui/blocks.py, ui/theme.css). `part_data_uri` turns one into an SVG data URI
for an <img>: st.html's sanitizer removes inline SVG.
"""

from base64 import b64encode
from typing import Literal, NamedTuple

HEIGHT = 48

# Stroke widths in scene units, the same for every part whatever its scale.
FIGURE_STROKE = 2.8
KIT_STROKE = 2.1
TRAIL_STROKE = 1.4

STYLE = (
    "*{fill:none;stroke-linecap:round;stroke-linejoin:round}"
    ".f{stroke:#040F0F}.k{stroke:#14453D}.b{fill:#14453D;stroke:none}"
)


class Pictogram(NamedTuple):
    width: int
    markup: str


class Placement(NamedTuple):
    part: str
    row: Literal["top", "bottom", "both"]
    scale: float  # height in banner rows; the banner is 2.3 rows high
    tilt: float = 0  # degrees, clockwise


PICTOGRAMS: dict[str, Pictogram] = {
    # Putting next to a lane that runs away from the player: an obstacle
    # halfway, the hole and its flag at the far end.
    "Minigolf": Pictogram(
        60,
        """
        <circle class="f" cx="9" cy="10" r="3.5"/>
        <path class="f" d="M9 14 L9 28 M9 28 L6 44 M9 28 L13 44 M9 17 L13 26"/>
        <path class="k" d="M13 26 L17 42 L20 42"/>
        <circle class="k b" cx="23.5" cy="42.5" r="1.6"/>
        <path class="k" d="M27 44 L46 8 L56 8 L38 44"/>
        <path class="k" d="M40 24 L44 25 L43.4 28.6 L39.4 27.6 Z"/>
        <ellipse class="k" cx="49" cy="12.5" rx="2" ry="1"/>
        <path class="k" d="M49 12.5 L49 1.5 L54 3.5 L49 5.5"/>
        """,
    ),
    # Leaning over the table with the cue, two balls ahead.
    "Billiards": Pictogram(
        52,
        """
        <circle class="f" cx="28" cy="17.5" r="3.5"/>
        <path class="f" d="M8 44 L11 28 L14 44 M11 28 L24.5 20.5 M24.5 20.5 L32 29.5 M24.5 20.5 L17 23.8"/>
        <path class="k" d="M12 22.6 L37 28.4 M22 31 L50 31 M24 31 L24 44 M48 31 L48 44"/>
        <circle class="k b" cx="41" cy="29.2" r="1.6"/>
        <circle class="k b" cx="46" cy="29.2" r="1.6"/>
        """,
    ),
    # A boule held at the chest; two boules and the jack lie further off.
    "Boule": Pictogram(
        48,
        """
        <circle class="f" cx="10" cy="12" r="3.5"/>
        <path class="f" d="M10 16 L11 30 M11 30 L6 44 M11 30 L16 44 M10 19 L14.5 24 L17 21 M10 19 L6 27"/>
        <circle class="k b" cx="19" cy="20" r="2.4"/>
        <path class="k t" d="M22 17 Q28 10 33 16"/>
        <circle class="k b" cx="36" cy="20" r="1.8"/>
        <circle class="k b" cx="44" cy="19" r="1.8"/>
        <circle class="k b" cx="40" cy="23" r="0.9"/>
        """,
    ),
    # Stride, bow held out in front, the arrow drawn back to the face.
    "Archery": Pictogram(
        40,
        """
        <circle class="f" cx="13" cy="10" r="3.5"/>
        <path class="f" d="M13 14 L13 28 M13 28 L8 44 M13 28 L19 44 M13 17 L27 17 M13 17 L9 13.5 L17 16.5"/>
        <path class="k" d="M24.5 5 Q33 17 24.5 29 M24.5 5 L17 17 L24.5 29 M17 17 L36 17 M33.5 15 L36 17 L33.5 19"/>
        """,
    ),
    # On the casting platform, the line out to the target rings on the
    # ground: two far ones, one nearer.
    "Casting": Pictogram(
        60,
        """
        <circle class="f" cx="9" cy="10" r="3.5"/>
        <path class="f" d="M9 14 L10 30 M10 30 L7 41.5 M10 30 L14 41.5 M9.5 18 L16 20"/>
        <ellipse class="k" cx="10.5" cy="43" rx="7.5" ry="1.8"/>
        <path class="k" d="M16 20 L28 7"/>
        <path class="k t" d="M28 7 Q50 6 51 37"/>
        <ellipse class="k" cx="33" cy="29" rx="3.2" ry="1.1"/>
        <ellipse class="k" cx="42" cy="27.5" rx="3.2" ry="1.1"/>
        <ellipse class="k" cx="51" cy="40" rx="5" ry="1.7"/>
        """,
    ),
    # Wound up for a backhand, the disc held out flat.
    "Disc golf": Pictogram(
        38,
        """
        <circle class="f" cx="12" cy="10" r="3.5"/>
        <path class="f" d="M12 14 L13 29 M13 29 L8 44 M13 29 L19 44 M12 17 L21.5 20 M12 17 L6 23"/>
        <ellipse class="k" cx="27.5" cy="20" rx="6.5" ry="2.4"/>
        <path class="k" d="M22 19.4 Q27.5 21.4 33 19.4"/>
        """,
    ),
    # Rifle shouldered and raised towards the targets in the upper row.
    "Shooting sports": Pictogram(
        34,
        """
        <circle class="f" cx="10" cy="13" r="3.5"/>
        <path class="f" d="M10 17 L9 31 M9 31 L5 44 M9 31 L14 44 M10 20 L19 15 M10 20 L13 19"/>
        <path class="k" d="M7 21.5 L31 8.5"/>
        """,
    ),
    # A disc golf basket: the chains hang from the band at the top into
    # the tray, all on one pole.
    "Basket": Pictogram(
        26,
        """
        <path class="k" d="M13 4 L13 44 M8 44 L18 44"/>
        <ellipse class="k" cx="13" cy="8" rx="9" ry="2.4"/>
        <path class="k c" d="M5 9.5 Q9 16 11.5 23 M21 9.5 Q17 16 14.5 23 M9 10.3 Q11.5 16 12.4 23 M17 10.3 Q14.5 16 13.6 23"/>
        <ellipse class="k" cx="13" cy="24" rx="10" ry="2.4"/>
        <path class="k" d="M3 24 L6 31 L20 31 L23 24"/>
        """,
    ),
    # A ringed board on legs, and a rail of five knock-down plates, the
    # first two already hit.
    "Plate targets": Pictogram(
        58,
        """
        <rect class="k" x="2" y="4" width="15" height="15"/>
        <circle class="k" cx="9.5" cy="11.5" r="4.5"/>
        <circle class="k b" cx="9.5" cy="11.5" r="1.4"/>
        <path class="k" d="M5 19 L3 30 M14 19 L16 30"/>
        <path class="k" d="M22 28 L57 28 M24 28 L24 32 M55 28 L55 32"/>
        <circle class="k b" cx="26" cy="23" r="2.6"/>
        <circle class="k b" cx="32.5" cy="23" r="2.6"/>
        <circle class="k" cx="39" cy="23" r="2.6"/>
        <circle class="k" cx="45.5" cy="23" r="2.6"/>
        <circle class="k" cx="52" cy="23" r="2.6"/>
        """,
    ),
}


SCENE: tuple[Placement, ...] = (
    Placement("Minigolf", "both", 2.2),
    Placement("Billiards", "top", 1.3, -3),
    Placement("Boule", "bottom", 1.25, 3),
    Placement("Archery", "top", 1.25, 4),
    Placement("Casting", "bottom", 1.4, -2),
    Placement("Disc golf", "bottom", 1.3, -5),
    # Ahead of the disc golf player, who throws towards it.
    Placement("Basket", "top", 1.2, -3),
    Placement("Shooting sports", "bottom", 1.3, 2),
    # Up and to the right of the shooter, in line with the rifle.
    Placement("Plate targets", "top", 1.25, 3),
)


def _style(scale: float) -> str:
    """Stroke widths for a part drawn `scale` rows high, so all parts match."""
    return (
        f"{STYLE}"
        f".f{{stroke-width:{FIGURE_STROKE / scale:.3f}}}"
        f".k{{stroke-width:{KIT_STROKE / scale:.3f}}}"
        f".c{{stroke-width:{TRAIL_STROKE / scale:.3f}}}"
        f".t{{stroke-width:{TRAIL_STROKE / scale:.3f};"
        f"stroke-dasharray:{2 / scale:.3f} {4 / scale:.3f}}}"
    )


def svg_data_uri(markup: str, width: float, height: float) -> str:
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}">{markup}</svg>'
    return "data:image/svg+xml;base64," + b64encode(svg.encode()).decode()


def part_data_uri(placement: Placement) -> str:
    drawing = PICTOGRAMS[placement.part]
    markup = f"<style>{_style(placement.scale)}</style>{drawing.markup}"
    return svg_data_uri(markup, drawing.width, HEIGHT)

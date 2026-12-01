"""Plan reading: one Claude call per image -> is it a plan, its spaces, and their sizes.

Sizes come from two places, in this order of trust:
1. printed on the plan (dimension labels, area labels, "UNDERTAK 9,9 M") -> read by Claude
2. measured with the plan's scale -> Claude only marks WHERE things are (boxes, scale bar ends);
   the arithmetic is done here in code:
     metres per pixel = printed size of a space / its box in pixels   (preferred, most accurate)
                      or scale bar length / scale bar in pixels        (fallback)
     size of any other space = its box in pixels x metres per pixel   (approximate)
"""

from __future__ import annotations

import base64
import io
import math
import os
from concurrent.futures import ThreadPoolExecutor
from statistics import median

from PIL import Image
from pydantic import BaseModel, Field

from . import llm
from .extract import _to_png_item
from .models import ImageItem, MeasuredSpace, PlanReading, PlanResult, PlanSpace

PROMPT_VERSION = "plan-v2"
VISION_PX = 1568          # images are sent at this long side (smaller ones are enlarged)
LOW_RES_PX = 1200         # originals below this: printed digits may be misread -> warning
SHAPE_TOLERANCE = 0.15    # printed size vs drawn shape / vs other printed spaces
EFFORT = os.getenv("CENTERP_PLAN_EFFORT", "low")
CONTEXT_CHARS = 2000
PLAN_TYPES = {"floor_plan", "site_plan", "building_drawing", "section", "plan_map"}

SYSTEM_PROMPT = """\
You read ONE image (usually a floor plan or site plan from Swedish municipal/venue material) \
for a tool that checks whether halls, rooms or outdoor areas can host precision sports.

1. is_plan=true only for floor plans, site plans, building drawings, sections and plan maps. \
Photos, renderings, logos, charts: is_plan=false and no spaces.

2. For a plan, list the spaces that matter: every hall, sports hall, large room and outdoor \
area (pitch, yard, lawn), plus support rooms sports need (storage FRD/förråd, changing OMKL, \
WC/RWC, showers). Skip corridors, shafts, technical rooms, small offices. For each space:
- name exactly as printed ("HALL B", "IDROTTSHALL", "FÖRRÅD"), or a short description if unlabelled
- sport_candidate + one-sentence reason: true for a sports hall or a large open room/area with \
no columns drawn inside
- length_m, width_m, area_m2, ceiling_height_m ONLY if the number is printed (dimension label, \
area label, room schedule, "UNDERTAK 9,9 M"). Decimal comma -> point. Length = longer side. Put \
the labels you used, verbatim, in printed_labels. Never estimate these numbers yourself.
- box: a tight box around the space's FLOOR AREA (inside the walls), as fractions of the image \
width and height (0 = left/top, 1 = right/bottom). Give it for every space you list; be precise, \
sizes are measured from it.
- obstacles: columns/pillars/inner walls drawn INSIDE the space, or "no columns drawn"; null if unclear.
- surface (only if printed), support_nearby (labelled support rooms right next to it).

3. scale: the printed scale text if any ("1:200", "10 meter"). scale_bar: if a scale bar is \
drawn, the metres it stands for and the exact start and end points of the bar (fractions of \
image width/height).

4. other_facts: other printed facts for sport use, verbatim (entrances, HISS, ramps, RWC, \
parking, "utomhus", level names). Keep it short.

Page text, if given, only helps you read names; do not copy numbers from it.
"""


def read_plan(item: ImageItem, context: str = "", use_cache: bool = True) -> PlanReading:
    context = context[:CONTEXT_CHARS]
    where = f"file {item.file}" + (f", page {item.page}" if item.page else " (image file)")
    user_text = f"Image from {where}." + (f"\n\n<page_text>\n{context}\n</page_text>" if context else "")
    reading = llm.parse(
        label=f"{item.image_id} plan",
        system=SYSTEM_PROMPT,
        content=[
            {"type": "image", "source": {"type": "base64", "media_type": item.media_type, "data": item.data_b64}},
            {"type": "text", "text": user_text},
        ],
        schema=PlanReading,
        cache_key=["plan", PROMPT_VERSION, EFFORT, item.sha256, context],
        use_cache=use_cache,
        max_tokens=16000,
        effort=EFFORT,
    )
    if reading.image_type not in PLAN_TYPES:        # hard rule: only plan types count as plans
        reading = reading.model_copy(update={"is_plan": False})
    if not reading.is_plan:
        reading = reading.model_copy(update={"spaces": []})
    return reading


# ---- small images: enlarge before reading; zoom into halls whose sizes were not read ----
def _image(item: ImageItem) -> Image.Image:
    return Image.open(io.BytesIO(base64.standard_b64decode(item.data_b64))).convert("RGB")


def _enlarged(item: ImageItem) -> ImageItem:
    """Small screenshots: more pixels per character helps reading small labels (no extra call)."""
    if max(item.width, item.height) >= VISION_PX:
        return item
    img = _image(item)
    s = VISION_PX / max(img.size)
    big = img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)
    return _to_png_item(big, image_id=item.image_id, file=item.file, page=item.page,
                        origin=item.origin, page_kind=item.page_kind)


class _ZoomRead(BaseModel):
    labels: list[str] = Field(description="Printed dimension labels you can actually read, verbatim")
    length_m: float | None = Field(default=None, description="Printed length of THIS space, if legible")
    width_m: float | None = Field(default=None, description="Printed width of THIS space, if legible")


ZOOM_PROMPT = ("You read printed dimension labels on an enlarged crop of a floor plan (LÄNGDMÅTT, "
               "BREDDMÅTT, length x width, '42 x 21 m'). Only copy text that is actually legible; "
               "never guess digits. Length is the longer side.")


def _zoom(item: ImageItem, space: PlanSpace, use_cache: bool) -> _ZoomRead | None:
    """Crop the space (+15% margin), enlarge it, read only its printed length/width."""
    b = space.box
    img = _image(item)
    w, h = img.size
    mx, my = abs(b.x1 - b.x0) * 0.15, abs(b.y1 - b.y0) * 0.15
    box = (int(max(0, min(b.x0, b.x1) - mx) * w), int(max(0, min(b.y0, b.y1) - my) * h),
           int(min(1, max(b.x0, b.x1) + mx) * w), int(min(1, max(b.y0, b.y1) + my) * h))
    crop = img.crop(box)
    if min(crop.size) < 10:
        return None
    s = VISION_PX / max(crop.size)
    crop = crop.resize((round(crop.width * s), round(crop.height * s)), Image.LANCZOS)
    buf = io.BytesIO()
    crop.save(buf, format="PNG")
    try:
        return llm.parse(
            label=f"{item.image_id} zoom {space.name}", system=ZOOM_PROMPT,
            content=[{"type": "image", "source": {"type": "base64", "media_type": "image/png",
                                                  "data": base64.b64encode(buf.getvalue()).decode()}},
                     {"type": "text", "text": f'This crop shows the space "{space.name}". Read its printed length and width.'}],
            schema=_ZoomRead, cache_key=["zoom", PROMPT_VERSION, EFFORT, item.sha256, space.name, str(box)],
            use_cache=use_cache, max_tokens=4000, effort=EFFORT,
        )
    except llm.LLMError:
        return None


# ---- measuring with the plan's scale (pure arithmetic) ---------------------------
def _box_px(space: PlanSpace, w: int, h: int) -> tuple[float, float] | None:
    """(long side, short side) of the space's box in pixels."""
    b = space.box
    if b is None:
        return None
    dx, dy = abs(b.x1 - b.x0) * w, abs(b.y1 - b.y0) * h
    if dx < 5 or dy < 5:
        return None
    return max(dx, dy), min(dx, dy)


def _round_half(x: float) -> float:
    return round(x * 2) / 2


def _off(a: float, b: float) -> float:
    return abs(a - b) / ((a + b) / 2)


def measure(reading: PlanReading, w: int, h: int) -> tuple[str | None, str | None, list[MeasuredSpace], list[str]]:
    """Returns (scale method, scale check, measured spaces, rejected printed sizes).

    Printed sizes are checked against the drawing before they are trusted:
    1. shape: length/width must have the same metres-per-pixel along both sides of the box
    2. agreement: all printed spaces must imply the same scale (median wins)
    A printed size that fails is dropped from the reading (likely a misread digit).
    """
    rejected: list[str] = []
    calib: dict[str, float] = {}
    for sp in reading.spaces:
        px = _box_px(sp, w, h)
        if not (px and sp.length_m and sp.width_m):
            continue
        a, b = sp.length_m / px[0], sp.width_m / px[1]
        if _off(a, b) > SHAPE_TOLERANCE:
            rejected.append(f"{sp.name}: printed {sp.length_m:g} x {sp.width_m:g} m does not match its shape on the plan")
            continue
        calib[sp.name] = (a + b) / 2
    from_print = median(calib.values()) if calib else None
    if from_print:
        for name, m in list(calib.items()):
            if _off(m, from_print) > SHAPE_TOLERANCE:
                rejected.append(f"{name}: printed size implies a different scale than the other halls")
                del calib[name]
        from_print = median(calib.values()) if calib else None
    bad = {r.split(":")[0] for r in rejected}
    for sp in reading.spaces:                           # misread sizes must not reach the site card
        if sp.name in bad:
            sp.length_m = sp.width_m = sp.area_m2 = None

    from_bar = None
    bar = reading.scale_bar
    if bar and bar.length_m > 0:
        bar_px = math.hypot((bar.x1 - bar.x0) * w, (bar.y1 - bar.y0) * h)
        if bar_px > 10:
            from_bar = bar.length_m / bar_px

    m_per_px = from_print or from_bar
    if m_per_px is None:
        return None, None, [], rejected
    method = f"calibrated on printed sizes of {', '.join(calib)}" if from_print else "scale bar"
    check = f"scale bar and printed sizes differ by {_off(from_bar, from_print):.0%}" if from_print and from_bar else None

    measured = []
    for sp in reading.spaces:
        if sp.length_m is not None and sp.width_m is not None:
            continue                                    # printed sizes always win
        px = _box_px(sp, w, h)
        if not px:
            continue
        length, width = _round_half(px[0] * m_per_px), _round_half(px[1] * m_per_px)
        if not (1 <= length <= 500):                    # sanity range for a hall/room/area
            continue
        measured.append(MeasuredSpace(name=sp.name, length_m=length, width_m=width,
                                      area_m2=round(length * width)))
    return method, check, measured, rejected


def read_and_measure(item: ImageItem, context: str = "", use_cache: bool = True) -> PlanResult:
    low_res = max(item.width, item.height) < LOW_RES_PX
    item = _enlarged(item)
    reading = read_plan(item, context, use_cache=use_cache)
    if not reading.is_plan:
        return PlanResult(image_id=item.image_id, file=item.file, page=item.page, reading=reading)

    # zoom into sport halls whose printed length/width were not read (in parallel, ~3 s each)
    todo = [sp for sp in reading.spaces
            if sp.sport_candidate and sp.box and (sp.length_m is None or sp.width_m is None)][:4]
    if todo:
        with ThreadPoolExecutor(max_workers=len(todo)) as pool:
            zooms = list(pool.map(lambda sp: _zoom(item, sp, use_cache), todo))
        for sp, z in zip(todo, zooms):
            if z and z.length_m and z.width_m:
                sp.length_m, sp.width_m = max(z.length_m, z.width_m), min(z.length_m, z.width_m)
                sp.printed_labels = list(dict.fromkeys(sp.printed_labels + z.labels))

    method, check, measured, rejected = measure(reading, item.width, item.height)
    return PlanResult(image_id=item.image_id, file=item.file, page=item.page, reading=reading,
                      scale_method=method, scale_check=check, measured=measured,
                      low_resolution=low_res, rejected=rejected)


# ---- one source line per space for structuring (R1, R2, ...) ----------------------
def _num(x: float) -> str:
    return f"{x:g}"


def space_source_text(space: PlanSpace, plan_name: str) -> str:
    parts = [f'plan "{plan_name}": space "{space.name}" ({space.kind}, {space.setting})',
             f"sport candidate: {'yes' if space.sport_candidate else 'no'} - {space.sport_reason}"]
    sizes = []
    if space.length_m is not None and space.width_m is not None:
        sizes.append(f"{_num(space.length_m)} x {_num(space.width_m)} m")
    elif space.length_m is not None or space.width_m is not None:
        sizes.append(f"length {space.length_m} m, width {space.width_m} m")
    if space.area_m2 is not None:
        sizes.append(f"area {_num(space.area_m2)} m2")
    if space.ceiling_height_m is not None:
        sizes.append(f"ceiling height {_num(space.ceiling_height_m)} m")
    if sizes:
        parts.append("printed sizes: " + ", ".join(sizes))
    if space.printed_labels:
        parts.append("labels: " + "; ".join(f'"{lbl}"' for lbl in space.printed_labels))
    if space.obstacles:
        parts.append(f"obstacles: {space.obstacles}")
    if space.surface:
        parts.append(f"surface: {space.surface}")
    if space.support_nearby:
        parts.append("support rooms next to it: " + ", ".join(space.support_nearby))
    return "; ".join(parts)


def measured_source_text(m: MeasuredSpace, plan_name: str, method: str) -> str:
    return (f'plan "{plan_name}": space "{m.name}" measured on the plan ({method}): '
            f"ca {_num(m.length_m)} x {_num(m.width_m)} m, ca {_num(m.area_m2)} m2 (approximate)")

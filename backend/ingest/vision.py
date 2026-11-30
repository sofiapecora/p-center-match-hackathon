"""Image selection: keep only plans/drawings of the site or building. Content is not extracted here."""

from __future__ import annotations

from . import llm
from .models import KEEP_IMAGE_TYPES, ImageItem, ImageSelection

PROMPT_VERSION = "select-v2"          # bump when the prompt changes -> cache miss
CONTEXT_CHARS = 2000                  # page text sent alongside the image as context

SYSTEM_PROMPT = """\
You screen images from Swedish municipal documents (detailed plans, planning programmes, \
building drawings, venue factsheets, premises plans) for a tool that matches sites to \
precision sports (minigolf, billiards, pétanque, archery, casting, flying disc, shooting).

For ONE image, classify `image_type` and decide whether to keep it.

Keep (relevant=true) ONLY plans and drawings of a site, area or building:
- floor_plan: planritning / floor layout of halls, rooms, levels
- site_plan: situationsplan, area layout, outdoor site layout
- building_drawing: fasad, elevation, other architectural drawing
- section: sektion / cross-section
- plan_map: plankarta, detaljplan map, zoning map, area map with boundaries

Drop (relevant=false) everything else, including:
- photos of any kind: people doing sports, events, interiors, exteriors, aerial photos
- logos, cover art, icons, decorative graphics, illustrations/renderings (visionsbilder)
- charts, diagrams and tables that are not a plan of a place

Only classify. Do not extract or describe values from the image. The page text given with \
the image is context only.
"""


def select_image(item: ImageItem, context: str = "", use_cache: bool = True) -> ImageSelection:
    context = context[:CONTEXT_CHARS]
    where = f"file {item.file}" + (f", page {item.page}" if item.page else "")
    user_text = f"Image from {where} (detected page kind: {item.page_kind or 'image file'})."
    if context:
        user_text += f"\n\n<page_text>\n{context}\n</page_text>"

    sel = llm.parse(
        label=item.image_id,
        system=SYSTEM_PROMPT,
        content=[
            {"type": "image", "source": {"type": "base64", "media_type": item.media_type, "data": item.data_b64}},
            {"type": "text", "text": user_text},
        ],
        schema=ImageSelection,
        cache_key=["image", PROMPT_VERSION, item.sha256, context],
        use_cache=use_cache,
        max_tokens=4000,
    )
    # Hard rule in code too: only plan/drawing types survive, whatever `relevant` says.
    if sel.relevant and sel.image_type not in KEEP_IMAGE_TYPES:
        sel = sel.model_copy(update={
            "relevant": False,
            "reason": f"[not a plan/drawing: {sel.image_type}] {sel.reason}",
        })
    return sel

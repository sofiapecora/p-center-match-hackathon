"""Image Parsing Agent: runs on each kept plan/drawing and returns a plain-text report.

The prompt lives in prompts/image_parsing_agent.md so it can be edited without touching code.
"""

from __future__ import annotations

from pathlib import Path

from . import llm
from .models import ImageItem, ImageReport

PROMPT_FILE = Path(__file__).parent / "prompts" / "image_parsing_agent.md"
CONTEXT_CHARS = 12000


def _strip_fence(text: str) -> str:
    """The prompt shows the format inside a ``` block; drop it if the model copies the fence."""
    lines = text.strip().splitlines()
    if lines and lines[0].startswith("```"):
        lines = lines[1:]
    if lines and lines[-1].strip() == "```":
        lines = lines[:-1]
    return "\n".join(lines).strip()


def parse_plan_image(
    item: ImageItem,
    context_text: str,
    requirements_json: str | None = None,
    use_cache: bool = True,
) -> ImageReport:
    system = PROMPT_FILE.read_text()
    context_text = context_text[:CONTEXT_CHARS]
    image_ref = "whole page" if item.origin == "page_render" else item.image_id
    user = (
        f"ID: {item.image_id}\n"
        f"Source PDF: {item.file if item.page else '?'}\n"
        f"PDF page: {item.page or '?'}\n"
        f"Image: {image_ref}\n\n"
        f"CONTEXT_TEXT:\n{context_text or '(none)'}\n\n"
        f"REQUIREMENTS: {requirements_json or 'none provided - use the fallback values.'}\n\n"
        "CODE_TOOL: not available."
    )
    report = llm.text(
        label=f"{item.image_id} image parsing agent",
        system=system,
        content=[
            {"type": "image", "source": {"type": "base64", "media_type": item.media_type, "data": item.data_b64}},
            {"type": "text", "text": user},
        ],
        cache_key=["image_agent", system, item.sha256, user],
        use_cache=use_cache,
        max_tokens=32000,
    )
    return ImageReport(
        image_id=item.image_id, file=item.file, page=item.page,
        image_type=item.selection.image_type if item.selection else None,
        report=_strip_fence(report),
    )

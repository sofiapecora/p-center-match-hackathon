import xml.etree.ElementTree as ET

import pytest

from utils.matching import Match, mock_match
from utils.plans import render_plan

RESULT = mock_match("An old warehouse")
SITE = RESULT.site


def view_box_width(svg: str) -> float:
    return float(ET.fromstring(svg).attrib["viewBox"].split()[2])


@pytest.mark.parametrize("detailed", [True, False], ids=["sheet", "thumbnail"])
@pytest.mark.parametrize("match", RESULT.matches, ids=lambda m: m.slug)
def test_plan_is_valid_svg(match: Match, detailed: bool) -> None:
    root = ET.fromstring(render_plan(SITE, match, detailed=detailed))

    assert root.tag == "{http://www.w3.org/2000/svg}svg"


def test_sheet_has_area_schedule_and_escaped_names() -> None:
    match = RESULT.matches[0]
    svg = render_plan(SITE, match, number=1, detailed=True)

    assert "AREA SCHEDULE" in svg
    assert "MATCH 1" in svg
    assert "Minigolf &amp; casting" in svg
    for zone in match.zones:
        if zone.kind != "circulation":
            assert f"{zone.area:,.0f} m²" in svg


def test_thumbnail_shows_only_the_building() -> None:
    match = RESULT.matches[0]
    sheet = render_plan(SITE, match, detailed=True)
    thumbnail = render_plan(SITE, match, detailed=False)

    assert view_box_width(thumbnail) < view_box_width(sheet)
    assert "AREA SCHEDULE" not in thumbnail
    assert "MINIGOLF" in thumbnail

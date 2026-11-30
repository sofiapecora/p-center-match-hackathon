import xml.etree.ElementTree as ET

from ui import blocks, pictograms
from utils.matching import CENTER_P_SPORTS, mock_match


def test_every_sport_has_a_pictogram() -> None:
    assert set(pictograms.sports()) == set(CENTER_P_SPORTS)


def test_pictograms_are_valid_svg() -> None:
    for sport in pictograms.sports():
        root = ET.fromstring(pictograms.svg(sport))
        assert root.tag.endswith("svg")
        assert root.get("viewBox") == "0 0 24 24"


def test_pictogram_css_has_no_less_than_sign() -> None:
    # st.html drops a whole style element whose text contains one.
    css = pictograms.css()
    assert "<" not in css
    assert all(f".cpm-pict-{pictograms.slug(s)}{{" in css for s in CENTER_P_SPORTS)


def test_lineup_numbers_the_sports_in_order() -> None:
    html = blocks.lineup(CENTER_P_SPORTS)
    assert html.startswith('<ol class="cpm-lineup">')
    for n, sport in enumerate(CENTER_P_SPORTS, start=1):
        assert f'<span class="cpm-shirt" aria-hidden="true">{n}</span>' in html
        assert f"cpm-pict-{pictograms.slug(sport)}" in html


def test_match_heads_show_their_sports() -> None:
    for match in mock_match("x").matches:
        for head in (blocks.sheet_card_head(match), blocks.detail_head(match)):
            assert all(f"cpm-pict-{pictograms.slug(s)}" in head for s in match.sports)


def test_flight_carries_its_duration() -> None:
    assert "--cpm-flight-s: 1.75s" in blocks.flight(1.75)

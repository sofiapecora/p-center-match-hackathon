from ui.blocks import banner
from ui.pictograms import PICTOGRAMS, SCENE
from utils.matching import CENTER_P_SPORTS


def test_every_sport_is_in_the_banner_scene() -> None:
    assert set(CENTER_P_SPORTS) <= {p.part for p in SCENE}


def test_scene_places_only_known_parts() -> None:
    assert {p.part for p in SCENE} <= set(PICTOGRAMS)


def test_parts_fit_in_their_rows() -> None:
    # The scene is 2.3 rows high: a "both" part may fill it. Top and bottom
    # parts alternate, so they may overlap in height but must leave a gap.
    for p in SCENE:
        assert p.scale <= (2.3 if p.row == "both" else 1.5), p.part


def test_banner_names_every_sport_for_screen_readers() -> None:
    html = banner()
    for sport in CENTER_P_SPORTS:
        assert sport.lower() in html

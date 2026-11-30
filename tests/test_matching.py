from itertools import combinations

import pytest

from utils.matching import SPORT_KINDS, Match, Zone, mock_match, request_id

RESULT = mock_match("An old warehouse", ["plan.jpg"])
SITE = RESULT.site
MATCHES = pytest.mark.parametrize("match", RESULT.matches, ids=lambda m: m.slug)


def overlap(a: Zone, b: Zone) -> float:
    dx = min(a.x + a.w, b.x + b.w) - max(a.x, b.x)
    dy = min(a.y + a.h, b.y + b.h) - max(a.y, b.y)
    return max(dx, 0) * max(dy, 0)


def test_three_matches_with_distinct_names_and_slugs() -> None:
    assert len(RESULT.matches) == 3
    assert len({m.name for m in RESULT.matches}) == 3
    assert len({m.slug for m in RESULT.matches}) == 3


@MATCHES
def test_zones_fit_inside_the_building(match: Match) -> None:
    for zone in match.zones:
        assert 0 <= zone.x and zone.x + zone.w <= SITE.width_m, zone.name
        assert 0 <= zone.y and zone.y + zone.h <= SITE.depth_m, zone.name


@MATCHES
def test_zones_do_not_overlap(match: Match) -> None:
    for a, b in combinations(match.zones, 2):
        assert overlap(a, b) == 0, f"{a.name} overlaps {b.name}"


@MATCHES
def test_no_column_stands_inside_a_sport_zone(match: Match) -> None:
    for zone in match.zones:
        if zone.kind not in SPORT_KINDS:
            continue
        for cx, cy in SITE.columns:
            inside = zone.x < cx < zone.x + zone.w and zone.y < cy < zone.y + zone.h
            assert not inside, f"Column at {cx}, {cy} in {zone.name}"


@MATCHES
def test_every_match_has_a_sport_zone_and_questions(match: Match) -> None:
    assert any(z.kind in SPORT_KINDS for z in match.zones)
    assert match.questions
    assert len({q.id for q in match.questions}) == len(match.questions)


@MATCHES
def test_area_figures_add_up(match: Match) -> None:
    assert 0 < match.area_used + match.area_spare <= SITE.floor_area


def test_kind_depends_on_number_of_sports() -> None:
    kinds = {m.slug: m.kind for m in RESULT.matches}
    assert kinds["minigolf-casting"] == "Combination"
    assert kinds["archery"] == "Single sport"


def test_request_id_is_stable_per_description() -> None:
    assert request_id("same text") == request_id("same text")
    assert request_id("same text").startswith("R-")


def test_facts_cite_the_drawing_when_there_is_one() -> None:
    with_drawing = {f.label: f.source for f in RESULT.facts}
    without = {f.label: f.source for f in mock_match("text").facts}

    assert with_drawing["Openings"] == "Drawing: plan.jpg"
    assert without["Openings"] == "Assumed, please confirm"

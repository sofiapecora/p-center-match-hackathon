from streamlit.testing.v1 import AppTest

from utils.matching import EXAMPLE_DESCRIPTION, mock_match

APP = "../streamlit_app.py"
MATCH_NAMES = ["Minigolf & casting", "Boule & billiards", "Archery"]


def html(at: AppTest) -> str:
    """All st.html content on the page, joined."""
    return "\n".join(el.proto.body for el in at.get("html"))


def results_app() -> AppTest:
    """App on the results page, seeded with the example result."""
    at = AppTest.from_file(APP).run()
    at.session_state["result"] = mock_match(EXAMPLE_DESCRIPTION)
    at.switch_page("app_pages/results.py").run()
    return at


def test_request_page_runs() -> None:
    at = AppTest.from_file(APP).run()

    assert not at.exception
    assert "<h1>Describe the space</h1>" in html(at)
    assert '<ol class="cpm-lineup">' in html(at)


def test_empty_request_is_rejected() -> None:
    at = AppTest.from_file(APP).run()
    at.button(key="find").click().run()

    assert at.warning[0].value.startswith("Add a short description")
    assert at.session_state["result"] is None


def test_request_leads_to_results() -> None:
    at = AppTest.from_file(APP, default_timeout=15).run()
    at.button(key="fill_example").click().run()
    at.button(key="find").click().run()

    assert not at.exception
    assert at.session_state["result"].description == EXAMPLE_DESCRIPTION
    assert "Former Bergs Möbler warehouse</h1>" in html(at)


def test_results_without_request_show_empty_state() -> None:
    at = AppTest.from_file(APP).run()
    at.switch_page("app_pages/results.py").run()

    assert not at.exception
    assert "<h1>No matches yet</h1>" in html(at)


def test_top_bar_has_overview_and_one_tab_per_match() -> None:
    at = results_app()

    assert not at.exception
    assert [tab.label for tab in at.tabs] == ["Overview", *MATCH_NAMES]
    page = html(at)
    assert all(f"<h3>{name.replace('&', '&amp;')}</h3>" in page for name in MATCH_NAMES)


def test_card_button_opens_the_match_tab() -> None:
    at = results_app()
    at.button(key="open_archery").click().run()

    assert not at.exception
    assert at.session_state["view"] == "Archery"
    assert "<h2>Archery</h2>" in html(at)
    assert "<h2>Minigolf &amp; casting</h2>" not in html(at)


def test_answering_and_skipping_platform_questions() -> None:
    at = results_app()
    at.text_area(key="input_floor").input("About 4 mm over 3 m")
    at.button(key="answer_floor").click().run()
    at.button(key="skip_heating").click().run()

    assert not at.exception
    assert at.session_state["answers"] == {"floor": "About 4 mm over 3 m"}
    assert at.session_state["skipped"] == {"heating"}
    assert at.text_area(key="input_operator") is not None


def test_empty_answer_is_not_saved() -> None:
    at = results_app()
    at.button(key="answer_floor").click().run()

    assert at.session_state["answers"] == {}

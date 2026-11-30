"""Request page: the user describes a building or site in their own words."""

import time

import streamlit as st

from ui import blocks
from utils.matching import CENTER_P_SPORTS, EXAMPLE_DESCRIPTION, mock_match

# Short pauses so the mock analysis reads as steps. Remove with the real service.
STEP_PAUSE_S = 0.35
ANALYSIS_STEPS = 5

HELPFUL_DETAILS = (
    "Size and shape, in m² or rough dimensions",
    "Ceiling height, floor, columns",
    "What is nearby: schools, housing, transport",
    "Who should use it, and when",
    "Budget, timing, anything that rules options out",
)


def fill_example() -> None:
    st.session_state.description = EXAMPLE_DESCRIPTION


# The title spans both columns, so the columns start level: the first rule on
# the right lines up with the top of the lead on the left at any width.
with st.container(gap=24):
    st.html(blocks.page_title("Describe the space"))
    main, aside = st.columns([7, 4], gap="large")

with main:
    st.html(
        blocks.lead(
            "Is it an outdoors area, indoors or mixed? How big is it? Do you have more detailed planning documents of the space? Information about the social environment can also be helpful. Is there a school nearby, is this an area where many young families will live or do we expect more elderly people to use this space?"
        )
    )
    st.space("small")
    description = st.text_area(
        "Your description",
        key="description",
        height=300,
        placeholder=(
            "For example: an empty warehouse of about 1 500 m² next to a school. "
            "Ceiling around 6 m, concrete floor. We want something that is open in "
            "the evenings…"
        ),
    )
    files = st.file_uploader(
        "Drawings and photos",
        type=["png", "jpg", "jpeg", "webp"],
        accept_multiple_files=True,
        key="attachments",
        help="Floor plans, sections or photos of the site. Images only for now.",
    )
    with st.container(horizontal=True, vertical_alignment="center"):
        find = st.button(
            "Find matches",
            key="find",
            type="primary",
            icon=":material/arrow_forward:",
            icon_position="right",
        )
        st.button("Fill in an example", key="fill_example", type="tertiary", on_click=fill_example)

with aside:
    st.html(
        blocks.section("What helps", blocks.ruled_list(HELPFUL_DETAILS))
        # + blocks.note("Nothing is required. Missing details come back as questions.")
    )
    st.space("medium")
    st.html(
        blocks.section("Matched against", blocks.lineup(CENTER_P_SPORTS))
        # + blocks.note("The seven precision sports in Center P: the full squad.")
    )

if find:
    if not description.strip() and not files:
        with main, st.container(key="find_notice"):
            st.warning("Add a short description or at least one drawing first.")
        st.stop()

    names = [f.name for f in files]
    # The arrow lands on the target as the last step ends.
    main.html(blocks.flight(STEP_PAUSE_S * ANALYSIS_STEPS))
    with main, st.status("Reading your request…", expanded=True, type="compact") as status:
        words = len(description.split())
        st.write(f"Description: {words} words")
        time.sleep(STEP_PAUSE_S)
        st.write(
            f"Drawings and photos: {len(names)}"
            if names
            else "No drawings attached, assuming a simple rectangular plan"
        )
        time.sleep(STEP_PAUSE_S)
        st.write("Picking out size, height, floor and surroundings")
        time.sleep(STEP_PAUSE_S)
        st.write(f"Checking the {len(CENTER_P_SPORTS)} sports against them")
        time.sleep(STEP_PAUSE_S)
        st.write("Sketching layouts for the three best fits")
        time.sleep(STEP_PAUSE_S)
        status.update(label="Three options found", state="complete")

    st.session_state.result = mock_match(description, names)
    st.session_state.answers = {}
    st.session_state.skipped = set()
    st.session_state.view = "Overview"
    st.switch_page("app_pages/results.py")

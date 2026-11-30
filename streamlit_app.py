"""Center P Match Streamlit app.

Run with: uv run dev.py (or: uv run streamlit run streamlit_app.py)
Business logic lives in utils/ as plain Python modules, so it can be tested without Streamlit.
The matching is mocked for now: see utils/matching.py.
"""

from pathlib import Path

import streamlit as st

from ui import blocks, pictograms

st.set_page_config(page_title="Center P Match", page_icon=":material/adjust:", layout="wide")
# Styles for the display blocks in ui/blocks.py; a CSS-only st.html takes no space.
st.html(Path(__file__).with_name("ui") / "theme.css")
# Sport pictograms as CSS custom properties (st.html strips inline SVG).
st.html(f"<style>{pictograms.css()}</style>")
# The banner with the logo and the sports, above every page.
st.html(blocks.banner())

# Per-user state shared by both pages.
st.session_state.setdefault("result", None)
st.session_state.setdefault("answers", {})
st.session_state.setdefault("skipped", set())

request_page = st.Page(
    "app_pages/request.py",
    title="Describe a space",
    icon=":material/edit_note:",
    default=True,
    help="Describe a building or site in your own words and attach drawings or photos.",
)
results_page = st.Page(
    "app_pages/results.py",
    title="Matches",
    icon=":material/view_quilt:",
    url_path="matches",
    help="Suggested sports for the space, with a concept plan and the reasoning for each.",
)

# The flow is linear (describe, then read the matches), so the pages link to
# each other with buttons instead of a menu.
st.navigation([request_page, results_page], position="hidden").run()

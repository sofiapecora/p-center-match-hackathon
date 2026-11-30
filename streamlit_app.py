"""P-Center Match Streamlit app.

Run with: uv run dev.py (or: uv run streamlit run streamlit_app.py)
Business logic lives in utils/ as plain Python modules, so it can be tested without Streamlit.
"""

import streamlit as st

st.set_page_config(page_title="P-Center Match")
st.title("P-Center Match")

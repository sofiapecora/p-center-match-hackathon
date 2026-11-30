"""Streamlit frontend.

Run the frontend on its own with: uv run streamlit run frontend/app.py
(the backend has to be running too, see README).
"""

import httpx
import streamlit as st

# Streamlit puts this script's folder on sys.path, so sibling modules import directly.
from api_client import ApiClient

st.set_page_config(page_title="P-Center Match")
st.title("P-Center Match")


@st.cache_resource
def get_api_client() -> ApiClient:
    return ApiClient()


client = get_api_client()
try:
    status = client.health()["status"]
except httpx.HTTPError as exc:
    st.error(f"Backend not reachable at {client.base_url}: {exc}")
else:
    st.success(f"Backend status: {status}")

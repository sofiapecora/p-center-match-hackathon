"""Single-process entry point: Streamlit UI at / and the FastAPI backend at /api.

Run with: uv run serve.py
Set HOST (default 0.0.0.0) and PORT (default 8000) to change where it listens.
"""

import os
from pathlib import Path

import streamlit as st
import uvicorn
from starlette.routing import Mount

from backend.main import app as api

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8000"))

# The frontend calls the backend over HTTP; here the backend is this same process.
os.environ.setdefault("API_BASE_URL", f"http://127.0.0.1:{PORT}/api")

app = st.App(
    Path(__file__).parent / "frontend" / "app.py",
    routes=[Mount("/api", app=api)],
)

if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT)

# Architecture

Planned structure (no implementation yet):

- **Frontend:** Streamlit app in `frontend/`.
- **Backend:** FastAPI app in `backend/`.
- **Data:** plain `.txt` files in `data/`, read by the backend.
- **Tests:** pytest suite in `tests/`.

The frontend and backend communicate only over HTTP.

**Deployment:** `serve.py` runs both in a single process on one port. Streamlit's ASGI app (`st.App`) serves the UI at `/`, and the FastAPI app is mounted at `/api`. The frontend still calls the backend over HTTP, but in this setup it calls its own process.

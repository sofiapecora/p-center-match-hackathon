# Architecture

Planned structure (no implementation yet):

- **Frontend:** Streamlit app in `frontend/`.
- **Backend:** FastAPI app in `backend/`.
- **Data:** plain `.txt` files in `data/`, read by the backend.
- **Tests:** pytest suite in `tests/`.

The frontend and backend communicate only over HTTP.

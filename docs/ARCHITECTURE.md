# Architecture

Planned structure:

- **App:** a single Streamlit app, `streamlit_app.py`, that handles both the UI and the logic in one process. There is no separate backend.
- **Logic:** plain Python modules in `utils/` (`chat_service.py`, `data_store.py`, `config.py`). They don't import Streamlit, so they can be tested with plain pytest.
- **Data:** plain `.txt` files in `data/`, read by `utils/data_store.py`.
- **Tests:** pytest suite in `tests/`. Use plain pytest for the logic in `utils/`, and `streamlit.testing.v1.AppTest` for the app's UI.

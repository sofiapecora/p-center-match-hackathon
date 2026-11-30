# P-Center Match Hackathon

Center P Match is a Streamlit prototype for municipalities and building owners.
They describe a building or site in their own words, attach drawings or photos,
and the app suggests which of Center P's seven precision sports could fit there,
with a concept floor plan for each match. Center P (working name) is a joint
project of seven Swedish sports federations.

This project uses [uv](https://docs.astral.sh/uv/) to manage Python and its dependencies.

## Install uv

macOS / Linux:

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

Windows (PowerShell):

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

Or with Homebrew: `brew install uv`.

Check the installation with `uv --version`.

## Set up the project

From the project root, install the Python version and dependencies defined in `pyproject.toml` and `uv.lock`:

```bash
uv sync
```

This creates a `.venv/` folder. Run `uv sync` again after pulling changes that modify `pyproject.toml` or `uv.lock`.

## Run the app

```bash
uv run dev.py
```

The app opens at http://localhost:8501 and reruns automatically when you save a file. `dev.py` is a shortcut for `uv run streamlit run streamlit_app.py --server.runOnSave true`. Any extra arguments are passed on to Streamlit, for example `uv run dev.py --server.port 9000`.

To deploy, run the same single process on the server, listening on all interfaces:

```bash
uv run streamlit run streamlit_app.py --server.headless true --server.address 0.0.0.0 --server.port 8000
```

## Run the tests

```bash
uv run pytest
```

## Manage dependencies

Add a package (this updates `pyproject.toml` and `uv.lock`):

```bash
uv add <package>
```

Remove a package:

```bash
uv remove <package>
```

Commit both `pyproject.toml` and `uv.lock` so everyone gets the same versions.

## Project structure

```
streamlit_app.py        Streamlit app (entry point): page config, styles, banner, navigation
dev.py                  Development shortcut: uv run dev.py
app_pages/request.py    Page 1: describe a building or site, attach drawings or photos
app_pages/results.py    Page 2: matches, with an Overview tab and one tab per match
ui/blocks.py            HTML for the display-only parts of the pages (rendered with st.html)
ui/theme.css            Styles for those blocks and a few keyed containers
ui/pictograms.py        Sport line icons, loaded as CSS masks
ui/scene.py             The stick-figure scene in the banner
utils/matching.py       Result data classes and the mock matching (no backend yet)
utils/plans.py          Draws the concept floor plans as SVG
utils/chat_service.py   Empty placeholder
utils/data_store.py     Empty placeholder
utils/config.py         Empty placeholder
assets/logo.svg         Placeholder logo (Center P has no official one yet)
static/fonts/           Proxima Nova web font (from rf.se, hackathon use only)
.streamlit/config.toml  Theme: colours, font, corners
tests/                  pytest tests
docs/                   Documentation
```

The matching is mocked: every request returns the same example result
(`mock_match` in `utils/matching.py`). Replace that function with a call to the
matching service once it exists; the pages only depend on the data classes.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the app is put
together, the frontend design and the styling gotchas.

## Requirements

- Python 3.14 or newer (set by `requires-python` in `pyproject.toml`). uv downloads it automatically if it is not installed.

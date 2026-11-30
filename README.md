# P-Center Match Hackathon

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

Run everything in one process. Use this command for deployment too:

```bash
uv run serve.py
```

- UI: http://localhost:8000
- API: http://localhost:8000/api (interactive docs at http://localhost:8000/api/docs)

`serve.py` listens on `0.0.0.0:8000`. Set the `HOST` and `PORT` environment variables to change that.

Or run the backend and frontend as separate processes, for example to get auto-reload while working on the backend:

```bash
uv run uvicorn backend.main:app --reload    # API on http://localhost:8000
uv run streamlit run frontend/app.py        # UI on http://localhost:8501
```

The frontend finds the backend through the `API_BASE_URL` environment variable. It defaults to `http://localhost:8000`, and `serve.py` sets it automatically.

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
backend/   FastAPI backend
frontend/  Streamlit frontend, calls the backend over HTTP
serve.py   Runs both in one process: UI at /, API at /api
data/      Text data files (placeholder)
tests/     pytest tests
docs/      Documentation
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the planned architecture.

## Requirements

- Python 3.14 or newer (set by `requires-python` in `pyproject.toml`). uv downloads it automatically if it is not installed.

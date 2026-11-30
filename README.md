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
streamlit_app.py  Streamlit app (entry point)
dev.py            Development shortcut: uv run dev.py
utils/            Business logic as plain Python modules (placeholder)
data/             Text data files (placeholder)
tests/            pytest tests
docs/             Documentation
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the planned architecture.

## Requirements

- Python 3.14 or newer (set by `requires-python` in `pyproject.toml`). uv downloads it automatically if it is not installed.

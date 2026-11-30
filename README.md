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

This creates a `.venv/` folder with all dependencies (currently `pandas`). Run `uv sync` again after pulling changes that modify `pyproject.toml` or `uv.lock`.

## Run the code

Run scripts inside the project environment with `uv run`, without activating the virtual environment manually:

```bash
uv run main.py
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

Upgrade a package to the latest allowed version:

```bash
uv lock --upgrade-package <package>
uv sync
```

Commit both `pyproject.toml` and `uv.lock` so everyone gets the same versions.

## Useful commands

| Command | Purpose |
| --- | --- |
| `uv sync` | Install/update the environment from the lock file |
| `uv run <file.py>` | Run a script in the project environment |
| `uv add <package>` | Add a dependency |
| `uv remove <package>` | Remove a dependency |
| `uv lock` | Update `uv.lock` after editing `pyproject.toml` |
| `uv python list` | Show available Python versions |

## Requirements

- Python 3.14 or newer (set by `requires-python` in `pyproject.toml`). uv downloads it automatically if it is not installed.

"""Shared settings, read once from .env."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
REQUIREMENTS_FILE = DATA_DIR / "center_p_requirements_v1.json"

# Venue analysis (matching against the requirements data)
ANALYSIS_MODEL = os.getenv("CENTERP_MODEL", "claude-sonnet-5-5")

# Document ingestion (PDF/image parsing)
INGEST_MODEL = os.getenv("CENTERP_INGEST_MODEL", "claude-opus-5-5")
INGEST_EFFORT = os.getenv("CENTERP_INGEST_EFFORT", "high")      # low | medium | high | xhigh | max
CACHE_DIR = Path(os.getenv("CENTERP_CACHE_DIR", str(ROOT_DIR / ".cache" / "llm")))
# Server-side refusal fallback is a beta feature; proxies may not support it. Opt in with 1.
USE_FALLBACKS = os.getenv("CENTERP_USE_FALLBACKS", "0") == "1"

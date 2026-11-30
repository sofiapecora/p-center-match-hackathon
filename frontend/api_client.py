"""HTTP client for the backend API.

The frontend talks to the backend only through this module, over HTTP.
The backend URL comes from the API_BASE_URL environment variable:
- backend started on its own (uvicorn backend.main:app): http://localhost:8000, the default
- single-process deployment (serve.py): set automatically to <this server>/api
"""

import os
from typing import Any

import httpx

DEFAULT_BASE_URL = "http://localhost:8000"


class ApiClient:
    def __init__(
        self,
        base_url: str | None = None,
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.base_url = base_url or os.environ.get("API_BASE_URL", DEFAULT_BASE_URL)
        self._http = httpx.Client(base_url=self.base_url, timeout=10.0, transport=transport)

    def health(self) -> dict[str, Any]:
        response = self._http.get("/health")
        response.raise_for_status()
        return response.json()

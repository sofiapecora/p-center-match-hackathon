"""FastAPI application.

Run the backend on its own with: uv run uvicorn backend.main:app --reload
"""

from fastapi import FastAPI

from backend.routes import router

app = FastAPI(title="P-Center Match API")
app.include_router(router)

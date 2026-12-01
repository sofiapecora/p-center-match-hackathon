from fastapi import FastAPI
from fastapi.openapi.utils import get_openapi
from fastapi.responses import RedirectResponse

from backend.routes import router

app = FastAPI(title="Sports Data Chatbot API")
app.include_router(router)


@app.get("/", include_in_schema=False)
def root() -> RedirectResponse:
    return RedirectResponse("/docs")


def _mark_binary(node: object) -> None:
    """Swagger UI only shows a file picker for `format: binary`; FastAPI's OpenAPI 3.1 output
    marks uploads with `contentMediaType` instead. Add the format so /docs gets a file button."""
    if isinstance(node, dict):
        if node.get("type") == "string" and "contentMediaType" in node:
            node["format"] = "binary"
        # `UploadFile | str` (str only to tolerate empty /docs fields) -> show as a plain file field
        options = node.get("anyOf")
        if isinstance(options, list) and any("contentMediaType" in o for o in options if isinstance(o, dict)):
            node.pop("anyOf")
            node.update({"type": "string", "format": "binary"})
        for v in node.values():
            _mark_binary(v)
    elif isinstance(node, list):
        for v in node:
            _mark_binary(v)


def custom_openapi() -> dict:
    if app.openapi_schema is None:
        schema = get_openapi(title=app.title, version=app.version, routes=app.routes)
        _mark_binary(schema)
        app.openapi_schema = schema
    return app.openapi_schema


app.openapi = custom_openapi

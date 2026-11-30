import httpx
import pytest

from frontend.api_client import ApiClient


def test_health_requests_path_under_base_url() -> None:
    requested_urls = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested_urls.append(str(request.url))
        return httpx.Response(200, json={"status": "ok"})

    client = ApiClient("http://backend.test/api", transport=httpx.MockTransport(handler))

    assert client.health() == {"status": "ok"}
    assert requested_urls == ["http://backend.test/api/health"]


def test_health_raises_on_server_error() -> None:
    client = ApiClient(
        "http://backend.test",
        transport=httpx.MockTransport(lambda request: httpx.Response(500)),
    )

    with pytest.raises(httpx.HTTPStatusError):
        client.health()

from contextlib import contextmanager

import httpx
import pytest
from fastapi.testclient import TestClient

from app.api.hdrezka import get_hdrezka_client
from app.main import create_app
from app.services.hdrezka import HdrezkaClient

URL = "/api/hdrezka/lookup"


@contextmanager
def api(handler):
    app = create_app()
    transport = httpx.MockTransport(handler)

    async def override():
        async with httpx.AsyncClient(transport=transport) as http:
            yield HdrezkaClient(http)

    app.dependency_overrides[get_hdrezka_client] = override
    with TestClient(app) as client:
        assert isinstance(app.state.hdrezka_client, HdrezkaClient)
        yield client


def test_found(hdrezka_html):
    def handler(request):
        assert request.url.host == "rezka.ag"
        if request.url.path == "/search/":
            assert request.url.params["q"] == "Интерстеллар"
            return httpx.Response(200, text=hdrezka_html["search_interstellar"])
        assert request.url.path == "/films/fiction/2259-interstellar-2014.html"
        return httpx.Response(200, text=hdrezka_html["item_movie"])

    with api(handler) as client:
        response = client.get(URL, params={"title": "  Интерстеллар  "})
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "found"
    assert data["metadata"]["hdrezkaPath"] == "/films/fiction/2259-interstellar-2014.html"
    assert data["metadata"]["posterPath"].startswith("https://static.hdrezka.ac/i/")


def test_blank_title():
    with api(lambda request: pytest.fail("Unexpected HTTP request")) as client:
        response = client.get(URL, params={"title": "   "})
    assert response.status_code == 400


def test_not_found(hdrezka_html):
    def handler(request):
        assert request.url.host == "mirror.example"
        assert request.url.path == "/search/"
        return httpx.Response(200, text=hdrezka_html["search_empty"])

    with api(handler) as client:
        response = client.get(URL, params={"title": "1412354rr3", "domain": "mirror.example"})
    assert response.status_code == 200
    assert response.json()["status"] == "not_found"

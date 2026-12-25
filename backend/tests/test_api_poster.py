import asyncio
import socket

import httpx
import pytest
from fastapi.testclient import TestClient

from app.api.poster import MAX_BYTES, get_poster_http_client
from app.main import create_app

URL = "/api/poster"
CDN = "https://static.hdrezka.ac/i/test.jpg"
IMAGE = {"Content-Type": "image/jpeg"}


@pytest.fixture
def fetch():
    app = create_app()
    with TestClient(app) as client:
        def request(handler, path=CDN, domain=None):
            async def override():
                async with httpx.AsyncClient(
                    transport=httpx.MockTransport(handler), follow_redirects=True
                ) as mock:
                    yield mock

            app.dependency_overrides[get_poster_http_client] = override
            params = {"path": path}
            if domain is not None:
                params["domain"] = domain
            return client.get(URL, params=params)

        yield request
    assert app.state.poster_http_client.is_closed


@pytest.mark.parametrize("path,domain,expected", [
    (CDN, "localhost", CDN),
    ("/i/test.jpg", "mirror.example", "https://mirror.example/i/test.jpg"),
    ("/i/test.jpg", None, "https://rezka.ag/i/test.jpg"),
])
def test_poster(fetch, path, domain, expected):
    def handler(request):
        assert str(request.url) == expected
        return httpx.Response(200, headers=IMAGE, content=b"jpeg")

    response = fetch(handler, path, domain)
    assert response.status_code == 200
    assert response.content == b"jpeg"
    assert response.headers["content-type"] == "image/jpeg"
    assert response.headers["cache-control"] == "public, max-age=86400"


@pytest.mark.parametrize("path", [
    "", "http://example.org/i/test", "file:///test", "javascript:alert(1)", "i/test",
    "//example.org/i/test", "https://localhost/i/test", "https://127.0.0.1/i/test",
    "https://192.168.1.1/i/test", "https://[::1]/i/test", "https://example.org:8080/i",
    "https://user@example.org/i", "/i/../test", "/i/%2e%2e/test", "/i/a b", "/i/a\nb",
    "/i/a%00b", "https://example.org/i/../b",
])
def test_rejected_before_fetch(fetch, path):
    assert fetch(lambda _: pytest.fail("unexpected request"), path).status_code == 400


@pytest.mark.parametrize("domain", ["localhost", "127.0.0.1", "192.168.1.1", "a.example/path"])
def test_bad_relative_domain(fetch, domain):
    assert fetch(lambda _: pytest.fail("unexpected request"), "/i/test", domain).status_code == 400


def test_private_dns_answer(monkeypatch):
    async def resolve(*args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.1", 443))]

    with TestClient(create_app()) as client:
        monkeypatch.setattr(asyncio.BaseEventLoop, "getaddrinfo", resolve)
        assert client.get(URL, params={"path": CDN}).status_code == 400


@pytest.mark.parametrize("status,expected", [(404, 404), (403, 502), (500, 502), (302, 502)])
def test_upstream_status(fetch, status, expected):
    def handler(request):
        assert str(request.url) == CDN
        return httpx.Response(status, headers={"Location": "https://example.org/other"})

    assert fetch(handler).status_code == expected


@pytest.mark.parametrize("error", [httpx.ReadTimeout, httpx.ConnectError])
def test_transport_error(fetch, error):
    def handler(request):
        raise error("unavailable", request=request)

    assert fetch(handler).status_code == 502


def test_html_rejected(fetch):
    assert fetch(lambda _: httpx.Response(200, text="<html/>", headers={
        "Content-Type": "text/html",
    })).status_code == 502


def test_declared_too_large(fetch):
    def handler(request):
        return httpx.Response(200, headers={**IMAGE, "Content-Length": str(MAX_BYTES + 1)})

    assert fetch(handler).status_code == 502


@pytest.mark.parametrize("length,extra,expected", [(None, 0, 200), (None, 1, 502), ("1", 1, 502)])
def test_stream_limit(fetch, length, extra, expected):
    async def chunks():
        yield b"x" * MAX_BYTES
        if extra:
            yield b"y"
            pytest.fail("continued reading after size limit")

    headers = IMAGE if length is None else {**IMAGE, "Content-Length": length}
    response = fetch(lambda _: httpx.Response(200, headers=headers, content=chunks()))
    assert response.status_code == expected
    if expected == 200:
        assert len(response.content) == MAX_BYTES

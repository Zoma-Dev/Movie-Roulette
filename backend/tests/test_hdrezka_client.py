import asyncio
import socket

import httpx
import pytest

from app.services.hdrezka import HdrezkaClient


def lookup(handler, domain="rezka.ag", title="Интерстеллар"):
    async def run():
        transport = httpx.MockTransport(handler)
        async with httpx.AsyncClient(transport=transport, follow_redirects=True) as client:
            result = await HdrezkaClient(client).lookup(title, domain)
            assert not client.is_closed
            return result
    return asyncio.run(run())


@pytest.mark.parametrize("title", [
    "🎞️ Интерстеллар ⏰", "  🎞Интерстеллар️  ",
])
def test_clean_title(hdrezka_html, title):
    queries = []

    def handler(request):
        queries.append(request.url.params["q"])
        return httpx.Response(200, text=hdrezka_html["search_empty"])

    assert lookup(handler, title=title).status == "not_found"
    assert queries == ["Интерстеллар"]


@pytest.mark.parametrize("suffix", ["2 сезон", "3 сезон (2024)", "[ТВ-2]", "ТВ-2", "(фильм) [2014]"])
def test_empty_search_preserves_season_and_brackets_without_fallback(hdrezka_html, suffix):
    queries = []

    def handler(request):
        assert request.url.path == "/search/"
        queries.append(request.url.params["q"])
        return httpx.Response(200, text=hdrezka_html["search_empty"])

    result = lookup(handler, title=f"🎞️ Тетрадь  смерти   {suffix} ⏰")
    assert queries == [f"Тетрадь смерти {suffix}"]
    assert result.status == "not_found"


def test_no_fallback_on_blocked_search():
    def handler(request):
        assert request.url.params["q"] == "Во все тяжкие 2 сезон"
        return httpx.Response(403)

    assert lookup(handler, title="⏰ Во  все тяжкие 2 сезон").status == "error"


def test_complete_lookup_with_custom_mirror(hdrezka_html):
    paths = []

    def handler(request):
        assert request.method == "GET"
        assert request.url.scheme == "https"
        assert request.url.host == "mirror.example"
        assert request.extensions["timeout"]["connect"] == 3.0
        assert request.extensions["timeout"]["read"] == 5.0
        paths.append(request.url.path)
        if request.url.path == "/search/":
            assert dict(request.url.params) == {
                "do": "search", "subaction": "search", "q": "Интерстеллар",
            }
            return httpx.Response(200, text=hdrezka_html["search_interstellar"])
        return httpx.Response(200, text=hdrezka_html["item_movie"])

    result = lookup(handler, "Mirror.Example")
    assert paths == ["/search/", "/films/fiction/2259-interstellar-2014.html"]
    assert result.status == "found"
    assert result.metadata.ratings.hdrezka == 9.49
    assert result.metadata.poster_path.startswith("https://static.hdrezka.ac/i/")
    assert result.metadata.links.imdb.endswith("/tt0816692/")


@pytest.mark.parametrize("fixture,status", [("search_empty", "not_found"), ("item_anime", "error")])
def test_stop_after_search(hdrezka_html, fixture, status):
    calls = []

    def handler(request):
        calls.append(request.url.path)
        return httpx.Response(200, text=hdrezka_html[fixture])

    result = lookup(handler)
    assert result.status == status
    assert result.metadata is None
    assert calls == ["/search/"]


@pytest.mark.parametrize("exception,reason", [
    (httpx.ReadTimeout, "timeout"), (httpx.ConnectError, "network_error"),
])
def test_one_retry_only(exception, reason):
    calls = []

    def handler(request):
        calls.append(request.url.path)
        raise exception("unavailable", request=request)

    result = lookup(handler)
    assert (result.status, result.error) == ("error", reason)
    assert calls == ["/search/", "/search/"]


def test_recovery_on_retry(hdrezka_html):
    calls = []

    def handler(request):
        calls.append(request.url.path)
        if len(calls) == 1:
            raise httpx.ConnectError("temporary", request=request)
        return httpx.Response(200, text=hdrezka_html["search_empty"])

    assert lookup(handler).status == "not_found"
    assert len(calls) == 2


@pytest.mark.parametrize("status,headers,body,reason", [
    (403, {}, "", "access_denied"),
    (200, {"CF-Mitigated": "challenge"}, "", "access_denied"),
    (503, {}, "<title>Just a moment...</title>", "access_denied"),
    (200, {}, "<script>window._cf_chl_opt={}</script>", "access_denied"),
    (302, {"location": "https://127.0.0.1/"}, "", "http_302"),
])
def test_no_retry_or_redirect(status, headers, body, reason):
    calls = []

    def handler(request):
        calls.append(request.url)
        return httpx.Response(status, headers=headers, text=body)

    result = lookup(handler)
    assert (result.status, result.error) == ("error", reason)
    assert len(calls) == 1


@pytest.mark.parametrize("failure,requests", [(403, 2), (500, 2), (200, 2), ("timeout", 3)])
def test_partial_result_on_detail_failure(hdrezka_html, failure, requests):
    paths = []

    def handler(request):
        paths.append(request.url.path)
        if request.url.path == "/search/":
            return httpx.Response(200, text=hdrezka_html["search_interstellar"])
        if failure == "timeout":
            raise httpx.ReadTimeout("timeout", request=request)
        return httpx.Response(failure, text="<main>unexpected</main>")

    result = lookup(handler)
    assert len(paths) == requests
    assert result.status == "found"
    assert result.metadata.hdrezka_path == "/films/fiction/2259-interstellar-2014.html"
    assert result.metadata.year == 2014
    assert result.metadata.media_type == "film"
    assert result.metadata.ratings is None


@pytest.mark.parametrize("domain", [
    "", "localhost", "a.localhost", "127.0.0.1", "127.1", "10.0.0.1", "172.16.0.1",
    "192.168.1.23", "169.254.169.254", "::1", "[::1]", "https://rezka.ag", "rezka.ag/",
    "rezka.ag:443", "user@rezka.ag", "bad..example", "bad host.example",
])
def test_invalid_domain_never_sends_request(domain):
    result = lookup(lambda request: pytest.fail(str(request.url)), domain)
    assert (result.status, result.error) == ("error", "invalid_domain")


def test_private_dns_answer_is_rejected(monkeypatch):
    async def run():
        async def resolve(*args, **kwargs):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 443))]

        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", resolve)
        return await HdrezkaClient().lookup("Movie", "mirror.example")

    result = asyncio.run(run())
    assert (result.status, result.error) == ("error", "invalid_domain")


def test_default_transport_pins_address_and_preserves_tls_name(monkeypatch, hdrezka_html):
    async def run():
        async def resolve(host, port, **kwargs):
            assert (host, port) == ("mirror.example", 443)
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("1.1.1.1", 443))]

        async def send(self, request):
            assert request.url.host == "1.1.1.1"
            assert request.headers["host"] == "mirror.example"
            assert request.extensions["sni_hostname"] == "mirror.example"
            return httpx.Response(200, text=hdrezka_html["search_empty"])

        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", resolve)
        monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", send)
        return await HdrezkaClient().lookup("Movie", "mirror.example")

    assert asyncio.run(run()).status == "not_found"


def test_missing_detail_fields_preserve_search_poster_and_year(hdrezka_html):
    def handler(request):
        if request.url.path == "/search/":
            html = hdrezka_html["search_interstellar"].replace(
                "./Поиск по сайту_files/m945e8e379ae5op98c79x.jpeg", "/i/search.jpeg"
            )
            return httpx.Response(200, text=html)
        return httpx.Response(200, text='<div class="b-post"></div>')

    result = lookup(handler)
    assert result.status == "found"
    assert (result.metadata.poster_path, result.metadata.year) == ("/i/search.jpeg", 2014)

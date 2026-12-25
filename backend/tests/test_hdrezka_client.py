import asyncio
import socket

import httpx
import pytest

from app.services.hdrezka import HdrezkaClient


@pytest.fixture(autouse=True)
def default_mirrors(monkeypatch):
    monkeypatch.delenv("HDREZKA_FALLBACK_DOMAINS", raising=False)


@pytest.fixture
def single_domain(monkeypatch):
    monkeypatch.setenv("HDREZKA_FALLBACK_DOMAINS", "")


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


def test_all_mirrors_blocked_preserve_query():
    hosts = []

    def handler(request):
        hosts.append(request.url.host)
        assert request.url.params["q"] == "Во все тяжкие 2 сезон"
        return httpx.Response(403)

    assert lookup(handler, title="⏰ Во  все тяжкие 2 сезон").status == "error"
    assert hosts == ["rezka.ag", "hdrezka.ag", "hdrezka.me", "hdrezka.co"]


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
    assert calls == ["/search/"] * (1 if status == "not_found" else 4)


@pytest.mark.parametrize("exception,reason", [
    (httpx.ReadTimeout, "timeout"), (httpx.ConnectError, "network_error"),
])
def test_one_retry_only(exception, reason, single_domain):
    calls = []

    def handler(request):
        calls.append(request.url.path)
        raise exception("unavailable", request=request)

    result = lookup(handler)
    assert (result.status, result.error) == ("error", reason)
    assert calls == ["/search/", "/search/"]


def test_recovery_on_retry(hdrezka_html, single_domain):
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
def test_no_retry_or_redirect(status, headers, body, reason, single_domain):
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
    assert (result.metadata.poster_path, result.metadata.year) == ("https://rezka.ag/i/search.jpeg", 2014)


@pytest.mark.parametrize("failure", [
    401, 403, 404, 503, "timeout", "network", "login", "redirect", "captcha", "prompt",
])
def test_first_available_mirror(hdrezka_html, failure):
    calls = []

    def handler(request):
        calls.append((request.url.host, request.url.path))
        if request.url.host == "user.example":
            if failure == "timeout":
                raise httpx.ReadTimeout("timeout", request=request)
            if failure == "network":
                raise httpx.ConnectError("unavailable", request=request)
            if failure == "login":
                return httpx.Response(200, text='<form><input type="password"></form>')
            if failure == "redirect":
                return httpx.Response(302, headers={"location": "/login/"})
            if failure == "captcha":
                return httpx.Response(200, headers={"cf-mitigated": "challenge"})
            if failure == "prompt":
                return httpx.Response(200, text=(
                    '<div class="b-content__search_wrapper"><div class="b-info__page">'
                    '<div class="b-info__message">Войдите на сайт</div></div></div>'
                ))
            return httpx.Response(failure)
        if request.url.path == "/search/":
            assert request.url.params["q"] == "Интерстеллар"
            return httpx.Response(200, text=hdrezka_html["search_interstellar"])
        return httpx.Response(200, text=hdrezka_html["item_movie"])

    result = lookup(handler, "User.Example")
    assert result.status == "found"
    assert result.metadata.hdrezka_path == "/films/fiction/2259-interstellar-2014.html"
    assert result.metadata.poster_path.startswith("https://static.hdrezka.ac/i/")
    assert calls == [
        ("user.example", "/search/"), ("rezka.ag", "/search/"),
        ("rezka.ag", result.metadata.hdrezka_path),
    ]


@pytest.mark.parametrize("detail_status", [200, 503])
def test_custom_mirrors_and_relative_poster(monkeypatch, hdrezka_html, detail_status):
    monkeypatch.setenv(
        "HDREZKA_FALLBACK_DOMAINS",
        "USER.example, localhost, 127.0.0.1, https://bad.example, a.local, , a.example, A.example, B.EXAMPLE",
    )
    hosts = []

    def handler(request):
        hosts.append(request.url.host)
        if request.url.host != "b.example":
            return httpx.Response(403)
        if request.url.path == "/search/":
            html = hdrezka_html["search_interstellar"].replace(
                "./Поиск по сайту_files/m945e8e379ae5op98c79x.jpeg", "/i/search.jpeg"
            )
            return httpx.Response(200, text=html)
        return httpx.Response(detail_status, text=(
            '<div class="b-post"></div><meta property="og:image" content="/i/detail.jpeg">'
        ))

    result = lookup(handler, "user.example")
    assert hosts == ["user.example", "a.example", "b.example", "b.example"]
    assert result.status == "found"
    name = "detail" if detail_status == 200 else "search"
    assert result.metadata.poster_path == f"https://b.example/i/{name}.jpeg"

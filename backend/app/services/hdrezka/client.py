import asyncio
import ipaddress
import os
import re
import socket
import unicodedata
from contextlib import nullcontext

import httpx

from .models import LookupResult
from .parser import InvalidItemPage, is_cloudflare_challenge, parse_item_page, parse_search_page

_TIMEOUT = httpx.Timeout(5.0, connect=3.0)
FALLBACK_DOMAINS = ("rezka.ag", "hdrezka.ag", "hdrezka.me", "hdrezka.co")
_LOOKUP_SECONDS = 9.0  # Leave time for the response before the frontend's 10s deadline.
_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")


def _clean_title(title: str) -> str:
    text = "".join(
        " " if unicodedata.category(char) == "So" or "\U0001F3FB" <= char <= "\U0001F3FF" else char
        for char in title if char not in "\ufe0e\ufe0f\u200d\u20e3"
    )
    return " ".join(text.split())


def _valid_hostname(domain: str) -> bool:
    labels = domain.split(".")
    return (
        len(domain) <= 253 and len(labels) >= 2
        and not domain.endswith((".localhost", ".local"))
        and labels[-1][0:1].isalpha()
        and all(_LABEL.fullmatch(label) for label in labels)
    )


def _domains(primary: str) -> list[str]:
    override = os.getenv("HDREZKA_FALLBACK_DOMAINS")
    candidates = FALLBACK_DOMAINS if override is None else override.split(",")
    hosts = (host.strip().lower() for host in candidates)
    return list(dict.fromkeys([primary] + [host for host in hosts if _valid_hostname(host)]))


class _LookupError(Exception):
    pass


class _PublicTransport(httpx.AsyncHTTPTransport):
    """Connect to a checked DNS answer, retaining the original Host and TLS name."""

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host
        try:
            async with asyncio.timeout(3):
                answers = await asyncio.get_running_loop().getaddrinfo(
                    host, 443, type=socket.SOCK_STREAM
                )
        except TimeoutError as exc:
            raise httpx.ConnectTimeout("DNS timeout", request=request) from exc
        except OSError as exc:
            raise httpx.ConnectError("DNS failure", request=request) from exc

        addresses = [ipaddress.ip_address(answer[4][0]) for answer in answers]
        if not addresses or any(not ip.is_global or ip.is_multicast for ip in addresses):
            raise _LookupError("invalid_domain")
        target = httpx.Request(
            request.method,
            request.url.copy_with(host=str(addresses[0])),
            headers=request.headers,
            stream=request.stream,
            extensions={**request.extensions, "sni_hostname": host},
        )
        return await super().handle_async_request(target)


async def _get_html(
    client: httpx.AsyncClient, url: str, params: dict[str, str] | None = None, *, retry: bool = True
) -> str:
    for attempt in range(2):
        try:
            response = await client.get(url, params=params, timeout=_TIMEOUT, follow_redirects=False)
            break
        except (httpx.ConnectError, httpx.ReadTimeout):
            if attempt or not retry:
                raise
    if is_cloudflare_challenge(response.status_code, response.headers, response.text):
        raise _LookupError("access_denied")
    response.raise_for_status()
    return response.text


class HdrezkaClient:
    """An injected client is caller-owned and must enforce its own DNS policy."""

    def __init__(self, client: httpx.AsyncClient | None = None) -> None:
        self._client = client

    async def lookup(self, title: str, domain: str = "rezka.ag") -> LookupResult:
        domain = domain.lower()
        if not _valid_hostname(domain):
            return LookupResult(status="error", error="invalid_domain")
        title = _clean_title(title)
        if not title:
            return LookupResult(status="error", error="empty_title")

        hosts = _domains(domain)
        loop = asyncio.get_running_loop()
        deadline = loop.time() + _LOOKUP_SECONDS
        for index, host in enumerate(hosts):
            remaining = deadline - loop.time()
            if remaining <= 0:
                return LookupResult(status="error", error="timeout")
            budget = remaining / (len(hosts) - index)
            if index == 0:
                budget = max(3.0, budget)
            search_deadline = min(deadline, loop.time() + budget)
            # The transport pins IPs. Keep TLS connections and cookies isolated per mirror.
            session = nullcontext(self._client) if self._client is not None else httpx.AsyncClient(
                transport=_PublicTransport()
            )
            async with session as client:
                result = await self._lookup(client, title, host, search_deadline, deadline, retry=len(hosts) == 1)
            if result.status == "error":
                continue
            metadata = result.metadata
            if metadata and metadata.poster_path and metadata.poster_path.startswith("/i/"):
                metadata.poster_path = f"https://{host}{metadata.poster_path}"
            return result
        return result

    @staticmethod
    async def _lookup(
        client: httpx.AsyncClient, title: str, domain: str,
        search_deadline: float, deadline: float, retry: bool,
    ) -> LookupResult:
        origin = f"https://{domain}"
        params = {"do": "search", "subaction": "search", "q": title}
        try:
            async with asyncio.timeout_at(search_deadline):
                html = await _get_html(client, origin + "/search/", params, retry=retry)
                result = await asyncio.to_thread(parse_search_page, html)
        except _LookupError as exc:
            return LookupResult(status="error", error=str(exc))
        except (TimeoutError, httpx.TimeoutException):
            return LookupResult(status="error", error="timeout")
        except httpx.HTTPStatusError as exc:
            return LookupResult(status="error", error=f"http_{exc.response.status_code}")
        except httpx.RequestError:
            return LookupResult(status="error", error="network_error")

        first = result.metadata
        if result.status != "found" or first is None:
            return result
        try:
            async with asyncio.timeout_at(deadline):
                html = await _get_html(client, origin + first.hdrezka_path)
                item = await asyncio.to_thread(parse_item_page, html, first.hdrezka_path)
        except (TimeoutError, httpx.HTTPError, _LookupError, InvalidItemPage):
            return result

        # Missing fields on the item page must not erase search data.
        item.year = item.year or first.year
        item.poster_path = item.poster_path or first.poster_path
        item.media_type = first.media_type or item.media_type
        return LookupResult(status="found", metadata=item)

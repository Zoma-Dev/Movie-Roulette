import re
from urllib.parse import unquote, urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response

from app.services.hdrezka.client import _LookupError, _valid_hostname

router = APIRouter(prefix="/api", tags=["poster"])
MAX_BYTES = 5 * 1024 * 1024


def get_poster_http_client(request: Request) -> httpx.AsyncClient:
    return request.app.state.poster_http_client


def _poster_url(path: str, domain: str) -> str:
    invalid = HTTPException(400, "Invalid poster URL")
    if not path or path.startswith("//") or re.search(r"[\s\x00-\x1f\x7f-\x9f\\]", unquote(path)):
        raise invalid
    if path.startswith("/"):
        if not _valid_hostname(domain.lower()):
            raise invalid
        path = f"https://{domain}{path}"
    try:
        parts = urlsplit(path)
        host = parts.hostname
        if (
            parts.scheme != "https" or not host or not _valid_hostname(host)
            or parts.netloc.lower() not in (host, f"{host}:443")
            or ".." in unquote(parts.path)
        ):
            raise invalid
        return str(httpx.URL(path))
    except (ValueError, httpx.InvalidURL) as exc:
        raise invalid from exc


async def _read_image(upstream: httpx.Response) -> Response:
    if upstream.status_code == 404:
        raise HTTPException(404, "Poster not found")
    if upstream.status_code != 200:
        raise HTTPException(502, "Poster upstream failed")

    content_type = upstream.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if not re.fullmatch(r"image/[a-z0-9.+_-]+", content_type):
        raise HTTPException(502, "Invalid poster content type")

    length = upstream.headers.get("content-length")
    if length is not None:
        try:
            size = int(length)
        except ValueError as exc:
            raise HTTPException(502, "Invalid poster length") from exc
        if not 0 <= size <= MAX_BYTES:
            raise HTTPException(502, "Invalid poster size")

    body = bytearray()
    async for chunk in upstream.aiter_bytes():
        if len(body) + len(chunk) > MAX_BYTES:
            raise HTTPException(502, "Poster too large")
        body.extend(chunk)
    return Response(
        content=bytes(body),
        media_type=content_type,
        headers={
            "Cache-Control": "public, max-age=86400",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/poster")
async def poster(
    path: str,
    domain: str = "rezka.ag",
    client: httpx.AsyncClient = Depends(get_poster_http_client),
) -> Response:
    url = _poster_url(path, domain)
    try:
        async with client.stream(
            "GET", url, headers={"Accept-Encoding": "identity"}, follow_redirects=False
        ) as upstream:
            return await _read_image(upstream)
    except _LookupError as exc:
        raise HTTPException(400, "Invalid poster host") from exc
    except httpx.RequestError as exc:
        raise HTTPException(502, "Poster request failed") from exc

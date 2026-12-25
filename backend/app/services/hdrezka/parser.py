import base64
import re
from collections.abc import Mapping
from urllib.parse import unquote, urlsplit

from bs4 import BeautifulSoup, Tag

from .models import HdrezkaLinks, HdrezkaMetadata, HdrezkaRatings, LookupResult, MediaType

SearchParseResult = LookupResult
_TYPES: dict[str, MediaType] = {
    "films": "film", "series": "series", "cartoons": "cartoon", "animation": "anime",
}


class InvalidItemPage(ValueError):
    """The response is not a recognizable title page."""


def is_cloudflare_challenge(status_code: int, headers: Mapping[str, str], html: str) -> bool:
    if status_code == 403 or any(
        k.lower() == "cf-mitigated" and v.strip().lower() == "challenge"
        for k, v in headers.items()
    ):
        return True
    content = html.lower()
    return any(marker in content for marker in (
        "window._cf_chl_opt", "/cdn-cgi/challenge-platform/", "cf-challenge-running",
        "<title>just a moment...", "checking your browser before accessing",
    ))


def _attr(node: Tag, selector: str, name: str) -> str:
    element = node.select_one(selector)
    return str(element.get(name, "")).strip() if element else ""


def _text(node: Tag, selector: str) -> str:
    element = node.select_one(selector)
    return element.get_text(" ", strip=True) if element else ""


def normalize_hdrezka_path(raw_url: str) -> str | None:
    raw = raw_url.strip()
    if not raw or "\\" in raw or any(c.isspace() for c in raw):
        return None
    try:
        url = urlsplit(raw)
        if url.scheme and (url.scheme not in ("http", "https") or not url.hostname):
            return None
    except ValueError:
        return None
    path = "/" + url.path.lstrip("/")
    if path == "/" or any(part in (".", "..") for part in unquote(path).split("/")):
        return None
    return path


def _poster(*candidates: str) -> str | None:
    for raw in candidates:
        if "\\" in raw or any(c.isspace() for c in raw):
            continue
        try:
            url = urlsplit(raw)
            if raw.startswith("/i/") or (
                url.scheme == "https" and url.hostname and not url.username
            ):
                return raw
        except ValueError:
            continue
    return None


def _year(text: str) -> int | None:
    match = re.search(r"(?<!\d)(\d{4})(?!\d)", text)
    return int(match[1]) if match else None


def parse_search_page(html: str) -> SearchParseResult:
    wrapper = BeautifulSoup(html, "html.parser").select_one(".b-content__search_wrapper")
    if wrapper is None:
        return LookupResult(status="error", error="invalid_search_page")
    card = wrapper.select_one(".b-content__inline_items .b-content__inline_item")
    if card is None:
        message = _text(wrapper, ".b-info__page .b-info__message").casefold()
        # Login prompts can use the same message container as a genuine empty search.
        if not wrapper.select_one(".b-content__inline_item") and any(
            phrase in message for phrase in ("не удалось ничего найти", "ничего не найдено", "нет результатов")
        ):
            return LookupResult(status="not_found")
        return LookupResult(status="error", error="invalid_search_page")

    path = normalize_hdrezka_path(str(card.get("data-url", ""))) or normalize_hdrezka_path(
        _attr(card, ".b-content__inline_item-link a[href]", "href")
    )
    if not path:
        return LookupResult(status="error", error="invalid_item_path")

    cat = card.select_one(".b-content__inline_item-cover .cat")
    classes = cat.get("class", []) if cat else []
    media_type = next((_TYPES[c] for c in classes if c in _TYPES), None)
    return LookupResult(status="found", metadata=HdrezkaMetadata(
        hdrezka_path=path,
        media_type=media_type or _TYPES.get(path.split("/")[1]),
        year=_year(_text(card, ".b-content__inline_item-link > div")),
        poster_path=_poster(_attr(card, ".b-content__inline_item-cover img[src]", "src")),
    ))


def _rating(page: Tag, selector: str) -> float | None:
    try:
        value = float(_text(page, selector).replace(",", "."))
    except ValueError:
        return None
    return value if 0 <= value <= 10 else None


def _external_link(raw: str, domain: str) -> str | None:
    try:
        path = urlsplit(raw).path
        if path.startswith("/help/"):
            token = path.removeprefix("/help/").rstrip("/")
            decoded = base64.b64decode(token + "=" * (-len(token) % 4), altchars=b"-_", validate=True)
            raw = unquote(decoded.decode("utf-8"))
        url = urlsplit(raw)
        if url.scheme not in ("http", "https") or url.username or "\\" in raw:
            return None
        if url.hostname == domain or (url.hostname or "").endswith("." + domain):
            return raw
    except ValueError:
        return None
    return None


def parse_item_page(html: str, hdrezka_path: str) -> HdrezkaMetadata:
    page = BeautifulSoup(html, "html.parser")
    path = normalize_hdrezka_path(hdrezka_path)
    if not path or not page.select_one(".b-post, .b-post__title h1"):
        raise InvalidItemPage("invalid_item_page")

    imdb = ".b-post__info_rates.imdb"
    kp = ".b-post__info_rates.kp"
    ratings = HdrezkaRatings(
        hdrezka=_rating(page, ".b-post__rating .num"),
        imdb=_rating(page, imdb + " .bold"),
        kinopoisk=_rating(page, kp + " .bold"),
    )
    links = HdrezkaLinks(
        imdb=_external_link(_attr(page, imdb + " a[href]", "href"), "imdb.com"),
        kinopoisk=_external_link(_attr(page, kp + " a[href]", "href"), "kinopoisk.ru"),
    )
    year_selector = 'table.b-post__info a[href*="/year/"]'
    return HdrezkaMetadata(
        hdrezka_path=path,
        media_type=_TYPES.get(path.split("/")[1]),
        poster_path=_poster(
            _attr(page, 'meta[property="og:image"][content]', "content"),
            _attr(page, ".b-sidecover a[href]", "href"),
            _attr(page, ".b-sidecover img[src]", "src"),
        ),
        year=_year(_text(page, year_selector)) or _year(_attr(page, year_selector, "href")),
        ratings=ratings if ratings.model_dump(exclude_none=True) else None,
        links=links if links.model_dump(exclude_none=True) else None,
    )

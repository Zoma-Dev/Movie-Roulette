import pytest

from app.services.hdrezka.parser import (
    InvalidItemPage,
    is_cloudflare_challenge,
    normalize_hdrezka_path,
    parse_item_page,
    parse_search_page,
)


def test_first_search_result(hdrezka_html):
    result = parse_search_page(hdrezka_html["search_interstellar"])
    assert result.model_dump(by_alias=True, exclude_none=True) == {
        "status": "found",
        "metadata": {
            "hdrezkaPath": "/films/fiction/2259-interstellar-2014.html",
            "mediaType": "film",
            "year": 2014,
        },
    }


def test_empty_search(hdrezka_html):
    assert parse_search_page(hdrezka_html["search_empty"]).status == "not_found"


@pytest.mark.parametrize("html", [
    "<main>Unexpected</main>",
    '<div class="b-content__search_wrapper"></div>',
    '<div class="b-content__search_wrapper"><div class="b-content__inline_items">'
    '<div class="b-content__inline_item"></div></div></div>',
])
def test_bad_structure_is_not_empty_search(html):
    assert parse_search_page(html).status == "error"


@pytest.mark.parametrize("poster", ["/i/test.png", "https://cdn.example/i/a.jpg"])
def test_search_fallback_link_category_year_and_poster(poster):
    html = f"""
    <div class="b-content__search_wrapper"><div class="b-content__inline_items">
      <div class="b-content__inline_item">
        <div class="b-content__inline_item-cover"><img src="{poster}"></div>
        <div class="b-content__inline_item-link">
          <a href="/series/name.html?ref=1#s">Title</a><div>Сериал, 2019–2022</div>
        </div>
      </div>
    </div></div>"""
    item = parse_search_page(html).metadata
    assert item.hdrezka_path == "/series/name.html"
    assert (item.year, item.media_type, item.poster_path) == (2019, "series", poster)


@pytest.mark.parametrize("kind,path,year,poster,ratings,imdb,kp", [
    ("film", "/films/fiction/2259-interstellar-2014.html", 2014,
     "2022/12/8/ud59597a66844oc32v52s.jpeg", (9.49, 8.7, 8.68), "tt0816692", "258687"),
    ("series", "/series/thriller/646-vo-vse-tyazhkie-2008-latest.html", 2008,
     "2025/3/22/uc3bf66c795b2lg96c96g.jpg", (9.27, 9.5, 8.91), "tt0903747", "404900"),
    ("cartoon", "/cartoons/comedy/94231-tretiy-lishniy-2026-latest.html", 2026,
     "2026/11/26/ebb34637e5f26xm25q41h.jpg", (6.47, 6.4, None), "tt36881756", None),
    ("anime", "/animation/detective/1765-tetrad-smerti-2006.html", 2006,
     "2014/7/1/a2452f445ecd6ou16w78h.jpg", (9.15, 8.9, 8.55), "tt0877057", "406148"),
])
def test_item_pages(hdrezka_html, kind, path, year, poster, ratings, imdb, kp):
    fixture = "item_movie" if kind == "film" else f"item_{kind}"
    html = hdrezka_html[fixture]
    assert not is_cloudflare_challenge(200, {}, html)
    item = parse_item_page(html, path)
    assert (item.hdrezka_path, item.media_type, item.year) == (path, kind, year)
    assert item.poster_path == "https://static.hdrezka.ac/i/" + poster
    assert (item.ratings.hdrezka, item.ratings.imdb, item.ratings.kinopoisk) == ratings
    assert item.links.imdb == f"https://www.imdb.com/title/{imdb}/"
    assert item.links.kinopoisk == (f"https://www.kinopoisk.ru/film/{kp}/" if kp else None)


def test_optional_fields_and_cover_fallback():
    html = """
    <div class="b-post__title"><h1>Title</h1></div>
    <meta property="og:image" content="./page_files/cover.jpg">
    <div class="b-sidecover"><a href="./page_files/x"><img src="/i/cover.png"></a></div>
    <div class="b-post__rating"><span class="num">NaN</span></div>
    <div class="b-post__info_rates imdb"><a href="/help/!!!/">IMDb</a></div>
    <div class="b-post__info_rates kp"><a href="https://kinopoisk.ru.example/">KP</a></div>"""
    item = parse_item_page(html, "/films/test.html")
    assert item.year is item.ratings is item.links is None
    assert item.poster_path == "/i/cover.png"


def test_invalid_item_page():
    with pytest.raises(InvalidItemPage):
        parse_item_page("<main>unexpected</main>", "/films/test.html")


@pytest.mark.parametrize("raw", ["", "/", "javascript:alert(1)", "./page_files/a", "/a/../b", "https://[bad"])
def test_invalid_paths(raw):
    assert normalize_hdrezka_path(raw) is None


def test_normalize_path():
    assert normalize_hdrezka_path("https://rezka.ag/films/a.html?q=b#c") == "/films/a.html"
    assert normalize_hdrezka_path("films/a.html") == "/films/a.html"

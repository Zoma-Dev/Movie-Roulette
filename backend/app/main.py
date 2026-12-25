from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.api.hdrezka import router as hdrezka_router
from app.api.health import router as health_router
from app.api.poster import router as poster_router
from app.config import FRONTEND_DIST_DIR
from app.services.hdrezka import HdrezkaClient
from app.services.hdrezka.client import _PublicTransport, _TIMEOUT


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.hdrezka_client = HdrezkaClient()
    # The transport pins IPs. Never reuse a TLS connection across CDN hostnames.
    app.state.poster_http_client = httpx.AsyncClient(
        transport=_PublicTransport(limits=httpx.Limits(max_keepalive_connections=0)),
        follow_redirects=False,
        timeout=_TIMEOUT,
    )
    try:
        yield
    finally:
        await app.state.poster_http_client.aclose()
        # The current adapter already closes its HTTP client per lookup.
        close = getattr(app.state.hdrezka_client, "aclose", None)
        if close is not None:
            await close()


def create_app() -> FastAPI:
    app = FastAPI(title="Movie Roulette API", version="0.1.0", lifespan=lifespan)
    app.include_router(health_router)
    app.include_router(hdrezka_router)
    app.include_router(poster_router)

    if FRONTEND_DIST_DIR.is_dir():
        app.mount(
            "/",
            StaticFiles(directory=FRONTEND_DIST_DIR, html=True),
            name="frontend",
        )

    return app


app = create_app()

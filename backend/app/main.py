from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.api.health import router as health_router
from app.config import FRONTEND_DIST_DIR


def create_app() -> FastAPI:
    app = FastAPI(title="Movie Roulette API", version="0.1.0")
    app.include_router(health_router)

    if FRONTEND_DIST_DIR.is_dir():
        app.mount(
            "/",
            StaticFiles(directory=FRONTEND_DIST_DIR, html=True),
            name="frontend",
        )

    return app


app = create_app()
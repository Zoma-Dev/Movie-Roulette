from pathlib import Path

import pytest


@pytest.fixture(scope="session")
def hdrezka_html():
    directory = Path(__file__).parent / "fixtures" / "hdrezka"
    return {path.stem: path.read_text(encoding="utf-8") for path in directory.glob("*.html")}

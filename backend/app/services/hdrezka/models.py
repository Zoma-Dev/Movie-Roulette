from typing import Literal

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

MediaType = Literal["film", "series", "cartoon", "anime"]
LookupStatus = Literal["found", "not_found", "error"]


class _Model(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, serialize_by_alias=True)


class HdrezkaRatings(_Model):
    hdrezka: float | None = None
    imdb: float | None = None
    kinopoisk: float | None = None


class HdrezkaLinks(_Model):
    imdb: str | None = None
    kinopoisk: str | None = None


class HdrezkaMetadata(_Model):
    hdrezka_path: str
    poster_path: str | None = None
    year: int | None = None
    media_type: MediaType | None = None
    ratings: HdrezkaRatings | None = None
    links: HdrezkaLinks | None = None


class LookupResult(_Model):
    status: LookupStatus
    metadata: HdrezkaMetadata | None = None
    error: str | None = None

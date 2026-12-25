from fastapi import APIRouter, Depends, HTTPException, Request

from app.services.hdrezka import HdrezkaClient, LookupResult

router = APIRouter(prefix="/api/hdrezka", tags=["hdrezka"])


def get_hdrezka_client(request: Request) -> HdrezkaClient:
    return request.app.state.hdrezka_client


@router.get("/lookup", response_model_by_alias=True, response_model_exclude_none=True)
async def lookup(
    title: str,
    domain: str = "rezka.ag",
    client: HdrezkaClient = Depends(get_hdrezka_client),
) -> LookupResult:
    title = title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="Title must not be blank")
    return await client.lookup(title=title, domain=domain)

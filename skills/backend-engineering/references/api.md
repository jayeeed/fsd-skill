# API Recipes

## Recipe 3: Defining Pydantic V2 Schemas

File: `app/schemas/resources.py`

```python
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.models.enums import ResourceStatus


class ResourceCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")  # Rejects unexpected fields such as user_id

    title: str = Field(min_length=1, max_length=255, description="Resource title")
    content: str = Field(min_length=1, max_length=100_000, description="Resource body or payload")
    status: ResourceStatus = ResourceStatus.ACTIVE


class ResourceUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(None, min_length=1, max_length=255)
    content: str | None = Field(None, min_length=1, max_length=100_000)
    status: ResourceStatus | None = None


class ResourceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: str
    title: str
    content: str
    status: ResourceStatus
    created_at: datetime
    updated_at: datetime
```

---

## Recipe 4: Constructing FastAPI Routes with Dependency Injection

File: `app/apis/v1/resources.py`

```python
import secrets
from collections.abc import Sequence
from typing import Annotated, Any, cast

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import CursorResult, delete, select

from app.core.auth import CurrentUserId
from app.core.database import DbSession
from app.models.entities import Resource
from app.schemas.resources import ResourceCreate, ResourceResponse, ResourceUpdate

router = APIRouter(prefix="/v1/resources", tags=["Resources"])


@router.post(
    "",
    response_model=ResourceResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create Resource",
)
async def create_resource(payload: ResourceCreate, user_id: CurrentUserId, db: DbSession) -> Resource:
    resource = Resource(
        id=f"res_{secrets.token_hex(12)}",
        user_id=user_id,
        title=payload.title,
        content=payload.content,
        status=payload.status.value,
    )
    db.add(resource)
    await db.commit()  # Commit in the route, so a failed commit never returns 201
    await db.refresh(resource)
    return resource


@router.get("", response_model=list[ResourceResponse], summary="List Resources")
async def list_resources(
    user_id: CurrentUserId,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=10_000)] = 0,
) -> Sequence[Resource]:
    stmt = (
        select(Resource)
        .where(Resource.user_id == user_id)
        .order_by(Resource.created_at.desc(), Resource.id)
        .limit(limit)
        .offset(offset)
    )
    return (await db.execute(stmt)).scalars().all()


@router.get("/{resource_id}", response_model=ResourceResponse, summary="Get Resource by ID")
async def get_resource(resource_id: str, user_id: CurrentUserId, db: DbSession) -> Resource:
    stmt = select(Resource).where(
        Resource.id == resource_id,
        Resource.user_id == user_id,  # Multi-tenant isolation filter
    )
    resource = (await db.execute(stmt)).scalars().first()
    if not resource:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Resource not found.")
    return resource


@router.patch("/{resource_id}", response_model=ResourceResponse, summary="Update Resource")
async def update_resource(resource_id: str, payload: ResourceUpdate, user_id: CurrentUserId, db: DbSession) -> Resource:
    resource = await get_resource(resource_id, user_id, db)  # 404 for another tenant's record
    # exclude_none: an explicit null must not reach a NOT NULL column
    for field, value in payload.model_dump(mode="json", exclude_none=True).items():
        setattr(resource, field, value)
    await db.commit()
    await db.refresh(resource)
    return resource


@router.delete("/{resource_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete Resource")
async def delete_resource(resource_id: str, user_id: CurrentUserId, db: DbSession) -> None:
    stmt = delete(Resource).where(Resource.id == resource_id, Resource.user_id == user_id)
    result = cast(CursorResult[Any], await db.execute(stmt))
    await db.commit()
    if result.rowcount == 0:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Resource not found.")
```

---

## Recipe 6: Real-Time Server-Sent Events (SSE) Streaming

File: `app/apis/v1/streaming.py`

```python
import asyncio
import json
import logging
from collections.abc import AsyncGenerator

from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.core.auth import CurrentUserId

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/v1/stream", tags=["Streaming"])


class StreamRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=10_000)


async def event_generator(user_id: str, prompt: str) -> AsyncGenerator[str]:
    try:
        for word in prompt.split():
            await asyncio.sleep(0.05)
            yield f"data: {json.dumps({'chunk': word + ' '})}\n\n"
        yield "data: [DONE]\n\n"
    except Exception:
        # The 200 status is already sent, so report the failure inside the stream
        logger.exception("stream failed user_id=%s", user_id)
        yield f"data: {json.dumps({'error': 'Stream failed.'})}\n\n"


@router.post("", summary="Stream Realtime Events")
async def stream_events(payload: StreamRequest, user_id: CurrentUserId) -> StreamingResponse:
    return StreamingResponse(
        event_generator(user_id, payload.prompt),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",  # Bypass Nginx buffering
        },
    )
```

Streaming rules:
- Do not hold a database session while streaming. Load data first, or open a short session inside the generator. A session held per stream exhausts the pool.
- If there can be long gaps between events, send a comment line (`: ping\n\n`) every 15 seconds so proxies do not close the connection.
- Limit concurrent streams per user.

---

## Recipe 7: Global Exception Handling & Error Formats

File: `app/core/exceptions.py`

```python
import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger(__name__)


async def validation_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """422 response. Drops `input` (it echoes passwords) and `ctx` (it may not be JSON serializable)."""
    assert isinstance(exc, RequestValidationError)  # noqa: S101 - narrows the type
    errors = [{key: err[key] for key in ("type", "loc", "msg")} for err in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": errors})


async def http_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Standard error format. Keeps headers such as WWW-Authenticate and Retry-After."""
    assert isinstance(exc, StarletteHTTPException)  # noqa: S101 - narrows the type
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail},
        headers=exc.headers,
    )


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Log the details, return none of them to the client."""
    request_id = request.headers.get("x-request-id")
    logger.error("unhandled error request_id=%s path=%s", request_id, request.url.path, exc_info=exc)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error.", "request_id": request_id},
    )


def setup_exception_handlers(app: FastAPI) -> None:
    app.add_exception_handler(RequestValidationError, validation_exception_handler)
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.add_exception_handler(Exception, unhandled_exception_handler)
```

---

## Recipe 12: Application Entrypoint & Health Probes

```python
# 1. app/apis/health.py - Not under /api, so the edge proxy does not expose it
from fastapi import APIRouter, HTTPException
from sqlalchemy import text

from app.core.database import DbSession

router = APIRouter(tags=["Health"])


@router.get("/health", summary="Liveness: the process responds")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/ready", summary="Readiness: dependencies respond")
async def ready(db: DbSession) -> dict[str, str]:
    try:
        await db.execute(text("SELECT 1"))
    except Exception:
        raise HTTPException(503, "Database unavailable.") from None
    return {"status": "ready"}


# 2. app/main.py
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import httpx2
from fastapi import FastAPI

from app.apis import api_router, health
from app.core.config import settings
from app.core.database import engine
from app.core.exceptions import setup_exception_handlers
from app.utils.logger import RequestIdMiddleware, setup_logging

setup_logging()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    async with httpx2.AsyncClient(timeout=10.0) as client:
        app.state.http = client
        yield
    await engine.dispose()


is_production = settings.ENVIRONMENT == "production"
app = FastAPI(
    title=settings.APP_NAME,
    lifespan=lifespan,
    docs_url=None if is_production else "/docs",
    redoc_url=None if is_production else "/redoc",
    openapi_url=None if is_production else "/openapi.json",
)
setup_exception_handlers(app)
app.add_middleware(RequestIdMiddleware)
app.include_router(health.router)
app.include_router(api_router, prefix="/api")
```

- The frontend is served from the same origin, so no CORS middleware is needed. If another origin needs access, list exact origins. Never combine `allow_origins=["*"]` with credentials.
- Start command: `uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 4 --proxy-headers --forwarded-allow-ips='*' --no-server-header --timeout-graceful-shutdown 25 --ws-max-size 65536`. The `'*'` is safe only because the API port is private and the proxy overwrites `X-Forwarded-For`.

---

## B. Standard Arithmetic Half-Up Rounding Invariant
Python's built-in `round()` implements round-to-even (banker's rounding), where `76.5` rounds down to `76`. When business logic, scoring benchmarks, or frontend JavaScript (`Math.round`) require standard half-up arithmetic rounding (where `.5` rounds up to `77`), always use explicit half-up rounding:
```python
import math

def round_half_up(value: float) -> int:
    """Standard arithmetic rounding: 76.5 -> 77, 76.4 -> 76."""
    return int(math.floor(value + 0.5))
```
This is for scores and display values only. For money, use `Decimal(value).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)` on a `Decimal` or string, never on a float.

---

## C. Security Validation for Path Parameters with Encoded Slashes
When designing FastAPI endpoints that accept IDs susceptible to directory traversal attacks (e.g. `bad%2F..%2Fid`), declare the parameter with the `:path` converter (e.g. `/{conversation_id:path}`). This prevents Starlette from returning an automatic 404 on encoded slashes (`%2F`) and allows custom security validators to intercept and return a proper HTTP 400 Bad Request.

A `:path` parameter also matches every deeper route (`/{id}/messages`), so register it last. It adds no protection by itself: the handler must validate the ID against a strict pattern such as `^[A-Za-z0-9_-]{1,64}$` before using it. If a plain `404` is acceptable, use a normal parameter.

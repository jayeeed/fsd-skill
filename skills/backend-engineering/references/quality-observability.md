# Code Quality & Observability Recipes

## 1. Linting & Type Checking

File: `pyproject.toml`

```toml
[tool.ruff]
target-version = "py314"
line-length = 120

[tool.ruff.lint]
# S = security (bandit), ASYNC = blocking calls in async code, B = likely bugs
select = ["E", "F", "I", "UP", "B", "S", "ASYNC"]

[tool.ruff.lint.per-file-ignores]
"app/tests/*" = ["E402", "S101", "S105", "S106"]

[tool.ruff.lint.isort]
known-third-party = ["alembic"]  # The local alembic/ folder has the same name

[tool.mypy]
python_version = "3.14"
strict = true
plugins = ["pydantic.mypy"]

[[tool.mypy.overrides]]
module = ["celery.*", "authlib.*", "asyncpg.*"]
ignore_missing_imports = true

[[tool.mypy.overrides]]
module = ["app.services.*", "app.tests.*"]
disallow_untyped_decorators = false  # Celery's task decorator has no types
```

Run in CI and before every commit:

```bash
ruff check . && ruff format --check . && mypy app && pytest
pip-audit -r requirements.txt --require-hashes --disable-pip
```

## 2. Tests with a Real Database

Put `pytest`, `pytest-asyncio`, `ruff`, `mypy`, and `pip-audit` in `requirements-dev.in`, never in the production image. Start throwaway services on ports that only this computer can reach, run the tests in `backend/`, then stop them:

```bash
docker run -d --rm --name test-postgres -e POSTGRES_PASSWORD=test -e POSTGRES_DB=test -p 127.0.0.1:55432:5432 postgres:18-alpine
docker run -d --rm --name test-valkey -p 127.0.0.1:56379:6379 valkey/valkey:9.1-alpine
pytest
docker stop test-postgres test-valkey
```

File: `app/tests/conftest.py`

```python
import os
import subprocess
import sys
from collections.abc import AsyncGenerator
from datetime import UTC, datetime

# Before any import from app. These values win over .env, so tests never touch real data.
os.environ.update(
    ENVIRONMENT="testing",
    APP_NAME="test",
    DATABASE_URL="postgresql+asyncpg://postgres:test@127.0.0.1:55432/test",
    DB_POOL_SIZE="5",
    DB_MAX_OVERFLOW="5",
    REDIS_URL="redis://127.0.0.1:56379/0",
    CELERY_BROKER_URL="redis://127.0.0.1:56379/1",
    CELERY_RESULT_BACKEND="redis://127.0.0.1:56379/2",
    ALLOWED_ORIGINS='["http://test"]',
    JWT_SECRET="test-secret-that-is-long-enough-for-hs256",
    JWT_ISSUER="test",
    JWT_AUDIENCE="test",
    ACCESS_TOKEN_TTL_SECONDS="900",
    REFRESH_TOKEN_TTL_DAYS="14",
    FIELD_ENCRYPTION_KEYS="MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE=",
    WEBHOOK_SECRET="test-secret-that-is-long-enough-for-hmac",
)

import httpx2
import pytest
from sqlalchemy import delete

from app.core.database import AsyncSessionLocal, engine
from app.core.limiter import redis
from app.core.security import create_access_token
from app.main import app
from app.models.entities import User


@pytest.fixture(scope="session", autouse=True)
def migrated_database() -> None:
    """Also tests the migrations: `alembic check` fails if a model has none."""
    for command in (["upgrade", "head"], ["check"]):
        subprocess.run([sys.executable, "-m", "alembic", *command], check=True)  # noqa: S603


@pytest.fixture(autouse=True)
async def clean_state() -> AsyncGenerator[None]:
    yield
    async with AsyncSessionLocal() as db:
        await db.execute(delete(User))
        await db.commit()
    await redis.flushdb()


@pytest.fixture(scope="session", autouse=True)
async def close_connections() -> AsyncGenerator[None]:
    yield
    await engine.dispose()
    await redis.aclose()


@pytest.fixture
async def client() -> AsyncGenerator[httpx2.AsyncClient]:
    # The lifespan does not run here. Set app.state.http in the test if a route needs it.
    async with httpx2.AsyncClient(transport=httpx2.ASGITransport(app), base_url="http://test") as test_client:
        yield test_client


async def login_as(user_id: str) -> dict[str, str]:
    """Create a user and return the request headers of their session."""
    async with AsyncSessionLocal() as db:
        db.add(User(id=user_id, email=f"{user_id}@example.com", name=user_id, email_verified_at=datetime.now(UTC)))
        await db.commit()
    return {"Authorization": f"Bearer {create_access_token(user_id, 1)}"}
```

Add the settings of the other `references/` files if the project uses them.

File: `app/tests/test_resources.py`

```python
import httpx2

from app.tests.conftest import login_as

URL = "/api/v1/resources"


async def test_other_tenant_gets_404(client: httpx2.AsyncClient) -> None:
    owner, stranger = await login_as("owner"), await login_as("stranger")
    created = await client.post(URL, json={"title": "Private", "content": "text"}, headers=owner)
    assert created.status_code == 201
    item = f"{URL}/{created.json()['id']}"

    assert (await client.get(item, headers=stranger)).status_code == 404
    assert (await client.patch(item, json={"title": "Hacked"}, headers=stranger)).status_code == 404
    assert (await client.delete(item, headers=stranger)).status_code == 404
    assert (await client.get(URL, headers=stranger)).json() == []
    assert (await client.get(item, headers=owner)).json()["title"] == "Private"


async def test_update_ignores_null_and_rejects_unknown_fields(client: httpx2.AsyncClient) -> None:
    owner = await login_as("owner")
    created = await client.post(URL, json={"title": "Old", "content": "text"}, headers=owner)
    item = f"{URL}/{created.json()['id']}"

    updated = await client.patch(item, json={"title": None, "status": "paused"}, headers=owner)
    assert (updated.status_code, updated.json()["title"], updated.json()["status"]) == (200, "Old", "paused")
    assert (await client.patch(item, json={"user_id": "x"}, headers=owner)).status_code == 422


async def test_requires_login(client: httpx2.AsyncClient) -> None:
    assert (await client.get(URL)).status_code == 401
```

## 3. Tracing with OpenTelemetry

Packages: `opentelemetry-sdk`, `opentelemetry-exporter-otlp-proto-http`, `opentelemetry-instrumentation-fastapi`, `opentelemetry-instrumentation-sqlalchemy`. Add `OTEL_TRACES_ENDPOINT: str` to `Settings` (for example `http://otel-collector:4318/v1/traces`, or empty to turn tracing off), and to `.env` and `.env.example`.

File: `app/core/telemetry.py`

```python
from fastapi import FastAPI
from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.instrumentation.sqlalchemy import SQLAlchemyInstrumentor
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.config import settings


def setup_telemetry(app: FastAPI, engine: AsyncEngine) -> None:
    if not settings.OTEL_TRACES_ENDPOINT:
        return
    resource = Resource.create({"service.name": settings.APP_NAME, "deployment.environment.name": settings.ENVIRONMENT})
    provider = TracerProvider(resource=resource)
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=settings.OTEL_TRACES_ENDPOINT)))
    trace.set_tracer_provider(provider)
    FastAPIInstrumentor.instrument_app(app, excluded_urls="health,ready")
    SQLAlchemyInstrumentor().instrument(engine=engine.sync_engine)
```

Call `setup_telemetry(app, engine)` at the end of `app/main.py`. Do not record request bodies, tokens, or personal data as span attributes.

## 4. Audit Log

The `audit` logger works only after `setup_logging()` (Recipe 14). Write security events to the separate `audit` logger: login, failed login, logout, password and 2FA changes, role changes, API key creation, data export, and admin actions. Include time, user ID, IP address, request ID, and result. Never include secrets. Send the log to storage the application cannot change, and keep it for at least 90 days.

---

## A. Testing & Quality Assurance Standard
All backend changes must be covered by automated test suites under `app/tests/`:

1. **Test Environment**: Tests run with `ENVIRONMENT=testing` against a real, throwaway PostgreSQL and Valkey. They never read `.env` values, so they cannot reach real data. The setup and a complete example are in `references/quality-observability.md`.
2. **One Event Loop**: The engine and the Redis client keep connections, so all tests and fixtures share one loop. File: `pytest.ini`
   ```ini
   [pytest]
   asyncio_mode = auto
   asyncio_default_fixture_loop_scope = session
   asyncio_default_test_loop_scope = session
   pythonpath = .
   testpaths = app/tests
   ```
3. **Dependency Overrides**: Use `app.dependency_overrides` to inject mock authenticated user IDs without hitting external auth providers:
   ```python
   app.dependency_overrides[get_current_user_id] = lambda: "test_user_123"
   ```
4. **Async Tests**: Write `async def test_...`. With `asyncio_mode = auto` no marker is needed. Do not use `TestClient` with the database: it starts its own event loop.
5. **Tenant Isolation Tests**: Every resource has a test in which user B requests, updates, and deletes user A's record and receives `404`.
6. **Mocking External APIs**: Use `unittest.mock.patch` to mock third-party HTTP calls, ensuring tests run reliably offline.

---

## Recipe 14: Structured Logging & Request ID

Without this file, Python drops every message below `WARNING`, so successful logins never reach the audit log.

File: `app/utils/logger.py`

```python
import json
import logging
from contextvars import ContextVar
from datetime import UTC, datetime

from starlette.datastructures import Headers
from starlette.types import ASGIApp, Receive, Scope, Send

request_id: ContextVar[str | None] = ContextVar("request_id", default=None)


class JsonFormatter(logging.Formatter):
    """One JSON object per line. Line breaks in user input are escaped, so nobody can forge a log entry."""

    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
            "request_id": request_id.get(),
        }
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry)


class RequestIdMiddleware:
    """Adds the X-Request-ID of the proxy to every log line of the request."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in ("http", "websocket"):
            request_id.set(Headers(scope=scope).get("x-request-id"))
        await self.app(scope, receive, send)


def setup_logging() -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
    for name in ("uvicorn", "uvicorn.access"):
        logging.getLogger(name).handlers.clear()
        logging.getLogger(name).propagate = True
    logging.getLogger("httpx2").setLevel(logging.WARNING)  # Logs full URLs, which can contain keys
```

---

## D. Observability & Supply Chain
- Emit structured JSON logs that include the `X-Request-ID` set by the proxy (Recipe 14). Never log tokens, passwords, cookies, or full request bodies.
- Keep `/metrics`, `/docs`, and admin dashboards off the public proxy, or put them behind authentication.
- Alert on error rate, p95 latency, queue depth, database connections, and disk usage.
- Lock dependencies with hashes (`uv pip compile requirements.in --universal --python-version 3.14 --generate-hashes -o requirements.txt`). Run `pip-audit` in CI and every night, because CVEs are published after a build.
- Before adding a package, check its exact name (typosquatting), maintainer, release history, and OSV entries. Prefer versions that are at least 7 days old: `uv pip compile --exclude-newer <date>`.
- When a task must follow a database change without fail, write an outbox row in the same transaction and let a worker dispatch it.

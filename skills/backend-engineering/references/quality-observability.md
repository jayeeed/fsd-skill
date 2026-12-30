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

The `audit` logger works only after `setup_logging()` (Recipe 14 in `SKILL.md`). Write security events to the separate `audit` logger: login, failed login, logout, password and 2FA changes, role changes, API key creation, data export, and admin actions. Include time, user ID, IP address, request ID, and result. Never include secrets. Send the log to storage the application cannot change, and keep it for at least 90 days.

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
"app/tests/*" = ["S101", "S105", "S106"]

[tool.mypy]
python_version = "3.14"
strict = true
plugins = ["pydantic.mypy"]

[[tool.mypy.overrides]]
module = ["celery.*", "authlib.*", "asyncpg.*"]
ignore_missing_imports = true

[[tool.mypy.overrides]]
module = ["app.services.*"]
disallow_untyped_decorators = false  # Celery's task decorator has no types
```

Run in CI and before every commit:

```bash
ruff check . && ruff format --check . && mypy app && pytest
pip-audit -r requirements.txt --require-hashes --disable-pip
```

## 2. Tracing with OpenTelemetry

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

## 3. Audit Log

Write security events to the separate `audit` logger: login, failed login, logout, password and 2FA changes, role changes, API key creation, data export, and admin actions. Include time, user ID, IP address, request ID, and result. Never include secrets. Send the log to storage the application cannot change, and keep it for at least 90 days.

---
name: backend-engineering
description: "Use when building, changing, or reviewing a Python backend: FastAPI endpoints, SQLAlchemy models, Alembic migrations, Pydantic schemas, Celery tasks, authentication, webhooks, SSRF protection, rate limiting, or SSE streaming."
---

# Production Backend Engineering Skill Guide

> **Role & Purpose**: This document is the authoritative standard, architectural blueprint, and implementation manual for AI agents and software engineers building and maintaining production-grade web application backends. It codifies proven enterprise standards for asynchronous Python web services (FastAPI, SQLAlchemy 2.0 Async, Pydantic V2, PostgreSQL, Redis, and Celery). Any backend changes, new endpoints, database entities, background workers, or integrations in any web project should strictly follow the conventions documented here.

**Reference files** (read the matching one before you write that kind of code):

| File | Read it when |
| :--- | :--- |
| `references/auth.md` | Working on signup, login, refresh, logout, password reset, email verification, 2FA, or OAuth |
| `references/uploads-websockets.md` | Accepting files or adding a WebSocket endpoint |
| `references/quality-observability.md` | Setting up tests, linting, type checks, tracing, or audit logs |

---

## 1. System Architecture & Topology

Modern production web application backends are designed as **stateless, asynchronous microservices** optimized for horizontal scalability, zero-downtime deployments, strict tenant isolation, and low-latency client communication (REST, SSE streaming, and WebSockets).

### Standard Microservice Topology

```
┌─────────────────────────────────────────────────────────────┐
│  Client Applications / External Microservices               │
│  (Web Frontends, Mobile Apps, Third-Party Webhooks, SDKs)   │
└──────────────────────────────┬──────────────────────────────┘
                               │ HTTPS / SSE / WebSockets
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  Edge Ingress & Reverse Proxy (Nginx / Cloudflare / Envoy)  │
│  - SSL/TLS Termination & Cloudflare Real-IP extraction      │
│  - Token-bucket rate limiting (api_limit, auth_limit)       │
│  - SSE unbuffered streaming bypass (proxy_buffering off)    │
└──────────────────────────────┬──────────────────────────────┘
                               │ Private Container Bridge Network
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  FastAPI Application Gateway (Uvicorn Multi-Worker ASGI)    │
│  - Unified routing (/api/v1/...)                            │
│  - Dependency Injection (Auth, DB Sessions, Rate Limiting)  │
│  - Non-blocking async event loop                            │
└──────────────┬──────────────────────────────┬───────────────┘
               │                              │
         ┌─────┴───────────────┐        ┌─────┴───────────────┐
         ▼                     ▼        ▼                     ▼
┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐
│Relational DB     │ │Cache & Broker    │ │Background Worker │
│(PostgreSQL 18)   │ │(Valkey 9.1)      │ │(Celery)          │
└──────────────────┘ └──────────────────┘ └──────────────────┘
```

---

## 2. Canonical Technology Stack

The backend environment is standardized on modern, high-performance, async-native libraries:

| Layer | Recommended Technology | Role & Purpose |
| :--- | :--- | :--- |
| **Runtime** | Python 3.14 (`python:3.14-alpine`, patched) | Base execution runtime with optimized memory management |
| **Web Framework** | FastAPI + Uvicorn | ASGI framework supporting high-concurrency async endpoints |
| **Validation & Settings** | Pydantic V2 + `pydantic-settings` | Strict request/response modeling and environment configuration |
| **ORM & Database** | SQLAlchemy 2.x (Async) + `asyncpg` | Declarative `Mapped[T]` models, non-blocking connection pool |
| **Migrations** | Alembic | Version-controlled, programmatic database schema migrations |
| **Task Queue & Cache** | Celery + Valkey (Redis protocol) | Asynchronous background execution and distributed caching |
| **Security & Auth** | PyJWT + Argon2id (`argon2-cffi`) | Signed JWT tokens and memory-hard password hashing |
| **HTTP Client** | HTTPX2 (`httpx2`, async) | Non-blocking external API requests with connection pooling. The old `httpx` package is deprecated by Starlette and Authlib |
| **Observability** | Prometheus + OpenTelemetry | Time-series metrics collection and distributed tracing |
| **Documentation** | OpenAPI / Swagger / Scalar | Automated API schema generation mounted at `/docs` |
| **Code Quality** | Ruff + mypy (strict) + `pip-audit` | Linting, security rules, type checks, and CVE checks |
| **Testing** | Pytest + `pytest-asyncio` + `httpx2.ASGITransport` | Async unit, integration, and security regression testing |

### Version Policy: Long-Term Support & No Known CVEs

Use the newest release line that has long-term support, at its newest patch version, with no known CVE. Do not use a line only because it is the latest.

| Component | Use | Supported until | Not used, and why |
| :--- | :--- | :--- | :--- |
| Python | **3.14** | October 2030 | 3.15 was released in October 2026 and is too new. 3.13 and older no longer get regular bug fixes. |
| PostgreSQL | **18** | November 2030 | 19 was released in November 2026 and has no patch release yet. |
| Valkey | **9.1** | May 2031 | 9.2 was released in November 2026. If Redis itself is required, use **8.2** (until September 2030). Other Redis 8.x lines end within months. |
| Python libraries | Newest stable version, locked with hashes | No LTS lines exist | Security fixes arrive only in new releases, so update at least monthly. |

Before you add or change any version:
1. Check the support dates on `https://endoflife.date/<product>`. Prefer a line with at least two years left and at least three patch releases.
2. Check the exact version for CVEs: `pip-audit` for packages, `trivy image` for images, and `https://osv.dev` or NVD for everything else.
3. If it is affected, use the nearest fixed patch in the same line. If there is none, use the neighboring supported line. If no version is safe, replace the component.
4. This table was checked on 2026-12-30. New CVEs appear daily, so rely on the CI check, not on this table.

---

## 3. Directory Layout & Architecture Rules

The backend codebase must strictly adhere to a clean, modular structure where the root application folder contains **ONLY** `main.py`, `__init__.py`, and the optional `seed.py`:

```
backend/
├── Dockerfile                   # Multi-stage build with one target per service (migrate, worker, beat, api)
├── docker-entrypoint.sh         # Database roles, migrations, and optional seed data (migrate target)
├── db_roles.py                  # Creates the limited database roles (docker-engineering skill)
├── .dockerignore                # Keeps .env, .git and caches out of the build
├── requirements.txt             # Locked Python dependencies with hashes
├── alembic.ini                  # Alembic database migration configuration
├── alembic/
│   ├── env.py                   # Async migration engine using SQLAlchemy Base metadata (Recipe 2)
│   ├── script.py.mako           # Migration template
│   └── versions/                # Sequentially numbered migrations (0001_..., 0002_...)
└── app/
    ├── __init__.py              # Package marker
    ├── main.py                  # Primary FastAPI entrypoint & middleware registry
    ├── seed.py                  # Optional starting data, safe to run many times
    ├── apis/                    # HTTP & SSE endpoint routers
    │   ├── __init__.py          # Unified api_router combining all sub-routers
    │   ├── health.py            # Liveness & readiness probes (/health)
    │   └── v1/                  # Versioned API routes
    │       ├── auth.py          # Signup, signin, token refresh, OAuth, 2FA
    │       ├── users.py         # User profile and account management
    │       ├── billing.py       # Subscriptions, invoices, payment webhooks
    │       ├── resources.py     # Primary domain resource CRUD endpoints
    │       └── tasks.py         # Long-running background job dispatch & status
    ├── core/                    # Core system infrastructure & dependencies
    │   ├── auth.py              # User authentication & API key dependency injection
    │   ├── config.py            # Pydantic Settings reading .env strictly
    │   ├── database.py          # AsyncEngine, AsyncSessionLocal & get_db provider
    │   ├── exceptions.py        # Global exception handlers & structured error responses
    │   ├── lifespan.py          # Application startup and shutdown lifecycle hooks
    │   ├── limiter.py           # In-memory or Redis-backed rate limiting
    │   ├── middleware.py        # Request timing, proxy redirection & security CORS
    │   ├── security.py          # Argon2id hashing & JWT encode/decode
    │   ├── telemetry.py         # OpenTelemetry tracing setup
    │   ├── webhooks.py          # Inbound webhook signature verification
    │   └── storage.py           # Database transaction helpers & audit persistence
    ├── models/                  # SQLAlchemy 2.0 ORM Declarative Entities
    │   ├── __init__.py          # Entity re-exports
    │   ├── entities.py          # Base, User, Tenant, Resource, AuditLog...
    │   └── enums.py             # Python str Enum definitions for all constrained fields
    ├── schemas/                 # Pydantic V2 Request, Response & DTO Schemas
    │   ├── __init__.py          # Schema re-exports
    │   ├── auth.py              # Login, Register, Token response schemas
    │   ├── users.py             # User profile input/output schemas
    │   ├── billing.py           # Invoices, subscriptions, cards
    │   └── resources.py         # Domain payload request & response models
    ├── services/                # Specialized domain services & background daemons
    │   ├── __init__.py
    │   ├── tasks.py             # Celery application & asynchronous worker tasks
    │   ├── maintenance.py       # Daily deletion of expired rows
    │   ├── external_api.py      # Upstream API integrations
    │   ├── safe_http.py         # SSRF-safe client for user-supplied URLs
    │   ├── sessions.py          # Refresh tokens, one-time tokens, TOTP
    │   ├── uploads.py           # File validation and storage
    │   └── notifications.py     # Email, SMS, and webhook notification dispatchers
    ├── utils/                   # Cross-cutting utilities & helpers
    │   ├── __init__.py
    │   ├── helpers.py           # String formatting, key masking, math utilities
    │   └── logger.py            # Structured JSON / console logging setup
    └── tests/                   # Pytest test suite
        ├── __init__.py
        ├── conftest.py          # Shared fixtures, test environment setup & overrides
        ├── test_auth.py         # Authentication and hashing tests
        ├── test_resources.py    # Resource CRUD integration tests
        ├── test_security.py     # Regression tests for OWASP security vulnerabilities
        └── test_health.py       # Liveness probe tests
```

### Architectural Layout Invariants
1. **Root Cleanliness**: The `app/` root directory contains **ONLY** `main.py`, `__init__.py`, and the optional `seed.py`. Never place routers, database entities, or business logic directly in the `app/` root.
2. **Layer Separation of Concerns**:
   - `models/`: SQLAlchemy ORM classes only. No API schemas or HTTP status codes.
   - `schemas/`: Pydantic V2 validation classes only. Never perform database queries inside schemas.
   - `apis/`: HTTP request handling and parameter extraction only. Delegate database persistence to `core/` or `services/`.
   - `core/`: Low-level system plumbing (sessions, auth providers, settings, middleware).

---

## 4. The 11 Invariable Backend Engineering Standards

Every production backend service must strictly adhere to these eleven core standards:

### Standard 1: Zero Public Host Ports & Edge Routing
- **Never expose raw internal database (`5432`), cache (`6379`), or application ports directly to `0.0.0.0` on the public host.**
- Internal services communicate over private, isolated container bridge networks.
- External ingress is strictly handled by an edge reverse proxy (Nginx, Traefik, Envoy, or Cloudflare Tunnel) terminating TLS, extracting real client IPs, and routing traffic to internal services.
- Database administration (DBeaver, psql, migrations) is executed inside containers or tunneled securely via SSH / Zero-Trust TCP listeners.

### Standard 2: Strict Zero-Defaults in Configuration (`.env > config > import from config`)
- **No hardcoded fallback strings, credentials, or magic connection strings exist in code:**
  ```python
  # ❌ FORBIDDEN: Silent fallback defaults hide misconfigurations and create security holes
  DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://user:pass@localhost/db")
  JWT_SECRET = os.getenv("JWT_SECRET", "super-secret-key")

  # ✅ CORRECT: Explicit Pydantic Settings validated from environment / .env
  from typing import Literal

  from pydantic import Field, SecretStr
  from pydantic_settings import BaseSettings, SettingsConfigDict


  class Settings(BaseSettings):
      model_config = SettingsConfigDict(
          env_file="../.env",  # Only for runs without Docker, started in backend/
          extra="ignore",
          hide_input_in_errors=True,  # Startup errors must not print secret values
      )

      APP_NAME: str
      ENVIRONMENT: Literal["development", "testing", "staging", "production"]
      DATABASE_URL: SecretStr
      DB_POOL_SIZE: int
      DB_MAX_OVERFLOW: int
      REDIS_URL: SecretStr
      CELERY_BROKER_URL: SecretStr
      CELERY_RESULT_BACKEND: SecretStr
      ALLOWED_ORIGINS: list[str]  # JSON: ["https://app.example.com"]
      JWT_SECRET: SecretStr = Field(min_length=32)
      JWT_ISSUER: str
      JWT_AUDIENCE: str
      ACCESS_TOKEN_TTL_SECONDS: int = Field(gt=0, le=900)
      REFRESH_TOKEN_TTL_DAYS: int = Field(gt=0, le=30)
      FIELD_ENCRYPTION_KEYS: SecretStr  # Comma-separated Fernet keys, newest first
      WEBHOOK_SECRET: SecretStr = Field(min_length=32)

  settings = Settings()
  ```
- **The `.env > config > import from config` Invariant**:
  - All variables, secret or not, are in one `.env` file (documented in `.env.example`, with dummy values for secrets). The Compose files only name it with `env_file` and list no variables (`docker-engineering` skill, Standard 1).
  - There is exactly one `.env`, in the project root. Never create `backend/.env`, `.env.local`, or `.env.prod`.
  - `app/core/config.py` loads them from the container environment into typed Pydantic `Settings`.
  - **A new setting changes three places in the same commit**: `Settings`, `.env`, and `.env.example`. The Compose files stay as they are. This also applies to the settings in the `references/` files.
  - **Every value has one place.** Do not add a setting for a value that is already in a Dockerfile, such as the port `8000`. Remove settings that no code reads. `API_INTERNAL_URL` is read by the frontend `dev` script, so it stays in `.env` but is not in `Settings`.
  - A variable that `Settings` needs and `.env` does not have is added, not given a default in code. Generate passwords and keys with `openssl rand -hex 32`, except `FIELD_ENCRYPTION_KEYS`: a Fernet key has another format, and a hex value stops the application at startup. Create it with `openssl rand -base64 32 | tr '+/' '-_'`. For a key from another company write `change-me` and tell the user its name.
  - Everywhere else across services, APIs, and background tasks: import `settings` directly (`from app.core.config import settings`). Zero occurrences of `os.getenv` or `os.environ` exist in domain logic or API routes.
- Type every secret as `SecretStr` and call `.get_secret_value()` only where it is consumed, so secrets never appear in logs, reprs, or tracebacks.
- `.env` files are never committed and never copied into an image. They are injected at runtime. Use different secrets per environment and rotate any secret that leaks.
- Missing required environment variables must cause the application to fail fast at startup with clear validation errors.

### Standard 3: Non-Blocking Async Invariant (Zero Thread Starvation)
- FastAPI routes must be declared as `async def`.
- **Never invoke synchronous, blocking network calls or CPU-intensive operations directly on the asyncio event loop:**
  ```python
  # ❌ FORBIDDEN: Blocks the single event loop thread; halts all other concurrent users
  @router.post("/process-data")
  async def process_data(payload: DataPayload):
      result = requests.post("https://external-api.com", json=payload.dict()) # BLOCKS!
      return result

  # ✅ CORRECT: Use non-blocking async clients (httpx2.AsyncClient)
  @router.post("/process-data")
  # request.app.state.http is one shared client created in the lifespan (Recipe 12), so connections are pooled
  async def process_data(payload: DataPayload, request: Request):
      res = await request.app.state.http.post("https://external-api.com", json=payload.model_dump())
      res.raise_for_status()
      return res.json()

  # ✅ CORRECT: Offload heavy operations (> 2.0s) to Celery background workers
  @router.post("/process-data/async")
  async def process_data_async(payload: DataPayload):
      # .delay() is synchronous network I/O, so it runs in a thread
      task = await asyncio.to_thread(execute_background_job.delay, payload.model_dump())
      return {"task_id": task.id, "status": "QUEUED"}
  ```
- CPU-bound library calls that must stay in the request (for example password hashing) run in a thread: `await asyncio.to_thread(...)`.
- Every outbound call has a timeout. Retry only idempotent calls, with exponential backoff and jitter.
- Dispatch a Celery task only **after** the database commit. Otherwise the worker can run before the row exists.

### Standard 4: Multi-Tenant Data Isolation & Relational Cascades
- Multi-tenancy is enforced on **every query, mutation, and aggregation**. Records must be strictly scoped to the authenticated `user_id` or `tenant_id`:
  ```python
  # ❌ FORBIDDEN: Missing tenant filter exposes cross-tenant data
  stmt = select(Resource).where(Resource.id == resource_id)

  # ✅ CORRECT: Scoped strictly to authenticated owner
  stmt = select(Resource).where(
      Resource.id == resource_id,
      Resource.user_id == current_user_id,
  )
  ```
- Foreign key constraints must explicitly declare deletion lifecycle actions:
  - `ondelete="CASCADE"` for owned sub-resources (e.g. user tokens, settings, private items).
  - `ondelete="SET NULL"` for immutable audit logs or usage history when a parent resource is removed.
- Task status endpoints need the same scoping. Celery result IDs have no owner, so store a job row with `user_id` and look the task up through it.
- Return `404`, not `403`, for another tenant's record, so IDs cannot be probed.
- Tenant scoping is not authorization. Role-restricted actions also check the user's role on the server.
- List endpoints are always paginated with an enforced maximum page size.
- SQLAlchemy ORM relationships must explicitly specify `cascade="all, delete-orphan"` and `passive_deletes=True`.

### Standard 5: Cryptographic Authentication & Token Derivation
- Authenticated user identity is derived **strictly from cryptographically verified tokens** (Bearer JWT signature verified with `JWT_SECRET`) or active database API keys.
- **Never trust client-supplied identity headers (e.g. `X-User-Id`, `X-Tenant-Id`) from incoming requests.** Any unverified headers must be stripped or ignored to prevent identity spoofing.
- **JWT verification** pins the algorithm list and requires `exp`, `iat`, `sub`, `iss`, and `aud`. Also check that the user still exists and is active (Recipe 9).
- **Session contract** (used by `authFetch` in the `frontend-engineering` skill):
  - Access tokens are short-lived (15 minutes or less) and returned in the JSON body as `access_token`.
  - Refresh tokens are random, stored hashed in the database, and sent only as a cookie: `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`.
  - `POST /api/v1/auth/refresh` rotates the refresh token. Reuse of an old token revokes the whole session family. Allow a grace window of a few seconds for parallel browser tabs.
  - Endpoints that read the cookie also check the `Origin` header.
  - Logout, password change, and account deactivation revoke refresh tokens.
- **Passwords** use Argon2id with a limited number of parallel hashes, because each one uses 19 MB of memory. Accept 12 to 128 characters. Existing bcrypt hashes: verify them with `bcrypt` at the next login, then store an Argon2id hash.
- **Do not write authentication from memory.** Use the tested recipes in `references/auth.md`.
- **Key rotation**: to rotate `JWT_SECRET`, accept the old key for verification only until the longest access token has expired. If other services verify tokens, use an asymmetric algorithm (`EdDSA` or `ES256`) with a `kid`, so they never hold the signing key.
- **API keys** are stored as SHA-256 hashes of high-entropy random values, shown once, and can be revoked.
- **Login, signup, password reset, and 2FA** are rate-limited in Redis (Recipe 13). In-memory limits do not work with several workers. These endpoints return the same response whether or not the account exists.
- **Webhook endpoints** verify an HMAC over the **raw body**, compare in constant time, reject old timestamps, and ignore event IDs already processed (Recipe 11).

### Standard 6: Outbound SSRF Protection & Safe Endpoint Validation
- Any feature permitting users or integrations to specify a custom webhook, callback URL, or outbound endpoint **MUST** pass through strict Server-Side Request Forgery (SSRF) validation before dispatch:
  - Prohibit non-HTTP/HTTPS schemes.
  - Resolve the hostname and reject it unless **every** address is public. Use an allowlist check (`ip.is_global`), not a list of blocked ranges. Block lists miss CGNAT (`100.64.0.0/10`), IPv6 unique-local (`fc00::/7`), and IPv4 addresses embedded in IPv6.
  - **Connect to the exact IP that was checked.** Validating the hostname and then letting the HTTP client resolve it again allows DNS rebinding.
  - Disable redirects and environment proxies. Limit ports, total time, and response size.
  - Use `safe_post` from Recipe 10. Do not write a new validator per feature.
  - Never forward master internal credentials or upstream platform keys to custom endpoints.
- Add a network-level egress rule that blocks private ranges and the metadata address as a second layer.

### Standard 7: Database Migration Discipline via Alembic
- **Never run DDL statements (`create_all`, table alterations) inside FastAPI worker lifespan or during incoming HTTP requests.**
- Migrations run **once per deployment** in a separate one-off job (the `migrate` service in the `docker-engineering` skill). Never chain them into the API start command: several replicas would run them at the same time, and a failed migration would become a restart loop.
  ```bash
  alembic upgrade head
  ```
- Keep migrations backward compatible with the running version (expand, deploy, backfill, then contract). Never drop or rename a column in the same release that stops using it.
- The application connects as the role `app`, which can only read and write rows. Migrations run as `migrator`: the entrypoint script of `migrate` puts `MIGRATOR_DATABASE_URL` in `DATABASE_URL`. A manual migration therefore also goes through that service: `docker compose run --rm -T acme-migrate`.
- On large PostgreSQL tables, set a `lock_timeout` and create indexes with `postgresql_concurrently=True` inside `op.get_context().autocommit_block()`.
- Take and verify a backup before any destructive migration.
- Migrations use their own engine (`alembic/env.py`, Recipe 2). The application engine stops every statement after 30 seconds, which would abort a long migration.
- A revision ID has at most 32 characters. A longer one fails, because Alembic stores it in a `VARCHAR(32)` column.
- Every database modification requires a new revision script under `alembic/versions/` containing both `upgrade()` and `downgrade()` methods.

### Standard 8: Concurrency Safety & Atomic Financial/Quota Operations
- Resource limits, billing balances, user credits, and rate counters must be protected against race conditions under concurrent load:
  - Use row-level locking (`select(...).with_for_update()`) or atomic SQL decrement expressions:
    ```sql
    UPDATE accounts SET balance = balance - :cost WHERE id = :id AND balance >= :cost;
    ```
  - Check the affected row count. `0` rows means insufficient balance, so stop.
  - **Reserve** the balance or quota and commit **before** dispatching a costly external operation, then settle or refund it. A separate check followed by a later deduction is a race.
- Store money as `Numeric` / `Decimal` or integer minor units. Never use `Float`.
- Payment and other non-repeatable `POST` endpoints accept an `Idempotency-Key`, stored under a unique constraint per user.

### Standard 9: Injection & Unsafe Input
- **SQL**: Use SQLAlchemy expressions or bound parameters (`text("... WHERE id = :id")`). Never build SQL with f-strings. Column names and sort directions cannot be bound, so map them through a fixed dictionary. Escape `%` and `_` in `LIKE` input (`column.contains(value, autoescape=True)`).
- **Commands**: Call `asyncio.create_subprocess_exec(program, *args)` with a fixed program. Never use `shell=True` or `os.system`. Put `--` before user-supplied arguments.
- **Deserialization**: Never use `pickle`, `marshal`, `eval`, `exec`, or `yaml.load` on data from outside. Use JSON with Pydantic, or `yaml.safe_load`. Celery accepts only JSON.
- **Files**: Resolve the path and require `path.is_relative_to(root)`. Prefer server-generated names. Check archive members for size and path before extracting.
- **Templates**: Never render a template string that contains user input. Keep autoescape on for HTML and email.
- **XML**: Parse with `defusedxml`.
- **Regular expressions**: Limit input length and avoid nested quantifiers such as `(a+)+`.
- **Mass assignment**: Request schemas use `extra="forbid"` and never contain `role`, `user_id`, `is_active`, or prices.

### Standard 10: AI & LLM Features
- Treat model output as **untrusted input**. Validate it with a Pydantic schema. Never pass it directly to SQL, a shell, `eval`, or unsanitized HTML.
- Treat documents, web pages, emails, and tool results given to a model as possible **prompt injection**. A system prompt is not a security boundary.
- Tools run with the permissions of the **current user**, and the server checks ownership again on every call. Require user confirmation before a tool sends, pays, deletes, or publishes.
- Do not combine private data, untrusted content, and free outbound network access in one agent. Together they allow data theft.
- Filter vector search by `user_id` / `tenant_id` in the query itself, not after retrieval.
- Set limits per user for requests, tokens, and cost. Set a maximum output length, a timeout, and a maximum number of tool steps.
- Never put secrets in prompts. Send only the personal data the task needs, and check the provider's data retention terms.

### Standard 11: Personal Data & Audit
- Collect only what the feature needs. Record why each personal field exists and how long it is kept, and delete it on schedule with a Celery task.
- Support account export and deletion, including files, caches, search indexes, and third-party systems.
- Encrypt disks and backups. Encrypt highly sensitive fields (2FA secrets, third-party tokens, government IDs) in the application as well.
- Never copy production data to development without anonymizing it.
- Write security events to an audit log (`references/quality-observability.md`).
- For strict tenant isolation, add PostgreSQL Row-Level Security as a second layer behind the query filters.

---

## 5. Implementation Recipes & Best Practices

### Recipe 1: Defining SQLAlchemy 2.0 ORM Entities

Files: `app/models/enums.py` and `app/models/entities.py`

```python
# 1. app/models/enums.py - String Enums for Constrained Fields
from enum import StrEnum


class UserRole(StrEnum):
    MEMBER = "member"
    ADMIN = "admin"
    OWNER = "owner"


class ResourceStatus(StrEnum):
    ACTIVE = "active"
    PAUSED = "paused"
    ARCHIVED = "archived"


# 2. app/models/entities.py - SQLAlchemy 2.0 Modern Async Declarative Models
from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Index, String, Text, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from app.models.enums import ResourceStatus, UserRole


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    password_hash: Mapped[str | None] = mapped_column(String(255))  # None for OAuth-only accounts
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(32), default=UserRole.MEMBER.value, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    token_version: Mapped[int] = mapped_column(default=1, nullable=False)  # Increase to end all sessions
    totp_secret: Mapped[str | None] = mapped_column(String(255))  # Encrypted
    totp_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    totp_last_step: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships with lifecycle cascades
    resources: Mapped[list[Resource]] = relationship(
        "Resource",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class Resource(Base):
    __tablename__ = "resources"
    # Matches the list query: filter by owner, newest first
    __table_args__ = (Index("ix_resources_user_id_created_at", "user_id", "created_at"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default=ResourceStatus.ACTIVE.value, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    user: Mapped[User] = relationship("User", back_populates="resources")
```

---

### Recipe 2: Writing an Alembic Migration

File: `alembic/versions/0002_add_resources_table.py`

```python
"""add resources table

Revision ID: 0002_add_resources_table
Revises: 0001_initial_schema
Create Date: 2026-10-15 12:00:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = '0002_add_resources_table'
down_revision: Union[str, None] = '0001_initial_schema'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

def upgrade() -> None:
    op.create_table(
        'resources',
        sa.Column('id', sa.String(length=64), nullable=False),
        sa.Column('user_id', sa.String(length=64), nullable=False),
        sa.Column('title', sa.String(length=255), nullable=False),
        sa.Column('content', sa.Text(), nullable=False),
        sa.Column('status', sa.String(length=32), nullable=False, server_default='active'),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_resources_user_id_created_at', 'resources', ['user_id', 'created_at'])

def downgrade() -> None:
    op.drop_index('ix_resources_user_id_created_at', table_name='resources')
    op.drop_table('resources')
```

---

File: `alembic/env.py`

```python
import asyncio

from alembic import context
from sqlalchemy import Connection
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.models import auth, entities  # noqa: F401 - every module with models, or autogenerate drops its tables


def run_migrations(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=entities.Base.metadata)
    with context.begin_transaction():
        context.run_migrations()


async def main() -> None:
    engine = create_async_engine(
        settings.DATABASE_URL.get_secret_value(),
        poolclass=NullPool,
        hide_parameters=True,
        connect_args={"server_settings": {"lock_timeout": "5000"}},  # Fail instead of blocking the live application
    )
    async with engine.connect() as connection:
        await connection.run_sync(run_migrations)


asyncio.run(main())
```

`alembic check` reports models that have no migration. Run it in CI after `alembic upgrade head`.

---

### Recipe 3: Defining Pydantic V2 Schemas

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

### Recipe 4: Constructing FastAPI Routes with Dependency Injection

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

### Recipe 5: Asynchronous Background Job Processing (Celery + Redis)

File: `app/services/tasks.py` (install `celery[redis]`; plain `celery` lacks packages the Redis transport needs)

```python
from typing import Any

from celery import Celery, Task
from celery.schedules import crontab

from app.core.config import settings

celery_app = Celery(
    "app_worker",
    broker=settings.CELERY_BROKER_URL.get_secret_value(),
    backend=settings.CELERY_RESULT_BACKEND.get_secret_value(),
    # Every other module that defines tasks. The worker discards tasks from modules that are not listed.
    include=["app.services.maintenance", "app.services.notifications"],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    # Hung tasks are killed instead of occupying a worker forever
    task_soft_time_limit=540,
    task_time_limit=600,
    # Redeliver work if a worker dies. Tasks can run twice, so every task must be idempotent.
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,
    # Must be longer than task_time_limit, or Redis redelivers tasks that are still running
    broker_transport_options={"visibility_timeout": 3600},
    result_expires=86400,
    beat_schedule={
        "delete-expired-rows": {"task": "delete_expired_rows", "schedule": crontab(hour=3, minute=0)},
    },
)


@celery_app.task(
    name="execute_heavy_task",
    bind=True,
    autoretry_for=(ConnectionError, TimeoutError),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=5,
)
def execute_heavy_task(self: Task, payload_dict: dict[str, Any]) -> dict[str, Any]:
    task_id = self.request.id
    # Perform compute, generate exports, send batched notifications
    return {"status": "SUCCESS", "task_id": task_id, "output": "Completed successfully."}
```

Tasks are synchronous functions. A task that needs the database runs one coroutine with `asyncio.run()` and opens its session with `TaskSessionLocal` (Recipe 8). `AsyncSessionLocal` fails there from the second task on, because its pooled connections belong to the event loop of the first task. Example: `app/services/maintenance.py` in `references/auth.md`.

---

### Recipe 6: Real-Time Server-Sent Events (SSE) Streaming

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

### Recipe 7: Global Exception Handling & Error Formats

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

### Recipe 8: Database Engine & Session Dependency

File: `app/core/database.py` (requires `fastapi>=0.121`)

```python
from collections.abc import AsyncGenerator
from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings

engine = create_async_engine(
    settings.DATABASE_URL.get_secret_value(),
    pool_size=settings.DB_POOL_SIZE,
    max_overflow=settings.DB_MAX_OVERFLOW,
    pool_pre_ping=True,
    pool_recycle=1800,
    hide_parameters=True,  # Database errors must not write emails or password hashes to the log
    connect_args={"server_settings": {"statement_timeout": "30000"}},  # milliseconds
)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False)

# For Celery tasks only. Every asyncio.run() has a new event loop, so connections cannot be reused.
task_engine = create_async_engine(settings.DATABASE_URL.get_secret_value(), poolclass=NullPool, hide_parameters=True)
TaskSessionLocal = async_sessionmaker(task_engine, expire_on_commit=False)


async def get_db() -> AsyncGenerator[AsyncSession]:
    # Closing the session rolls back anything the route did not commit
    async with AsyncSessionLocal() as session:
        yield session


# scope="function" releases the connection before the response is sent.
# The default scope would hold it for the whole duration of a streaming response.
DbSession = Annotated[AsyncSession, Depends(get_db, scope="function")]
```

- Routes that write must call `await db.commit()`. `flush()` alone loses the data.
- Keep `replicas x workers x (DB_POOL_SIZE + DB_MAX_OVERFLOW)`, plus Celery connections, below PostgreSQL `max_connections`.
- The application connects as a role that is not a superuser. Use a separate role for migrations.

---

### Recipe 9: Password Hashing, JWT & Current User

```python
# 1. app/core/security.py
import asyncio
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.core.config import settings

ALGORITHM = "HS256"
_hasher = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1)  # OWASP Argon2id minimum
_slots = asyncio.Semaphore(4)  # Limits memory: 4 x 19 MB per worker process
# Checked when the account does not exist, so response time does not reveal it
_DUMMY_HASH = _hasher.hash("dummy-password")


async def hash_password(password: str) -> str:
    async with _slots:
        return await asyncio.to_thread(_hasher.hash, password)


async def verify_password(password: str, password_hash: str | None) -> bool:
    async with _slots:
        try:
            await asyncio.to_thread(_hasher.verify, password_hash or _DUMMY_HASH, password)
        except VerificationError, InvalidHashError:
            return False
    return password_hash is not None


def needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


def create_access_token(user_id: str, token_version: int) -> str:
    now = datetime.now(UTC)
    claims = {
        "sub": user_id,
        "ver": token_version,
        "iat": now,
        "exp": now + timedelta(seconds=settings.ACCESS_TOKEN_TTL_SECONDS),
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
    }
    return jwt.encode(claims, settings.JWT_SECRET.get_secret_value(), algorithm=ALGORITHM)


def decode_access_token(token: str) -> tuple[str, int]:
    """Return the user ID and token version, or raise jwt.InvalidTokenError."""
    claims = jwt.decode(
        token,
        settings.JWT_SECRET.get_secret_value(),
        algorithms=[ALGORITHM],  # Never read the algorithm from the token
        issuer=settings.JWT_ISSUER,
        audience=settings.JWT_AUDIENCE,
        options={"require": ["exp", "iat", "sub", "iss", "aud", "ver"]},
    )
    return claims["sub"], int(claims["ver"])


# 2. app/core/auth.py
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import DbSession
from app.core.security import decode_access_token
from app.models.entities import User

bearer = HTTPBearer(auto_error=False)


async def authenticate(db: AsyncSession, token: str) -> str | None:
    """Return the user ID for a valid access token. Also used for WebSockets."""
    try:
        user_id, version = decode_access_token(token)
    except jwt.InvalidTokenError, ValueError:
        return None
    # A valid signature is not enough: the account may be disabled or its sessions ended
    stmt = select(User.id).where(User.id == user_id, User.is_active.is_(True), User.token_version == version)
    return await db.scalar(stmt)


async def get_current_user_id(
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> str:
    user_id = await authenticate(db, credentials.credentials) if credentials else None
    if user_id is None:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "Not authenticated.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user_id


CurrentUserId = Annotated[str, Depends(get_current_user_id)]
```

---

### Recipe 10: SSRF-Safe Outbound Requests

File: `app/services/safe_http.py`

```python
import asyncio
import ipaddress
import socket

import httpx2

MAX_RESPONSE_BYTES = 1_000_000
TOTAL_TIMEOUT_SECONDS = 15
PUBLIC_IPV6 = ipaddress.ip_network("2000::/3")  # is_global is also true for unassigned and NAT64 ranges


class UnsafeURLError(ValueError):
    pass


def is_public_ip(value: str) -> bool:
    ip = ipaddress.ip_address(value)
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        elif ip not in PUBLIC_IPV6 or ip.sixtofour:  # 6to4 can embed a private IPv4 address
            return False
    return ip.is_global and not ip.is_multicast


async def _resolve_public_ip(host: str, port: int) -> str:
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError) as exc:
        raise UnsafeURLError("Hostname does not resolve.") from exc
    ips = [str(info[4][0]) for info in infos]
    if not ips or not all(is_public_ip(ip) for ip in ips):
        raise UnsafeURLError("Destination is not a public address.")
    return ips[0]


async def safe_post(url: str, content: bytes, headers: dict[str, str]) -> tuple[int, bytes]:
    """POST to a user-supplied URL. Connects to the validated IP, so DNS rebinding has no effect."""
    try:
        target = httpx2.URL(url)
    except httpx2.InvalidURL as exc:
        raise UnsafeURLError("Invalid URL.") from exc
    if target.scheme not in ("http", "https") or not target.host or target.userinfo:
        raise UnsafeURLError("Only plain http(s) URLs are allowed.")
    if target.port not in (None, 80, 443):
        raise UnsafeURLError("Port is not allowed.")

    async with asyncio.timeout(TOTAL_TIMEOUT_SECONDS):
        hostname = target.raw_host.decode()
        ip = await _resolve_public_ip(hostname, target.port or (443 if target.scheme == "https" else 80))
        async with httpx2.AsyncClient(follow_redirects=False, trust_env=False, timeout=10.0) as client:
            async with client.stream(
                "POST",
                target.copy_with(host=ip),
                content=content,
                # identity + aiter_raw: a small compressed response cannot expand in memory
                headers={**headers, "Host": target.netloc.decode(), "Accept-Encoding": "identity"},
                extensions={"sni_hostname": hostname},  # TLS is still verified against the hostname
            ) as response:
                body = b""
                async for chunk in response.aiter_raw():
                    body += chunk
                    if len(body) > MAX_RESPONSE_BYTES:
                        raise UnsafeURLError("Response is too large.")
                return response.status_code, body
```

---

### Recipe 11: Verifying Inbound Webhooks

File: `app/core/webhooks.py`

```python
import hashlib
import hmac
import time

from fastapi import HTTPException, Request, status

from app.core.config import settings

MAX_AGE_SECONDS = 300


async def verified_webhook_body(request: Request) -> bytes:
    """Dependency that returns the raw body. The signature covers "<timestamp>.<body>"."""
    body = await request.body()  # Raw bytes: re-serialized JSON does not match the signature
    timestamp = request.headers.get("x-timestamp", "")
    signature = request.headers.get("x-signature-256", "").removeprefix("sha256=")
    secret = settings.WEBHOOK_SECRET.get_secret_value().encode()
    expected = hmac.new(secret, timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()
    # Compare bytes: compare_digest raises TypeError on non-ASCII strings
    if not hmac.compare_digest(expected.encode(), signature.encode()):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid signature.")
    # The timestamp is signed, so it is known to be a sender-made integer from here on
    if abs(time.time() - int(timestamp)) > MAX_AGE_SECONDS:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Stale webhook.")
    return body
```

- Insert the provider's event ID into a table with a unique constraint in the same transaction as the side effect. A duplicate returns `200` and does nothing.
- Header names and signed content differ per provider (Stripe, GitHub). Prefer the provider's official verification function.

---

### Recipe 12: Application Entrypoint & Health Probes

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

### Recipe 13: Redis-Backed Rate Limiting

File: `app/core/limiter.py`

```python
import ipaddress
import logging
from collections.abc import Awaitable, Callable

from fastapi import HTTPException, Request, status
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.config import settings

logger = logging.getLogger(__name__)
redis = Redis.from_url(settings.REDIS_URL.get_secret_value(), socket_timeout=2, socket_connect_timeout=2)


def client_network(request: Request) -> str:
    """One client. An IPv6 user controls a whole /64 network, so all its addresses count as one."""
    host = request.client.host if request.client else "unknown"
    if ":" not in host or "." in host:
        return host
    return str(ipaddress.ip_network(f"{host}/64", strict=False))


async def enforce_rate_limit(
    name: str, identity: str, limit: int, window_seconds: int, fail_open: bool = False
) -> None:
    """Fixed window. If Valkey is down, refuse with 503, or allow the request when fail_open is set."""
    key = f"ratelimit:{name}:{identity}"
    try:
        async with redis.pipeline(transaction=True) as pipe:
            pipe.incr(key)
            pipe.expire(key, window_seconds, nx=True)
            count, _ = await pipe.execute()
    except RedisError:
        logger.exception("rate limiter unavailable name=%s", name)
        if fail_open:
            return
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Try again later.") from None
    if count > limit:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many requests.",
            headers={"Retry-After": str(window_seconds)},
        )


def rate_limit(
    name: str, limit: int, window_seconds: int, fail_open: bool = False
) -> Callable[[Request], Awaitable[None]]:
    """Per client IP. Usage: dependencies=[Depends(rate_limit("search", 30, 60, fail_open=True))]"""

    async def dependency(request: Request) -> None:
        await enforce_rate_limit(name, client_network(request), limit, window_seconds, fail_open)

    return dependency
```

- Keep `fail_open=False` for login, signup, reset, 2FA, and anything that costs money. Use `fail_open=True` only where availability matters more than the limit.
- For login, also limit per account identifier. Attackers rotate IP addresses. The cost of this limit: someone who knows an email address can block its login for one window, so keep the window short and never lock an account permanently.

---

### Recipe 14: Structured Logging & Request ID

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

## 6. Testing, Mathematical & Routing Standards

### A. Testing & Quality Assurance Standard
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

### B. Standard Arithmetic Half-Up Rounding Invariant
Python's built-in `round()` implements round-to-even (banker's rounding), where `76.5` rounds down to `76`. When business logic, scoring benchmarks, or frontend JavaScript (`Math.round`) require standard half-up arithmetic rounding (where `.5` rounds up to `77`), always use explicit half-up rounding:
```python
import math

def round_half_up(value: float) -> int:
    """Standard arithmetic rounding: 76.5 -> 77, 76.4 -> 76."""
    return int(math.floor(value + 0.5))
```
This is for scores and display values only. For money, use `Decimal(value).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)` on a `Decimal` or string, never on a float.

### C. Security Validation for Path Parameters with Encoded Slashes
When designing FastAPI endpoints that accept IDs susceptible to directory traversal attacks (e.g. `bad%2F..%2Fid`), declare the parameter with the `:path` converter (e.g. `/{conversation_id:path}`). This prevents Starlette from returning an automatic 404 on encoded slashes (`%2F`) and allows custom security validators to intercept and return a proper HTTP 400 Bad Request.

A `:path` parameter also matches every deeper route (`/{id}/messages`), so register it last. It adds no protection by itself: the handler must validate the ID against a strict pattern such as `^[A-Za-z0-9_-]{1,64}$` before using it. If a plain `404` is acceptable, use a normal parameter.

### D. Observability & Supply Chain
- Emit structured JSON logs that include the `X-Request-ID` set by the proxy (Recipe 14). Never log tokens, passwords, cookies, or full request bodies.
- Keep `/metrics`, `/docs`, and admin dashboards off the public proxy, or put them behind authentication.
- Alert on error rate, p95 latency, queue depth, database connections, and disk usage.
- Lock dependencies with hashes (`uv pip compile requirements.in --universal --python-version 3.14 --generate-hashes -o requirements.txt`). Run `pip-audit` in CI and every night, because CVEs are published after a build.
- Before adding a package, check its exact name (typosquatting), maintainer, release history, and OSV entries. Prefer versions that are at least 7 days old: `uv pip compile --exclude-newer <date>`.
- When a task must follow a database change without fail, write an outbox row in the same transaction and let a worker dispatch it.

---

## 7. AI Agent Pre-Commit Verification Checklist

Before completing any backend code modification or submitting a PR, the AI agent must verify:

- [ ] **No Host Ports Exposed**: Docker configuration does not bind database or cache ports to `0.0.0.0`.
- [ ] **Strict `.env > config > import from config`**: All variables reside in `.env`. They are parsed via `app/core/config.py`, and imported via `from app.core.config import settings` (zero `os.getenv` in routes).
- [ ] **Settings Match**: `Settings`, `.env`, and `.env.example` contain the same variables, except those that only PostgreSQL, Valkey, the `migrate` service, or the frontend reads. No other env file exists.
- [ ] **Zero-Defaults Respected**: All secrets and environment variables are defined in `Settings` without fallback strings.
- [ ] **Alembic Migration Present**: Any ORM model addition or modification in `entities.py` includes a corresponding migration script in `alembic/versions/`.
- [ ] **Async Non-Blocking**: No synchronous blocking network calls or CPU loops inside `async def` routes.
- [ ] **Half-Up Rounding Applied**: Benchmarks and scores requiring JS/Excel alignment use `round_half_up()`.
- [ ] **Multi-Tenant Isolation**: Every database query and mutation filters strictly by the authenticated `user_id` / `tenant_id`.
- [ ] **SSRF Validation**: Any outbound custom URL goes through `safe_post` (public IPs only, pinned connection, no redirects).
- [ ] **Explicit Pydantic Schemas**: All endpoints accept and return typed Pydantic V2 models.
- [ ] **Versions Are Supported & Clean**: Every version follows the Version Policy, and `pip-audit` reports nothing.
- [ ] **No Injection Paths**: No SQL built from strings, no shell calls, no unsafe deserialization (Standard 9).
- [ ] **Auth Follows the Reference**: Authentication code matches `references/auth.md`, including its required tests.
- [ ] **Uploads & WebSockets**: They follow `references/uploads-websockets.md`.
- [ ] **AI Features**: Model output is validated, tools check ownership, and cost limits exist (Standard 10).
- [ ] **Static Checks Pass**: `ruff check` and `mypy` report no errors.
- [ ] **Writes Are Committed**: Every mutating route calls `await db.commit()` before returning.
- [ ] **Endpoints Authenticated**: Every non-public route, including streaming and task status, depends on `CurrentUserId`.
- [ ] **Auth Endpoints Rate-Limited**: Login, signup, reset, and 2FA use the Redis limiter.
- [ ] **No Data Leaks in Errors or Logs**: Error responses contain no input values, stack traces, or secrets.
- [ ] **Background Tasks Are Idempotent**: Tasks have time limits and are safe to run twice. Their module is in `include`, and database access uses `TaskSessionLocal`.
- [ ] **Clean Router Registration**: New routers are mounted in `app/apis/__init__.py`.
- [ ] **Automated Tests Pass**: Pytest suite executes cleanly without regressions.

# Backend Architecture & Layout

## System Architecture & Topology

Modern production web application backends are designed as **stateless, asynchronous microservices** optimized for horizontal scalability, zero-downtime deployments, strict tenant isolation, and low-latency client communication (REST, SSE streaming, and WebSockets).

---

## Standard Microservice Topology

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

## Directory Layout & Architecture Rules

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

---

## Architectural Layout Invariants
1. **Root Cleanliness**: The `app/` root directory contains **ONLY** `main.py`, `__init__.py`, and the optional `seed.py`. Never place routers, database entities, or business logic directly in the `app/` root.
2. **Layer Separation of Concerns**:
   - `models/`: SQLAlchemy ORM classes only. No API schemas or HTTP status codes.
   - `schemas/`: Pydantic V2 validation classes only. Never perform database queries inside schemas.
   - `apis/`: HTTP request handling and parameter extraction only. Delegate database persistence to `core/` or `services/`.
   - `core/`: Low-level system plumbing (sessions, auth providers, settings, middleware).

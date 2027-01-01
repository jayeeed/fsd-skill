---
name: backend-engineering
description: "Use when building, changing, or reviewing a Python backend: FastAPI endpoints, SQLAlchemy models, Alembic migrations, Pydantic schemas, Celery tasks, authentication, webhooks, SSRF protection, rate limiting, or SSE streaming."
---

# Backend Engineering

Standards and tested recipes for production Python backends: FastAPI, SQLAlchemy 2 (async), Pydantic 2, PostgreSQL, Valkey, and Celery.

This file is the index. The full rules and the tested code are in `references/`. Read the matching file before you write code, and do not write it from memory.

## When to Apply

Use this skill for every change to a Python backend: endpoints, database models, migrations, schemas, background jobs, authentication, webhooks, uploads, streaming, outbound requests, tests, and logs.

For containers, Compose, and Nginx use `docker-engineering`. For the browser side use `frontend-engineering`.

## Standards by Priority

All eleven are mandatory. If two goals conflict, the higher priority wins. "Standard N" always means this table, in every file of the skill. The full text is in `references/standards.md`.

| Priority | Standard | Must Have | Never |
| :--- | :--- | :--- | :--- |
| CRITICAL | 4. Tenant isolation | Every query filters by the authenticated `user_id` or `tenant_id`. `404` for the record of another tenant | A query by ID alone, a list without a maximum page size |
| CRITICAL | 5. Authentication | Verified JWT, refresh token in an `HttpOnly` cookie, Argon2id, limits in Redis | Identity from headers such as `X-User-Id`, authentication code from memory |
| CRITICAL | 9. Injection & input | Bound parameters, `extra="forbid"`, checked paths | SQL from f-strings, `shell=True`, `pickle`, `eval` |
| CRITICAL | 6. SSRF protection | `safe_post` for every URL that a user supplies | Checking the host name and letting the client resolve it again |
| CRITICAL | 8. Concurrency & money | Row locks or atomic updates, `Decimal`, `Idempotency-Key` | `Float` for money, a check followed by a later deduction |
| CRITICAL | 2. Configuration | One `.env` in the project root, read by `Settings`, secrets as `SecretStr` | Default values for settings, `os.getenv` in the code, a second env file |
| CRITICAL | 1. No public ports | Access only through the reverse proxy | Database, cache, or API port on `0.0.0.0` |
| HIGH | 7. Migrations | Alembic revision with `upgrade()` and `downgrade()`, run by the `migrate` service | `create_all`, migrations in the API start command |
| HIGH | 3. Async | `async def`, async clients, timeouts, threads or Celery for heavy work | Blocking calls in the event loop, a Celery task sent before the commit |
| HIGH | 10. AI features | Validated model output, ownership checks in tools, limits for cost | Model output in SQL, a shell, or HTML |
| HIGH | 11. Personal data | Export, deletion, retention periods, audit log | Production data in development |

## Which File to Read

| Task | File |
| :--- | :--- |
| Any change | `references/standards.md`: the standards that apply to the task |
| New project, or where a file belongs | `references/architecture.md` |
| Models, migrations, engine and sessions (Recipes 1, 2, 8) | `references/database.md` |
| Schemas, routes, SSE, error format, entrypoint and health, rounding, path parameters (Recipes 3, 4, 6, 7, 12) | `references/api.md` |
| Password hashing, JWT, outbound requests, webhooks, rate limits (Recipes 9, 10, 11, 13) | `references/security.md` |
| Signup, login, refresh, logout, password reset, email verification, 2FA, OAuth | `references/auth.md` |
| Celery tasks and schedules (Recipe 5) | `references/background-jobs.md` |
| File uploads, WebSockets | `references/uploads-websockets.md` |
| Tests, linting, types, logging, tracing, audit log, dependencies (Recipe 14) | `references/quality-observability.md` |
| Adding or changing a version or a package | `references/version-policy.md` and `--domain versions` |

## Running the Search Tool

Run it from the folder of this SKILL.md, or with its full path. It needs Python 3 and nothing else. Without Python, use the table "Which File to Read" and open the CSV files directly.

```bash
python3 scripts/search.py "refresh token"                     # Every domain
python3 scripts/search.py "refresh token" --domain guide      # Only the reference files
python3 scripts/search.py "postgresql" --domain versions
python3 scripts/search.py --domain checklist                     # The whole list
```

A `guide` result is a file with line numbers: read those lines completely, because the result shows only the title.

| Domain | Content |
| :--- | :--- |
| `guide` | The sections of all reference files |
| `stack` | The library for each layer, and its role |
| `versions` | Supported versions, until when, and what not to use |
| `checklist` | The checks before delivery |

## Workflow

1. **Look at the project first**: its layout, its versions, and the code next to your change. Keep the names and patterns that it already has, unless they break a standard.
2. **Find the rules**: read the standards for the task, then the recipe from the table. If you are not sure which one, search.
3. **Write the code** from the recipe. Recipes depend on each other: if one imports a file that the project does not have, search for that file name and add it too.
4. **Complete the change in the same commit**: a model needs its migration, a setting needs `Settings`, `.env`, and `.env.example`, and a resource needs its tenant isolation test.
5. **Run** the tests, `ruff check`, `mypy`, and `pip-audit`.


## Before Delivering

Print the checklist and check every point that applies to the change:

```bash
python3 scripts/search.py --domain checklist
```

Tell the user which points fail or could not be checked.

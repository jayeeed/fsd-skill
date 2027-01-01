# The 11 Backend Engineering Standards

## Standard 1: Zero Public Host Ports & Edge Routing
- **Never expose raw internal database (`5432`), cache (`6379`), or application ports directly to `0.0.0.0` on the public host.**
- Internal services communicate over private, isolated container bridge networks.
- External ingress is strictly handled by an edge reverse proxy (Nginx, Traefik, Envoy, or Cloudflare Tunnel) terminating TLS, extracting real client IPs, and routing traffic to internal services.
- Database administration (DBeaver, psql, migrations) is executed inside containers or tunneled securely via SSH / Zero-Trust TCP listeners.

---

## Standard 2: Strict Zero-Defaults in Configuration (`.env > config > import from config`)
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

---

## Standard 3: Non-Blocking Async Invariant (Zero Thread Starvation)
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

---

## Standard 4: Multi-Tenant Data Isolation & Relational Cascades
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

---

## Standard 5: Cryptographic Authentication & Token Derivation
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

---

## Standard 6: Outbound SSRF Protection & Safe Endpoint Validation
- Any feature permitting users or integrations to specify a custom webhook, callback URL, or outbound endpoint **MUST** pass through strict Server-Side Request Forgery (SSRF) validation before dispatch:
  - Prohibit non-HTTP/HTTPS schemes.
  - Resolve the hostname and reject it unless **every** address is public. Use an allowlist check (`ip.is_global`), not a list of blocked ranges. Block lists miss CGNAT (`100.64.0.0/10`), IPv6 unique-local (`fc00::/7`), and IPv4 addresses embedded in IPv6.
  - **Connect to the exact IP that was checked.** Validating the hostname and then letting the HTTP client resolve it again allows DNS rebinding.
  - Disable redirects and environment proxies. Limit ports, total time, and response size.
  - Use `safe_post` from Recipe 10. Do not write a new validator per feature.
  - Never forward master internal credentials or upstream platform keys to custom endpoints.
- Add a network-level egress rule that blocks private ranges and the metadata address as a second layer.

---

## Standard 7: Database Migration Discipline via Alembic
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

---

## Standard 8: Concurrency Safety & Atomic Financial/Quota Operations
- Resource limits, billing balances, user credits, and rate counters must be protected against race conditions under concurrent load:
  - Use row-level locking (`select(...).with_for_update()`) or atomic SQL decrement expressions:
    ```sql
    UPDATE accounts SET balance = balance - :cost WHERE id = :id AND balance >= :cost;
    ```
  - Check the affected row count. `0` rows means insufficient balance, so stop.
  - **Reserve** the balance or quota and commit **before** dispatching a costly external operation, then settle or refund it. A separate check followed by a later deduction is a race.
- Store money as `Numeric` / `Decimal` or integer minor units. Never use `Float`.
- Payment and other non-repeatable `POST` endpoints accept an `Idempotency-Key`, stored under a unique constraint per user.

---

## Standard 9: Injection & Unsafe Input
- **SQL**: Use SQLAlchemy expressions or bound parameters (`text("... WHERE id = :id")`). Never build SQL with f-strings. Column names and sort directions cannot be bound, so map them through a fixed dictionary. Escape `%` and `_` in `LIKE` input (`column.contains(value, autoescape=True)`).
- **Commands**: Call `asyncio.create_subprocess_exec(program, *args)` with a fixed program. Never use `shell=True` or `os.system`. Put `--` before user-supplied arguments.
- **Deserialization**: Never use `pickle`, `marshal`, `eval`, `exec`, or `yaml.load` on data from outside. Use JSON with Pydantic, or `yaml.safe_load`. Celery accepts only JSON.
- **Files**: Resolve the path and require `path.is_relative_to(root)`. Prefer server-generated names. Check archive members for size and path before extracting.
- **Templates**: Never render a template string that contains user input. Keep autoescape on for HTML and email.
- **XML**: Parse with `defusedxml`.
- **Regular expressions**: Limit input length and avoid nested quantifiers such as `(a+)+`.
- **Mass assignment**: Request schemas use `extra="forbid"` and never contain `role`, `user_id`, `is_active`, or prices.

---

## Standard 10: AI & LLM Features
- Treat model output as **untrusted input**. Validate it with a Pydantic schema. Never pass it directly to SQL, a shell, `eval`, or unsanitized HTML.
- Treat documents, web pages, emails, and tool results given to a model as possible **prompt injection**. A system prompt is not a security boundary.
- Tools run with the permissions of the **current user**, and the server checks ownership again on every call. Require user confirmation before a tool sends, pays, deletes, or publishes.
- Do not combine private data, untrusted content, and free outbound network access in one agent. Together they allow data theft.
- Filter vector search by `user_id` / `tenant_id` in the query itself, not after retrieval.
- Set limits per user for requests, tokens, and cost. Set a maximum output length, a timeout, and a maximum number of tool steps.
- Never put secrets in prompts. Send only the personal data the task needs, and check the provider's data retention terms.

---

## Standard 11: Personal Data & Audit
- Collect only what the feature needs. Record why each personal field exists and how long it is kept, and delete it on schedule with a Celery task.
- Support account export and deletion, including files, caches, search indexes, and third-party systems.
- Encrypt disks and backups. Encrypt highly sensitive fields (2FA secrets, third-party tokens, government IDs) in the application as well.
- Never copy production data to development without anonymizing it.
- Write security events to an audit log (`references/quality-observability.md`).
- For strict tenant isolation, add PostgreSQL Row-Level Security as a second layer behind the query filters.

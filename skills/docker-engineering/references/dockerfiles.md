# Dockerfile Specifications

## Specification A: Python Asynchronous Web Service (`backend/Dockerfile`)

```dockerfile
# syntax=docker/dockerfile:1
FROM python:3.14-alpine AS builder

RUN apk add --no-cache gcc musl-dev libffi-dev

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY requirements.txt .
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --require-hashes -r requirements.txt && \
    pip uninstall -y pip

FROM python:3.14-alpine AS runner

RUN apk upgrade --no-cache && \
    pip uninstall -y pip && \
    rm -rf /usr/local/lib/python3.14/ensurepip

WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH="/opt/venv/bin:$PATH"

RUN addgroup -S -g 1001 appgroup && \
    adduser -S -D -H -u 1001 -G appgroup appuser

COPY --from=builder /opt/venv /opt/venv
COPY alembic.ini .
COPY alembic/ ./alembic/
COPY app/ ./app/

USER appuser

FROM runner AS migrate
COPY db_roles.py .
COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["docker-entrypoint.sh"]

FROM runner AS worker
HEALTHCHECK --interval=60s --timeout=20s --retries=3 --start-period=30s --start-interval=5s \
  CMD celery -A app.services.tasks.celery_app inspect ping -d "celery@$HOSTNAME" || exit 1
CMD ["celery", "-A", "app.services.tasks.celery_app", "worker", "--loglevel=info", "--concurrency=4"]

FROM runner AS beat
CMD ["celery", "-A", "app.services.tasks.celery_app", "beat", "--loglevel=info", \
     "--schedule=/tmp/celerybeat-schedule", "--pidfile="]

FROM runner AS api
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=5s --retries=3 --start-period=15s \
  CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/ready', timeout=3)"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", \
     "--proxy-headers", "--forwarded-allow-ips", "*", "--no-server-header", \
     "--timeout-graceful-shutdown", "25", "--ws-max-size", "65536"]
```

- `gcc`, `musl-dev`, and `libffi-dev` compile packages without a musl wheel. They stay in the builder stage.
- `requirements.txt` contains hashes, so a tampered package fails the build.
- The runner upgrades the OS packages (CVE fixes) and has no `pip`, because production never installs packages.
- All targets share the runner layers. The last target, `api`, is the default.
- `beat` has no healthcheck: it has no status command, and it exits when it fails, so Docker restarts it.
- Uvicorn reads the number of worker processes from `WEB_CONCURRENCY`.
- `--forwarded-allow-ips "*"` is safe only while port 8000 is unreachable except through Nginx.

`backend/docker-entrypoint.sh` (used only by the `migrate` target):

```bash
#!/bin/sh
set -eu

python db_roles.py

export DATABASE_URL="${MIGRATOR_DATABASE_URL:?}"
alembic upgrade head

if [ "${SEED_DATA:-false}" = "true" ]; then
  python -m app.seed
fi
```

- The script replaces `DATABASE_URL` with the one of the `migrator` role, because the application role cannot change tables.
- `SEED_DATA=true` loads starting data. `app/seed.py` must be safe to run many times, for example with `ON CONFLICT DO NOTHING`.

`backend/db_roles.py` (used only by the `migrate` target):

```python
"""Create the limited database roles. Safe to run many times. Also applies changed passwords."""
import asyncio
import os

import asyncpg

GRANTS = """
GRANT migrator TO CURRENT_USER;
ALTER ROLE app CONNECTION LIMIT 80;
ALTER SCHEMA public OWNER TO migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app;
"""


async def main() -> None:
    env = os.environ
    conn = await asyncpg.connect(env["ADMIN_DATABASE_URL"])
    database = await conn.fetchval("SELECT current_database()")

    async def run(template: str, *args: str) -> None:
        params = ", ".join(f"${i}::text" for i in range(2, len(args) + 2))
        await conn.execute(await conn.fetchval(f"SELECT format($1::text, {params})", template, *args))

    try:
        async with conn.transaction():
            for role, password in (
                ("migrator", env["MIGRATOR_DB_PASSWORD"]),
                ("app", env["APP_DB_PASSWORD"]),
            ):
                if not await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = $1", role):
                    await run("CREATE ROLE %I", role)
                await run("ALTER ROLE %I LOGIN PASSWORD %L", role, password)
            await run("REVOKE ALL ON DATABASE %I FROM PUBLIC", database)
            await run("GRANT CONNECT ON DATABASE %I TO migrator, app", database)
            await conn.execute(GRANTS)
    finally:
        await conn.close()


asyncio.run(main())
```

- `ADMIN_DATABASE_URL` is the superuser of the container, or the owner role of a managed database. `GRANT migrator TO CURRENT_USER` is needed for the second case.
- `CREATE ROLE` and `ALTER ROLE` accept no parameters, so `format()` in the database does the quoting.
- If the database already has tables from another role, make `migrator` their owner and grant `app` its rights on them once by hand.

---

## Specification B: Node.js / Next.js Standalone Runner (`frontend/Dockerfile`)

```dockerfile
FROM node:26-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json .npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci

COPY . .
RUN mkdir -p public

ENV NEXT_PUBLIC_APP_NAME=Acme \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:26-alpine AS runner

RUN apk upgrade --no-cache && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME="0.0.0.0"

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --retries=3 --start-period=20s \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "server.js"]
```

- `.npmrc` blocks install scripts and very new releases (`frontend-engineering` skill).
- `NEXT_PUBLIC_*` values are compiled into browser code, so they are public. Write each one in the builder stage of the Dockerfile. Never write a secret there.
- The runner has no `npm`, because the server needs only the `node` binary.

---

## Specification D: Build Context Exclusions (`.dockerignore`)

Place this in every build context (`backend/`, `frontend/`, `nginx/`, `valkey/`):

```gitignore
.env*
.git
.venv
venv
node_modules
.next
__pycache__
*.pyc
.pytest_cache
docker-data
backup
*.pem
*.key
```

---

## Specification E: Patched Valkey (`valkey/`)

`valkey/Dockerfile`:

```dockerfile
FROM valkey/valkey:9.1-alpine

RUN apk upgrade --no-cache

COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/start-valkey.sh

HEALTHCHECK --interval=5s --timeout=3s --retries=3 --start-period=5s \
  CMD VALKEYCLI_AUTH="$REDIS_PASSWORD" valkey-cli ping | grep -q PONG

ENTRYPOINT ["tini", "--", "start-valkey.sh"]
```

The script gets the name `start-valkey.sh` in the image, because the official `docker-entrypoint.sh` is still needed.

`valkey/docker-entrypoint.sh`:

```bash
#!/bin/sh
set -eu

exec docker-entrypoint.sh valkey-server \
  --requirepass "${REDIS_PASSWORD:?}" \
  --appendonly yes \
  --maxmemory 256mb \
  --maxmemory-policy noeviction
```

- `--maxmemory` is at most half of the memory limit of the container, because Valkey copies memory while it rewrites its append-only file.
- `noeviction`: evicting keys would silently drop queued Celery tasks.
- The official entrypoint fixes the owner of `/data` and drops root.

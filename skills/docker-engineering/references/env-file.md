# Environment File Specification

## Specification F: Environment File (`.env`)

The one file with all variables of the programs. `.env.example` has the same variables, with `change-me` for every secret, and is the only one that is committed.

```bash
ENVIRONMENT=development
APP_NAME=acme
WEB_CONCURRENCY=2
ALLOWED_ORIGINS='["http://localhost:4310"]'
SEED_DATA=true

POSTGRES_PASSWORD=change-me
POSTGRES_DB=app_db
POSTGRES_INITDB_ARGS=-c shared_buffers=256MB -c effective_cache_size=768MB -c random_page_cost=1.1

MIGRATOR_DB_PASSWORD=change-me
APP_DB_PASSWORD=change-me
DATABASE_URL=postgresql+asyncpg://app:${APP_DB_PASSWORD}@acme-postgres:5432/${POSTGRES_DB}
MIGRATOR_DATABASE_URL=postgresql+asyncpg://migrator:${MIGRATOR_DB_PASSWORD}@acme-postgres:5432/${POSTGRES_DB}
ADMIN_DATABASE_URL=postgresql://postgres:${POSTGRES_PASSWORD}@acme-postgres:5432/${POSTGRES_DB}
DB_POOL_SIZE=5
DB_MAX_OVERFLOW=3

REDIS_PASSWORD=change-me
REDIS_URL=redis://:${REDIS_PASSWORD}@acme-redis:6379/0
CELERY_BROKER_URL=redis://:${REDIS_PASSWORD}@acme-redis:6379/1
CELERY_RESULT_BACKEND=redis://:${REDIS_PASSWORD}@acme-redis:6379/2

JWT_SECRET=change-me
JWT_ISSUER=acme
JWT_AUDIENCE=acme-api
ACCESS_TOKEN_TTL_SECONDS=900
REFRESH_TOKEN_TTL_DAYS=14

FIELD_ENCRYPTION_KEYS=change-me
WEBHOOK_SECRET=change-me
```

- Generate each secret: `openssl rand -hex 32`. `FIELD_ENCRYPTION_KEYS` is a Fernet key: `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`.
- A variable must come before the URL that uses it. Write a `$` inside a value in single quotes.
- The same file starts both stacks on one computer. A real server has its own `.env`: the same variables, new secrets, and these values:

  | Variable | On the server |
  | :--- | :--- |
  | `ENVIRONMENT` | `production` |
  | `ALLOWED_ORIGINS`, `JWT_ISSUER` | The real domain, with `https://` |
  | `WEB_CONCURRENCY` | `4` |
  | `SEED_DATA` | `false` |

- Compose stops with an error if `.env` is missing, but not if one variable is missing. The programs check that themselves (`Settings` in the `backend-engineering` skill, Standard 2, and `${NAME:?}` in scripts).
- For a new setting, change only `.env`, `.env.example`, and the code that reads it. The Compose files stay as they are.
- Programs that run without Docker read the same `.env`, with their own database URL (`references/existing-project.md`, step 3).

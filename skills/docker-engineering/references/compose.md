# Docker Compose Templates

## Canonical Docker Compose Templates

`acme` is a placeholder. Replace it with the project name everywhere: Compose files and scripts.

Project files:

```
<project>/
├── docker-compose.yml           # Services, networks, dependencies. Nothing else.
├── prod-docker-compose.yml
├── backup.sh
├── .env.example                 # Dummy values. Committed.
├── .env                         # Secrets only. Git-ignored.
├── docker-data/                 # All persistent data. Git-ignored.
│   ├── postgres/
│   └── redis/
├── backend/
│   ├── Dockerfile               # Targets: migrate, worker, beat, api
│   ├── docker-entrypoint.sh     # Roles, migrations, and seed data
│   └── db_roles.py              # Limited database roles
├── frontend/Dockerfile
├── nginx/
│   ├── Dockerfile
│   ├── nginx.conf
│   └── conf.d/app.conf
└── valkey/
    ├── Dockerfile
    └── docker-entrypoint.sh     # Server options
```

Create the shared network once per server, before the first start. The fixed subnet is used in `nginx.conf`:

```bash
docker network create --subnet 172.30.0.0/24 edge-net
```

---

## A. Local / Staging Specification (`docker-compose.yml`)

```yaml
name: acme

x-resource-profiles:
  low: &low
    deploy:
      resources:
        limits:
          cpus: '0.50'
          memory: 512M
          pids: 200
  mid: &mid
    deploy:
      resources:
        limits:
          cpus: '1.00'
          memory: 1024M
          pids: 300
  high: &high
    deploy:
      resources:
        limits:
          cpus: '2.00'
          memory: 2048M
          pids: 500

x-data-hardened: &data-hardened
  cap_drop:
    - ALL
  cap_add:
    - CHOWN
    - DAC_OVERRIDE
    - FOWNER
    - SETGID
    - SETUID
  security_opt:
    - no-new-privileges:true

x-hardened: &hardened
  init: true
  read_only: true
  tmpfs:
    - /tmp
  cap_drop:
    - ALL
  security_opt:
    - no-new-privileges:true

services:
  acme-postgres:
    <<:
      - *mid
      - *data-hardened
    image: postgres:18-alpine
    container_name: acme-postgres
    restart: always
    stop_grace_period: 1m
    shm_size: 256m
    env_file:
      - .env
    volumes:
      - ./docker-data/postgres:/var/lib/postgresql
    healthcheck:
      test:
        - CMD-SHELL
        - pg_isready -h 127.0.0.1 -U postgres
      interval: 5s
      timeout: 3s
      retries: 5
      start_period: 30s
    networks:
      - acme-app-net

  acme-redis:
    <<:
      - *low
      - *data-hardened
    build:
      context: ./valkey
      dockerfile: Dockerfile
    image: acme-redis
    container_name: acme-redis
    restart: always
    env_file:
      - .env
    volumes:
      - ./docker-data/redis:/data
    networks:
      - acme-app-net

  acme-migrate:
    <<:
      - *low
      - *hardened
    build:
      context: ./backend
      dockerfile: Dockerfile
      target: migrate
    image: acme-migrate
    container_name: acme-migrate
    restart: "no"
    env_file:
      - .env
    networks:
      - acme-app-net
    depends_on:
      acme-postgres:
        condition: service_healthy

  acme-api:
    <<:
      - *high
      - *hardened
    build:
      context: ./backend
      dockerfile: Dockerfile
      target: api
    image: acme-api
    container_name: acme-api
    restart: always
    stop_grace_period: 30s
    env_file:
      - .env
    networks:
      - acme-app-net
    depends_on:
      acme-migrate:
        condition: service_completed_successfully
      acme-postgres:
        condition: service_healthy
      acme-redis:
        condition: service_healthy

  acme-worker:
    <<:
      - *high
      - *hardened
    build:
      context: ./backend
      dockerfile: Dockerfile
      target: worker
    image: acme-worker
    container_name: acme-worker
    restart: always
    stop_grace_period: 2m
    env_file:
      - .env
    networks:
      - acme-app-net
    depends_on:
      acme-migrate:
        condition: service_completed_successfully
      acme-postgres:
        condition: service_healthy
      acme-redis:
        condition: service_healthy

  acme-beat:
    <<:
      - *low
      - *hardened
    build:
      context: ./backend
      dockerfile: Dockerfile
      target: beat
    image: acme-beat
    container_name: acme-beat
    restart: always
    env_file:
      - .env
    networks:
      - acme-app-net
    depends_on:
      acme-migrate:
        condition: service_completed_successfully
      acme-redis:
        condition: service_healthy
      acme-worker:
        condition: service_healthy

  acme-frontend:
    <<:
      - *mid
      - *hardened
    build:
      context: ./frontend
      dockerfile: Dockerfile
    image: acme-frontend
    container_name: acme-frontend
    restart: always
    tmpfs:
      - /tmp
      - /app/.next/cache:uid=1001,gid=1001
    networks:
      - acme-app-net
    depends_on:
      acme-api:
        condition: service_healthy

  acme-nginx:
    <<:
      - *mid
      - *hardened
    build:
      context: ./nginx
      dockerfile: Dockerfile
    image: acme-nginx
    container_name: acme-nginx
    restart: always
    ports:
      - "127.0.0.1:4310:80"
    tmpfs:
      - /tmp
      - /run:uid=101,gid=101
      - /var/cache/nginx:uid=101,gid=101
    networks:
      - acme-app-net
      - edge-net
    depends_on:
      acme-api:
        condition: service_healthy
      acme-frontend:
        condition: service_healthy

networks:
  acme-app-net:
    name: acme-app-net
    driver: bridge

  edge-net:
    name: edge-net
    external: true
```

- The variables of all services are in `.env` (Specification F).
- `data-hardened` has a few capabilities, because PostgreSQL and Valkey start as root, prepare their data folder, and then switch to their own user.
- `POSTGRES_INITDB_ARGS` tunes PostgreSQL: `shared_buffers` is 25% and `effective_cache_size` 75% of the memory limit. It works only when the data folder is empty. Later use `ALTER SYSTEM SET` and restart PostgreSQL.
- Database connections: `WEB_CONCURRENCY x (DB_POOL_SIZE + DB_MAX_OVERFLOW)` for the API, plus `4 x (DB_POOL_SIZE + DB_MAX_OVERFLOW)` for Celery tasks that use the database, must stay below the 80 connections of the `app` role. Production needs at most 64.
- The memory limits add up to 8.5 GB. Lower them on a smaller server.
- `shm_size`: the Docker default of 64 MB is too small for parallel queries.
- The PostgreSQL healthcheck uses `127.0.0.1`, because the temporary server of the first start answers only on the socket and must not count as ready.
- `acme-beat` must have exactly one instance.

---

## B. Production Server Specification (`prod-docker-compose.yml`)

```yaml
name: acme-prod

x-resource-profiles:
  low: &low
    deploy:
      resources:
        limits:
          cpus: '0.50'
          memory: 512M
          pids: 200
  mid: &mid
    deploy:
      resources:
        limits:
          cpus: '1.00'
          memory: 1024M
          pids: 300
  high: &high
    deploy:
      resources:
        limits:
          cpus: '2.00'
          memory: 2048M
          pids: 500

x-data-hardened: &data-hardened
  cap_drop:
    - ALL
  cap_add:
    - CHOWN
    - DAC_OVERRIDE
    - FOWNER
    - SETGID
    - SETUID
  security_opt:
    - no-new-privileges:true

x-hardened: &hardened
  init: true
  read_only: true
  tmpfs:
    - /tmp
  cap_drop:
    - ALL
  security_opt:
    - no-new-privileges:true

x-prod-logging: &prod-logging
  logging:
    driver: json-file
    options:
      max-size: 20m
      max-file: "5"

services:
  acme-postgres:
    <<:
      - *mid
      - *data-hardened
      - *prod-logging
    image: postgres:18-alpine
    container_name: acme-postgres-prod
    restart: always
    stop_grace_period: 1m
    shm_size: 256m
    env_file:
      - .env
    volumes:
      - ./docker-data/postgres-prod:/var/lib/postgresql
    healthcheck:
      test:
        - CMD-SHELL
        - pg_isready -h 127.0.0.1 -U postgres
      interval: 5s
      timeout: 3s
      retries: 5
      start_period: 30s
    networks:
      - acme-app-net-prod

  acme-redis:
    <<:
      - *low
      - *data-hardened
      - *prod-logging
    build:
      context: ./valkey
      dockerfile: Dockerfile
    image: acme-redis-prod:9.1
    container_name: acme-redis-prod
    restart: always
    env_file:
      - .env
    volumes:
      - ./docker-data/redis-prod:/data
    networks:
      - acme-app-net-prod

  acme-migrate:
    <<:
      - *low
      - *hardened
      - *prod-logging
    build:
      context: ./backend
      dockerfile: Dockerfile
      target: migrate
    image: acme-migrate-prod:1.0.0
    container_name: acme-migrate-prod
    restart: "no"
    env_file:
      - .env
    networks:
      - acme-app-net-prod
    depends_on:
      acme-postgres:
        condition: service_healthy

  acme-api:
    <<:
      - *high
      - *hardened
      - *prod-logging
    build:
      context: ./backend
      dockerfile: Dockerfile
      target: api
    image: acme-api-prod:1.0.0
    container_name: acme-api-prod
    restart: always
    stop_grace_period: 30s
    env_file:
      - .env
    networks:
      - acme-app-net-prod
    depends_on:
      acme-migrate:
        condition: service_completed_successfully
      acme-postgres:
        condition: service_healthy
      acme-redis:
        condition: service_healthy

  acme-worker:
    <<:
      - *high
      - *hardened
      - *prod-logging
    build:
      context: ./backend
      dockerfile: Dockerfile
      target: worker
    image: acme-worker-prod:1.0.0
    container_name: acme-worker-prod
    restart: always
    stop_grace_period: 2m
    env_file:
      - .env
    networks:
      - acme-app-net-prod
    depends_on:
      acme-migrate:
        condition: service_completed_successfully
      acme-postgres:
        condition: service_healthy
      acme-redis:
        condition: service_healthy

  acme-beat:
    <<:
      - *low
      - *hardened
      - *prod-logging
    build:
      context: ./backend
      dockerfile: Dockerfile
      target: beat
    image: acme-beat-prod:1.0.0
    container_name: acme-beat-prod
    restart: always
    env_file:
      - .env
    networks:
      - acme-app-net-prod
    depends_on:
      acme-migrate:
        condition: service_completed_successfully
      acme-redis:
        condition: service_healthy
      acme-worker:
        condition: service_healthy

  acme-frontend:
    <<:
      - *mid
      - *hardened
      - *prod-logging
    build:
      context: ./frontend
      dockerfile: Dockerfile
    image: acme-frontend-prod:1.0.0
    container_name: acme-frontend-prod
    restart: always
    tmpfs:
      - /tmp
      - /app/.next/cache:uid=1001,gid=1001
    networks:
      - acme-app-net-prod
    depends_on:
      acme-api:
        condition: service_healthy

  acme-nginx-prod:
    <<:
      - *mid
      - *hardened
      - *prod-logging
    build:
      context: ./nginx
      dockerfile: Dockerfile
    image: acme-nginx-prod:1.0.0
    container_name: acme-nginx-prod
    restart: always
    expose:
      - "80"
    tmpfs:
      - /tmp
      - /run:uid=101,gid=101
      - /var/cache/nginx:uid=101,gid=101
    networks:
      - acme-app-net-prod
      - edge-net
    depends_on:
      acme-api:
        condition: service_healthy
      acme-frontend:
        condition: service_healthy

networks:
  acme-app-net-prod:
    name: acme-app-net-prod
    driver: bridge

  edge-net:
    name: edge-net
    external: true
```

- PostgreSQL and Valkey do not have the release number, so a release does not restart them. A changed `.env` does restart them, because they read it too.
- Service names have no `-prod`, except Nginx (Standard 9). Commands use the service name: `docker compose -f prod-docker-compose.yml logs acme-api`. Only `docker exec` and `backup.sh` use the container name `acme-postgres-prod`.

**Remote database** (Neon, RDS, own server):

1. Delete the `acme-postgres` service and every `depends_on` entry for it, in the Compose file that uses the remote database.
2. Change these values in the `.env` of that machine, with certificate verification:
   ```bash
   POSTGRES_PASSWORD=<password of the owner role>
   DATABASE_URL=postgresql+asyncpg://app:${APP_DB_PASSWORD}@ep-example-123456.ap-southeast-1.aws.neon.tech:5432/app_db?ssl=verify-full
   MIGRATOR_DATABASE_URL=postgresql+asyncpg://migrator:${MIGRATOR_DB_PASSWORD}@ep-example-123456.ap-southeast-1.aws.neon.tech:5432/app_db?ssl=verify-full
   ADMIN_DATABASE_URL=postgresql://neondb_owner:${POSTGRES_PASSWORD}@ep-example-123456.ap-southeast-1.aws.neon.tech:5432/app_db?sslmode=verify-full
   ```
3. Add `PGSSLROOTCERT=/etc/ssl/cert.pem` to `.env`. This is the list of public certificate authorities in the Alpine images. For a provider with its own CA, copy that certificate into the backend image and set its path.

- `ssl` is the parameter of SQLAlchemy with `asyncpg`, and `sslmode` the one of `ADMIN_DATABASE_URL`. Never use `require`: it encrypts, but does not check the certificate.
- Neon: use the direct host name, not the one with `-pooler`. Migrations, `pg_dump`, and the `statement_timeout` setting of the engine need a direct connection.
- Choose a database region close to the server.

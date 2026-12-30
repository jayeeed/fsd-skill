---
name: docker-engineering
description: "Use when writing or reviewing Dockerfiles, Docker Compose files, Nginx reverse proxy configuration, container hardening, healthchecks, secrets handling, production releases, or PostgreSQL backups."
---

# Production Docker & Containerization Skill Guide

> **Role & Purpose**: This document is the authoritative standard, operational playbook, and design manual for AI agents and DevOps engineers managing containerization, multi-stage Docker builds, Docker Compose orchestration, and service lifecycles across production web applications. Any Dockerfile changes, Compose configurations, resource limit adjustments, or new container additions in any project must strictly conform to the conventions documented here.

**Reference files** (read the matching one before you write that kind of code):

| File | Read it when |
| :--- | :--- |
| `references/ci-cd.md` | Setting up a build pipeline, image signing, SBOMs, or vulnerability scans |
| `references/host-hardening.md` | Preparing a production server, or blocking outbound access from containers |

### Version Policy: Long-Term Support & No Known CVEs

Use the newest release line that has long-term support, at its newest patch version, with no known CVE. Do not use a line only because it is the latest.

| Image | Use | Supported until | Not used, and why |
| :--- | :--- | :--- | :--- |
| Python | `python:3.14-alpine` | October 2030 | `slim` (Debian) contains HIGH CVEs that have no fix. 3.15 is too new. |
| Node.js | `node:26-alpine` | April 2029 (LTS) | 24 is the older LTS line. Odd-numbered versions never become LTS. |
| PostgreSQL | `postgres:18-alpine` | November 2030 | 19 has no patch release yet. |
| Valkey | `valkey/valkey:9.1-alpine` | May 2031 | 9.2 is too new. If Redis itself is required, use `redis:8.2-alpine` (until September 2030). |
| Nginx | `nginx:1.30-alpine` | Stable branch, until 1.32 | 1.31 is the mainline branch, which gets new features. |

- **Official images still ship known CVEs** between their rebuilds. Every image in this guide except PostgreSQL therefore has a small Dockerfile that upgrades the OS packages and removes unused tools. On 2026-12-30 these patched images had **0** known CVEs in Trivy.
- **PostgreSQL uses the official image directly**, so the project needs no `postgres/` folder. On 2026-12-30 Trivy reported 79 known CVEs in `postgres:18-alpine`: 66 in `gosu`, a small program that runs only at container start, and 13 in OS packages. Keep the database unreachable from outside, and pull the newest image often.
- Before you change a version: check the support dates on `https://endoflife.date/<product>`, scan the image with Trivy, and check NVD for the application itself. If a version is affected, use the nearest fixed patch in the same line. If there is none, use the neighboring supported line.
- New CVEs appear daily. Rebuild with `docker compose build --pull --no-cache` and `docker compose pull <project>-postgres` at least weekly, and scan running images every night.
- **Alpine uses musl instead of glibc.** If a Python package has no musl wheel and does not compile (common for machine learning libraries), use `python:3.14-slim` for that service only and review its unfixed CVEs.

---

## 0. Applying This Guide to an Existing Project

Changing the Compose files is only half of the work. The task is finished when the old layout is gone, and `check` below prints nothing.

1. **Find every env file**, also in subfolders: `.env.local`, `.env.prod`, `.env.production`, `backend/.env`, and so on. Read the variable names. Never print the values.
2. **Give each variable one place**:

   | Variable | New place |
   | :--- | :--- |
   | Read by a program in a container, secret or not | `.env`. Delete the `environment:` block that listed it. |
   | Host name for Nginx (`API_HOST`, `WEB_HOST`) | Removed. The service name is written in `nginx/conf.d/app.conf` (Specification C). |
   | Database URL that is different for `migrate` | `.env` with its own name (`MIGRATOR_DATABASE_URL`). The entrypoint script of `migrate` selects it (Specification A). |
   | Describes the container: image, tag, port, limit | Written directly in both Compose files |
   | Value already written in a Compose file, a Dockerfile, or a script (`PORT`, `POSTGRES_USER=postgres`) | Removed from `.env` and `.env.example` |
   | Used by nothing | Removed |

   **Then add what is missing.** Collect every variable that a Compose file, an entrypoint script, a URL in `.env`, or the application code reads. Each one that is not in `.env` is added to `.env` and `.env.example`:

   | Missing variable | Value in `.env` |
   | :--- | :--- |
   | The old Compose file has a value or a default (`${NAME:-value}`) | That value |
   | Password or key that the project makes itself | `openssl rand -hex 32`. If the database already has data, find the password it was created with instead. |
   | Key from another company (Gemini, Stripe) | `change-me`. Tell the user the name of the variable. |

   Do this before you delete an `environment:` block, or its values are lost. Set by the platform and never added: `NODE_ENV`, `CI`, `VERCEL`, `HOSTNAME`.

   If a secret is already in `.env`, keep that value. The database was created with it, so a new value would lock the application out. Host names in the URLs are the service names, which are the same in both Compose files (Standard 9).
3. **Let programs without Docker read the same `.env`** (`npm run dev`, scripts). Change every reference to an old file in `package.json`, scripts, code, and the README: `--env-file=.env.local` becomes `--env-file=.env`. A program in a subfolder uses `../.env`.

   Such a program cannot reach `acme-postgres`, so its database URL is different. Give it a second variable, and never let it take the name that the containers use: `DB_URL` with an outside address would connect the containers to that database. In `package.json`:
   ```json
   "dev": "DB_URL=$(grep '^DEV_DB_URL=' .env | cut -d= -f2-) next dev"
   ```
   Do the same for every script that uses the database. Before you change `DB_URL` to the container address, copy its old value to `DEV_DB_URL`.
4. **Move the old env files out of the project**, in the same task. Do not leave them for the user, and do not ask first: nothing is deleted, so nothing can be lost.
   ```bash
   mkdir -p ~/.env-backup/acme && chmod 700 ~/.env-backup ~/.env-backup/acme
   mv -n .env.local .env.prod ~/.env-backup/acme/
   chmod 600 ~/.env-backup/acme/.env* .env
   ```
   Tell the user where the files are, and that they can delete them once everything works.
5. **Run the check** in the project folder. Fix whatever it prints:
   ```bash
   check() {
     find . \( -name node_modules -o -name .git -o -name .next -o -name .venv -o -name docker-data \) -prune -o \
       -type f -name '.env*' ! -path ./.env ! -path ./.env.example -print | sed 's/^/extra env file: /'
     git grep -nE '\.env\.(local|prod|production|dev|development|staging)' | sed 's/^/old reference: /'
     diff <(grep -oE '^[A-Z0-9_]+' .env | sort) <(grep -oE '^[A-Z0-9_]+' .env.example | sort) | grep '^[<>]' | sed 's/^/only in one env file: /'
     grep -nE '^ +environment:|\$\{|--env-file' docker-compose.yml prod-docker-compose.yml | sed 's/^/not allowed in Compose: /'
     awk 'empty && /^    /{print "empty line inside a service: " FILENAME ":" FNR-1} {empty=/^$/}' docker-compose.yml prod-docker-compose.yml
     while IFS='=' read -r name value; do
       case "$value" in ???*) ;; *) continue ;; esac
       case "$value" in true|false|/*) continue ;; esac
       find . \( -name node_modules -o -name .git -o -name .next -o -name .venv -o -name docker-data \) -prune -o \
         -type f \( -name '*compose.yml' -o -name Dockerfile -o -name '*.sh' \) -exec awk -v n="$name" -v v="$value" \
         '!/name:|image:/ {for (i = 1; i <= NF; i++) if ($i == v) {print "already written in " FILENAME ":" FNR ", remove from one place: " n; next}}' {} +
     done < .env
     { grep -ohE '\$\{[A-Z0-9_]+' docker-compose.yml prod-docker-compose.yml .env; find . -name node_modules -prune -o -name docker-entrypoint.sh -exec grep -ohE '\$\{[A-Z0-9_]+' {} +; } |
       tr -d '${' | sort -u | while read -r name; do grep -q "^$name=" .env || echo "missing in .env: $name"; done
     grep -oE '@[a-z0-9-]+-prod:' .env | sed 's/^/host name must not end with -prod: /'
   }
   check
   ```
6. **The server is converted separately**, with its own values. Its `.env` comes from the env file that the running stack uses there, never from the developer's machine. Give the user these commands, and include the renaming of the data folders if they do not have the `-prod` names yet (Standard 7). If a Compose file changes service names, the running stack must be stopped with the old file first: `docker compose -f prod-docker-compose.yml down`, then `git pull`.

---

## 1. System Architecture & Container Topology

Modern containerized web applications are architected as **isolated multi-service clusters** communicating over private software-defined bridge networks with centralized ingress, health-monitored dependencies, and strict resource isolation.

### Standard Multi-Service Container Topology

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                             Public Internet / Edge                          │
│                      (Cloudflare Tunnel / DNS / Public IP)                  │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │ HTTPS / WebSockets
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ Ingress Reverse Proxy & Load Balancer (Nginx / Envoy / Traefik)             │
│ - SSL/TLS Termination & Cloudflare Real-IP extraction                       │
│ - Rate limiting, connection limits, and unbuffered streaming bypass         │
└──────┬──────────────────────┬───────────────────────────────┬───────────────┘
       │ /api/                │ /                             │ /monitoring/
       ▼                      ▼                               ▼
┌──────────────┐       ┌──────────────┐                ┌──────────────┐
│Backend API   │       │Frontend App  │                │Metrics / Dash│
│(FastAPI/Node)│       │(Next.js/SPA) │                │(Grafana/Prom)│
└──────┬───────┘       └──────────────┘                └──────────────┘
       │
 ┌─────┴───────────────┬──────────────────────────────┐
 ▼                     ▼                              ▼
┌──────────────┐ ┌──────────────┐              ┌──────────────┐
│Relational DB │ │Cache & Broker│              │Async Worker  │
│(PostgreSQL)  │ │   (Valkey)   │              │   (Celery)   │
└──────────────┘ └──────────────┘              └──────────────┘
```

---

## 2. The 11 Invariable Docker Engineering Standards

Every container configuration and Compose file must strictly comply with these eleven standards:

### Standard 1: Zero Public Host Port Exposure & Zero Embedded Credentials
- **Never expose raw internal database (`5432`), cache (`6379`), or application ports to `0.0.0.0` on the public host.**
- Services communicate strictly over internal Docker bridge networks using container service names as hostnames (`acme-postgres:5432`, `acme-redis:6379`, `acme-api:8000`).
- Public inbound traffic is routed exclusively through an edge reverse proxy (Nginx, Traefik) or a Zero-Trust Tunnel (Cloudflare Tunnel).
- Administrative database access (DBeaver, TablePlus, psql) must connect via secure SSH tunneling, internal VPN, or Zero-Trust TCP listeners.
- **All variables of the programs are in `.env`, and Compose only names the file.** Each service that needs variables has exactly this, and nothing more:

  ```yaml
      env_file:
        - .env
  ```

  Never write `environment:` in a Compose file, and never list variable names or values there. It makes the file long and hard to read.

  | In `.env` | Written directly in Compose |
  | :--- | :--- |
  | Everything a program reads: passwords, keys, URLs, user and database names, model names, domains, pool sizes, token lifetimes | Everything that describes the container: image name and tag, ports, CPU and memory limits, volumes, networks, dependencies |

- **Every value has one place.** A value that is written in a Compose file, a Dockerfile, or a script is not in `.env`, and the other way round. Examples:
  - The API port is in the Dockerfile, so there is no `PORT` in `.env`.
  - The administrator `postgres` is the default of the image, so there is no `POSTGRES_USER`. Only a database that was created with another name keeps it.
  - The database name is in `.env`, because PostgreSQL must read it. The healthcheck does not name it, and `backup.sh` takes it from the container.
- **Every variable that something reads exists in `.env`.** If one is missing, add it to `.env` and `.env.example` (section 0, step 2).
- Compose files contain no `${...}`. In `.env`, a URL uses the password variable, so each password is written only once: `redis://:${REDIS_PASSWORD}@acme-redis:6379/0`.
- **Never copy `.env` into an image.** Anyone who can pull the image can read every secret from its layers, even if a later layer deletes the file. Compose passes the secrets at runtime. Build-time secrets use `RUN --mount=type=secret`. Public build values use `ARG`.
- **One env file: `.env`.** The same file works for `docker-compose.yml` and `prod-docker-compose.yml`, because the service names are the same in both (Standard 9). Never create `.env.local`, `.env.prod`, or a file per service (Specification F). If the project already has such files, merge them and move them out of the project (section 0).
- **A service that reads no variables gets no `env_file`.** Nginx and a frontend without server-side secrets do not have it. Every container with `env_file` can read all of `.env`, also the administrator password of the database. The owner of these projects chose this for readability. So treat a takeover of any such container as a takeover of all secrets, and rotate all of them.
- Protect `.env`: git-ignored, `chmod 600`, never sent by chat or email. Commit only `.env.example` with dummy values. The server has its own `.env` with the same variables and **its own secrets**.
- **Only Nginx has a port entry in Compose**, and it differs per environment:

  | File | Nginx entry | Result |
  | :--- | :--- | :--- |
  | `docker-compose.yml` | `ports:` with `"127.0.0.1:4310:80"` | Opens at `http://localhost:4310` on the developer machine |
  | `prod-docker-compose.yml` | `expose:` with `"80"` | No port on the server. The Cloudflare Tunnel reaches Nginx through `edge-net`. |

- **Never write `ports:` in the production file**, not even `"80"` alone: that publishes a random port on all interfaces. Docker-published ports also bypass host firewalls such as `ufw`.
- **Three database roles**: `postgres` (superuser, for administration only), `migrator` (owns the tables), and `app` (reads and writes rows only). The API and worker use `app`, so an SQL injection cannot drop tables, read server files, or run programs. `backend/db_roles.py` (Specification A) creates them before each migration.
- The database can be a container of the project or a remote service. For a remote one, follow section 4B. A remote database always needs TLS with certificate verification (`verify-full`).
- **Two networks per project**:

  | Network | Type | Members | Purpose |
  | :--- | :--- | :--- | :--- |
  | `<project>-app-net` | bridge, created by Compose | All containers of the project | Internal traffic |
  | `edge-net` | external, created once per server | Nginx, the Cloudflare Tunnel, and the Nginx of other projects | Traffic into the project and between projects |

- **Only Nginx joins `edge-net`.** Everything from outside passes its rate limits and routing. Never connect the API, the database, or Valkey to it. Other projects call `http://<project>-nginx` (production: `http://<project>-nginx-prod`), and the API still checks their credentials. For calls in the other direction, add a `location` in this project's Nginx that forwards to the other project's Nginx.
- All containers of the project can reach the database port, so strong passwords and the three database roles are the protection. Generate each password with `openssl rand -hex 32`.

### Standard 2: Declarative Resource Allocation Profiles (`x-resource-profiles`)
- To prevent noisy-neighbor starvation, memory leaks, and Out-Of-Memory (OOM) kernel panics, every service must inherit resource boundaries using YAML anchors with clean multiline block limits:
  ```yaml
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
  ```
- Every service in Compose must explicitly include `*low`, `*mid`, or `*high` in its merge key, written as a list (Standard 11).
- The sum of memory limits must fit the host with room for the operating system.

### Standard 3: Multi-Stage Builds & Non-Root Least Privilege
- Application containers must use multi-stage builds (`AS builder` and `AS runner`) to separate compilation dependencies from minimal production runtimes.
- Applications (especially web and Node.js frontends) must execute under an **unprivileged system user** (e.g. `USER nextjs`, `uid 1001:gid 1001`), never as `root`:
  ```dockerfile
  RUN addgroup --system --gid 1001 appgroup && \
      adduser --system --uid 1001 appuser
  USER appuser
  ```
- This applies to **every** application image, including the Python API and worker.
- Harden application containers at runtime: `read_only: true` with `tmpfs` for scratch paths, `cap_drop: ALL`, `no-new-privileges`, and `init: true`.
- Never mount `/var/run/docker.sock` or use `privileged: true`. Either one gives the container root on the host.
- Every build context has a `.dockerignore` (Specification D).
- Build-time dependencies (compilers, npm build caches, intermediate files) must be excluded from the final production image.

### Standard 4: Strict Healthchecks & `condition: service_healthy` Dependency Chaining
- Every service must have a verifiable `HEALTHCHECK` **in its Dockerfile** with an interval, timeout, retries, and start period. Compose uses it automatically. PostgreSQL has no Dockerfile, so its healthcheck is in Compose. One-off jobs and `beat` have none.
- Dependent services must declare `condition: service_healthy` (never just `condition: service_started`), or `condition: service_completed_successfully` for one-off jobs such as migrations, guaranteeing that upstream services are fully ready before downstream processes initialize:
  ```yaml
  depends_on:
    acme-migrate:
      condition: service_completed_successfully
    acme-redis:
      condition: service_healthy
  ```
- Dependencies follow what each service really needs:

  | Service | Waits for | Reason |
  | :--- | :--- | :--- |
  | postgres, redis | nothing | They are the base |
  | migrate | postgres healthy (if it is a container) | Needs a working database |
  | api, worker | migrate finished, postgres and redis healthy | Need the current tables and the queue |
  | beat | migrate finished, redis and worker healthy | Someone must process the jobs it creates |
  | frontend | api healthy | Pages are useless without the API |
  | nginx | api and frontend healthy | Must not send traffic to services that are not ready |

- Compose does not restart a container for being `unhealthy`. It only restarts one that exits. Alert on unhealthy status.
- Standard healthcheck commands:
  - **HTTP APIs**: `python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/ready', timeout=3)"` (no `curl` needed in the image)
  - **Web Frontends**: `wget -qO- http://127.0.0.1:3000/health || exit 1`
  - **PostgreSQL**: `pg_isready -h 127.0.0.1 -U postgres`
  - **Valkey**: `VALKEYCLI_AUTH="$REDIS_PASSWORD" valkey-cli ping | grep -q PONG` (`valkey-cli ping` alone exits `0` even on an authentication error)
  - **Celery Workers**: `celery -A app.services.tasks.celery_app inspect ping -d celery@$HOSTNAME || exit 1`

### Standard 5: Docker Build Additional Contexts (`additional_contexts`)
- Avoid duplicating configuration files or monorepo packages. Use Docker Compose `additional_contexts` to map shared, **non-secret** assets into service builds:
  ```yaml
  build:
    context: ./backend
    dockerfile: Dockerfile
    additional_contexts:
      shared_sdk: ./packages/sdk
  ```
- In Dockerfile:
  ```dockerfile
  COPY --from=shared_sdk . /tmp/sdk
  RUN pip install --no-cache-dir /tmp/sdk
  ```
- Do this in the builder stage, so the source does not reach the final image.
- Never map the repository root as a context. It contains `.env` files and `./docker-data`.

### Standard 6: Cross-Architecture & Hardware Capability Safety
- Ensure images run consistently across x86_64 cloud environments and ARM64 / Apple Silicon developer machines (`aarch64`).
- When running native libraries on ARM64 Linux containers, guard against unsupported CPU instruction sets (e.g. SME/SVE illegal instruction crashes) using compilation flags or runtime interposition wrappers.

### Standard 7: All Data in `./docker-data/` & Portable Backups
- All persistent state (databases, caches, file uploads, metrics) lives in `./docker-data/` inside the project folder, mounted as a bind mount. Do not use named volumes, because they hide the data inside Docker:
  - `./docker-data/postgres` &rarr; `/var/lib/postgresql` (PostgreSQL 18+ images; version 17 and older used `/var/lib/postgresql/data`)
  - `./docker-data/redis` &rarr; `/data`
  - Production uses `./docker-data/postgres-prod` and `./docker-data/redis-prod`. Two PostgreSQL containers on the same folder destroy the database.
- **Move to another server** by copying the folder. Stop the stack first, because a copy of a running database is corrupt:
  ```bash
  docker compose down
  sudo tar --numeric-owner -czpf docker-data.tar.gz docker-data
  # On the new server, inside the project folder (create edge-net first, see section 4):
  sudo tar --numeric-owner -xzpf docker-data.tar.gz
  docker compose up -d --build
  ```
  - `sudo` and `--numeric-owner` keep the file owners. Without them PostgreSQL refuses to start.
  - The new server needs the same PostgreSQL major version and the same CPU type (`amd64` or `arm64`). If either differs, use a dump (`backup.sh`).
  - Copy `.env` separately over a secure channel. The archive contains all user data, so encrypt it and delete it after the move.
- For regular backups while the stack is running, use `backup.sh` (section 5), never a copy of the folder.
- **Never change the PostgreSQL major version by editing only the image tag.** The new version cannot read the old files. Create a dump with the old version, start the new version with an empty data folder, restore, check, and only then remove the old folder.
- `./docker-data/`, `./backup/`, and `.env*` must be listed in `.gitignore`, followed by `!.env.example`.
- Copy your own configuration files (such as Nginx) into the image in the Dockerfile. A rollback to an earlier tag then also restores its configuration. If a third-party image needs a mounted file, mount it read-only (`:ro`).

### Standard 8: The Non-TTY Pipeline Invariant (`-i` / `-T`)
- **Never allocate a pseudo-TTY (`-t` or `-it`) when running automated scripts, CI commands, or database dump pipes.**
- A pseudo-TTY translates newline characters (`\n` &rarr; `\r\n`), corrupting binary database dumps, SQL syntax, and multi-line script outputs:
  ```bash
  # ❌ FORBIDDEN: Allocates TTY and corrupts binary stream / newlines
  docker exec -t acme-postgres pg_dump -U postgres app_db > backup.sql

  # ✅ CORRECT: Pure standard input stream without TTY translation
  docker exec -i acme-postgres pg_dump -U postgres app_db > backup.sql

  # ✅ CORRECT: Non-interactive CI / Makefile test command
  docker compose exec -T acme-api pytest -v
  ```

### Standard 9: Dual Compose Architecture & Production Namespacing (`prod-docker-compose.yml`)
- Production applications maintain two coordinated Compose definitions:
  1. `docker-compose.yml`: For local development and staging, mapping a non-conflicting host port to Nginx (e.g. `4310`).
  2. `prod-docker-compose.yml`: For production server deployments, publishing no host port (Nginx only has `expose:`, see Standard 1), enabling container log limits, and namespacing all components.
- **Service names always start with the project name**: `<project>-<service>` (e.g. `acme-postgres`, `acme-api`). Built images and the project's own network use the same prefix. Only the shared `edge-net` has no prefix. Without it, two projects on one host share networks and container names.
- **Production Namespacing Discipline**:
  - Every container, network, and built image ends with `-prod`: `container_name: acme-api-prod`, `acme-app-net-prod`.
  - **The service names are the same in both files** (`acme-postgres`, `acme-api`). Containers find each other by service name, so one `.env` and one Nginx configuration work for both. The two stacks have separate networks and do not see each other.
  - Only exception: the Nginx service is `acme-nginx-prod` in production, because it is also on the shared `edge-net`, where the name must be unique.
- **No network aliases**: Never write `aliases:`. Docker already resolves every service name.
- **Plain networks**: The project network has only `name` and `driver: bridge`. Do not add `ipam` or `subnet`. Docker selects a free range.
- **Production Log Rotation**:
  - Every production container uses the `*prod-logging` block (`json-file`, 5 files of 20 MB), so log files cannot fill the host disk.

### Standard 10: Production Releases, TLS & Supply Chain
- **TLS**: Production traffic is always HTTPS. Cloudflare terminates it, and the tunnel reaches Nginx on port `80` through `edge-net` (section 4C). The server itself has no open web port. Never publish plain HTTP to the internet, because it exposes bearer tokens.
- **Immutable image tags**: The tag is written directly in `prod-docker-compose.yml` (`acme-api-prod:1.0.0`), never as a variable. All images of the project have the same number. Raise it and commit the file for every release: a build with an old number overwrites the image that a rollback needs. Rollback means going back to the previous version of the file. Write third-party images with their version only (`postgres:18-alpine`), without a digest, and pull them again for every release.
- **Supported base images**: Follow the Version Policy at the top of this guide.
- **CI gate**: Fail the build on any fixable CVE (`trivy image --ignore-unfixed --exit-code 1 <image>`), and review CVEs without a fix weekly. Scan the repository for committed secrets. Sign images and attach an SBOM (`references/ci-cd.md`).
- **Two architectures**: Build with `docker buildx build --platform linux/amd64,linux/arm64`.
- **Migrations** run in the one-off `migrate` service before the API starts, never in the API start command.
- **Graceful shutdown**: Set `stop_grace_period` longer than the longest normal request or task.
- **Single-host limit**: Fixed `container_name` values prevent `--scale`, and recreating a container causes a short outage. For zero-downtime deployments use an orchestrator or a blue/green setup.

### Standard 11: Clean Compose Files
- A Compose file describes only services, networks, storage, limits, and dependencies. **Never write `command:`, `entrypoint:`, or `healthcheck:` in it.** Put them here:

  | What | Where |
  | :--- | :--- |
  | A start command that fits in one instruction | `CMD` in the Dockerfile |
  | Several steps, variables, conditions, migrations, or seed data | `docker-entrypoint.sh`, copied and set as `ENTRYPOINT` in the Dockerfile |
  | A health probe | `HEALTHCHECK` in the Dockerfile. Only exception: PostgreSQL, which has no Dockerfile |
  | Several services from one code base (api, worker, beat, migrate) | One Dockerfile with one target per service, selected with `build.target` |

- An entrypoint script starts with `set -eu` and ends with `exec`, so the application receives stop signals. A one-off job does not need `exec`.
- **Block style only**: write lists with hyphens and maps on separate lines. Do not use `[a, b]` or `{ a: b }`. This includes merge keys:
  ```yaml
  acme-api:
    <<:
      - *high
      - *hardened
    depends_on:
      acme-postgres:
        condition: service_healthy
  ```
- **No comments in Docker files**: Compose files, Dockerfiles, `.dockerignore`, Nginx configuration, entrypoint scripts, and env files contain no comments, section headers, or divider lines. Use clear names instead. The explanations are in this guide: do not copy them into the files. Only lines that a tool reads stay: `#!`, `# syntax=`, `# shellcheck`, and the version after a pinned action SHA.
- **Spacing**: exactly one empty line between top-level blocks, between two services, and between the two networks. **No empty line inside a service**, and none inside an `x-` block. The templates in section 4 show it. In `.env`, one empty line between groups.
- `CMD` and `ENTRYPOINT` in a Dockerfile are different: there the JSON form `["program", "argument"]` is required, because the shell form does not pass on stop signals.

---

## 3. Canonical Dockerfile Specifications

### Specification A: Python Asynchronous Web Service (`backend/Dockerfile`)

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

### Specification B: Node.js / Next.js Standalone Runner (`frontend/Dockerfile`)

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

### Specification C: Hardened Nginx Ingress Reverse Proxy (`nginx/Dockerfile`)

```dockerfile
FROM nginx:1.30-alpine

RUN apk upgrade --no-cache && rm -rf /etc/nginx/conf.d/*

COPY nginx.conf /etc/nginx/nginx.conf
COPY conf.d/ /etc/nginx/conf.d/

USER nginx

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=3s --retries=3 --start-period=5s \
  CMD wget -qO- http://127.0.0.1/health || exit 1

CMD ["nginx", "-g", "daemon off;"]
```

- The service names are written directly in the configuration, because they are the same in both Compose files. Nginx needs no variables.
- Docker (20.10+) lets an unprivileged user listen on port 80 inside a container.

`nginx/nginx.conf`:

```nginx
worker_processes 2;
worker_rlimit_nofile 8192;
pid /run/nginx.pid;
error_log /dev/stderr warn;

events {
    worker_connections 4096;
}

http {
    include /etc/nginx/mime.types;
    default_type application/octet-stream;

    server_tokens off;
    sendfile on;
    keepalive_timeout 65s;
    client_max_body_size 10m;
    client_body_timeout 15s;
    client_header_timeout 15s;
    proxy_max_temp_file_size 0;

    gzip on;
    gzip_proxied any;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types application/json;

    log_format main '$remote_addr [$time_iso8601] "$request_method $uri" $status '
                    '$body_bytes_sent ${request_time}s id=$request_id';
    access_log /dev/stdout main;

    set_real_ip_from 172.30.0.0/24;
    real_ip_header CF-Connecting-IP;

    limit_req_zone $binary_remote_addr zone=api_limit:10m rate=20r/s;
    limit_req_zone $binary_remote_addr zone=auth_limit:10m rate=30r/m;
    limit_conn_zone $binary_remote_addr zone=conn_limit:10m;
    limit_req_status 429;
    limit_conn_status 429;

    map $http_upgrade $upgrade_header {
        default      '';
        ~*^websocket$ websocket;
    }
    map $http_upgrade $connection_upgrade {
        default      '';
        ~*^websocket$ upgrade;
    }
    map $http_x_forwarded_proto $forwarded_proto {
        default $scheme;
        https   https;
    }

    include /etc/nginx/conf.d/*.conf;
}
```

- `worker_processes` is a fixed number, because `auto` counts the CPU cores of the host and ignores the CPU limit of the container.
- `proxy_max_temp_file_size 0`: large responses are not written to the cache folder, which is in memory here and counts toward the memory limit.
- `gzip` compresses JSON. Next.js compresses its own pages. It is off for `/api/v1/auth/`, because compressing secrets can leak them (BREACH).
- The log uses `$uri` instead of `$request`, because query strings can contain tokens.
- `set_real_ip_from` is the subnet of `edge-net`, where the Cloudflare Tunnel connects. Without it all visitors share one IP and one rate limit. Never use a wider range: clients could forge their IP.
- The `$http_upgrade` maps forward only WebSocket upgrades. Forwarding any value allows h2c request smuggling.
- `$forwarded_proto` keeps `https` when TLS was terminated in front of Nginx.

`nginx/conf.d/app.conf`:

```nginx
server {
    listen 80 default_server;
    server_name _;

    resolver 127.0.0.11 valid=10s ipv6=off;
    set $api_upstream http://acme-api:8000;
    set $frontend_upstream http://acme-frontend:3000;

    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $forwarded_proto;
    proxy_set_header X-Request-ID $request_id;
    proxy_set_header Upgrade $upgrade_header;
    proxy_set_header Connection $connection_upgrade;

    limit_conn conn_limit 50;

    location = /health {
        access_log off;
        default_type text/plain;
        return 200 "ok\n";
    }

    location /api/v1/auth/ {
        gzip off;
        limit_req zone=auth_limit burst=10 nodelay;
        proxy_pass $api_upstream;
    }

    location /api/v1/stream {
        limit_req zone=api_limit burst=20 nodelay;
        proxy_buffering off;
        proxy_read_timeout 600s;
        proxy_pass $api_upstream;
    }

    location = /api/v1/ws {
        limit_req zone=api_limit burst=10 nodelay;
        proxy_read_timeout 3600s;
        proxy_pass $api_upstream;
    }

    location /api/ {
        limit_req zone=api_limit burst=40 nodelay;
        proxy_pass $api_upstream;
    }

    location / {
        proxy_pass $frontend_upstream;
    }
}
```

- Set `server_name` to the real domain in production.
- `resolver` with variables in `proxy_pass`: a recreated container gets a new IP, and Nginx finds it without a reload.
- Do not add `proxy_set_header` inside a `location`. It would drop all the headers set above.
- `X-Forwarded-For` is overwritten on purpose, so clients cannot forge it.

- Where TLS terminates, add `Strict-Transport-Security: max-age=31536000; includeSubDomains`. The other security headers come from `next.config.ts` (`frontend-engineering` skill).
- `/monitoring/`, `/metrics`, and other admin paths need authentication (SSO, Cloudflare Access, or VPN). Never expose them openly.

---

### Specification D: Build Context Exclusions (`.dockerignore`)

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

### Specification E: Patched Valkey (`valkey/`)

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

---

### Specification F: Environment File (`.env`)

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
- Programs that run without Docker read the same `.env`, with their own database URL (section 0, step 3).

---

## 4. Canonical Docker Compose Templates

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

### A. Local / Staging Specification (`docker-compose.yml`)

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

### B. Production Server Specification (`prod-docker-compose.yml`)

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

### C. Cloudflare Tunnel (separate project, one per server)

The tunnel publishes the site without any open port on the server. It has its own folder, because it serves all projects on `edge-net`.

`edge/docker-compose.yml`:

```yaml
name: edge

services:
  edge-cloudflared:
    build:
      context: ./cloudflared
      dockerfile: Dockerfile
    image: edge-cloudflared
    container_name: edge-cloudflared
    restart: always
    init: true
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    deploy:
      resources:
        limits:
          cpus: '0.50'
          memory: 256M
          pids: 100
    logging:
      driver: json-file
      options:
        max-size: "20m"
        max-file: "5"
    env_file:
      - .env
    networks:
      - edge-net

networks:
  edge-net:
    name: edge-net
    external: true
```

`edge/.env` contains only `TUNNEL_TOKEN`.

`edge/cloudflared/Dockerfile`:

```dockerfile
FROM cloudflare/cloudflared:2026.12.2 AS source

FROM alpine:3.24
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates
COPY --from=source /usr/local/bin/cloudflared /usr/local/bin/cloudflared

USER nobody

HEALTHCHECK --interval=15s --timeout=5s --retries=3 --start-period=20s \
  CMD wget -qO- http://127.0.0.1:2000/ready || exit 1

CMD ["cloudflared", "--no-autoupdate", "tunnel", "--metrics", "127.0.0.1:2000", "run"]
```

The official image contains OS libraries with unfixed CVEs. The program does not need them, so only the binary is copied.

1. In the Cloudflare Zero Trust dashboard create a tunnel, and put its token in `edge/.env` as `TUNNEL_TOKEN`.
2. Add a public hostname that points to `http://acme-nginx-prod:80`. Never point it to the API, the database, or Valkey directly.
3. Turn on "Always Use HTTPS" for the domain. Protect admin sites with Cloudflare Access.
4. `cloudflared` has no LTS version. Cloudflare supports each release for one year, so update it monthly. On 2026-12-30 no recent release was free of findings: 2026.12.2 has one MEDIUM CVE in a tracing library (CVE-2026-162188). Update when a fixed release appears.

---

## 5. Automated Database Backup Engine (`backup.sh`)

The script follows **Standard 8** (no TTY):

```bash
#!/usr/bin/env bash
set -euo pipefail
umask 077

CONTAINER_NAME="${1:?usage: backup.sh <postgres-container>}"
BACKUP_DIR="./backup"
RETENTION_COUNT=14

mkdir -p "$BACKUP_DIR"
BACKUP_FILE="${BACKUP_DIR}/${CONTAINER_NAME}_$(date -u '+%Y%m%d_%H%M%S').dump"
trap 'rm -f "${BACKUP_FILE}.partial"' EXIT

docker exec -i "$CONTAINER_NAME" sh -c 'exec pg_dump --format=custom -U postgres "$POSTGRES_DB"' > "${BACKUP_FILE}.partial"
docker exec -i "$CONTAINER_NAME" pg_restore --list < "${BACKUP_FILE}.partial" > /dev/null
mv "${BACKUP_FILE}.partial" "$BACKUP_FILE"
echo "Backup created: ${BACKUP_FILE}"

# shellcheck disable=SC2012
ls -1 "$BACKUP_DIR/${CONTAINER_NAME}"_*.dump | sort -r | tail -n "+$((RETENTION_COUNT + 1))" | while IFS= read -r f; do
  rm -f -- "$f"
done
```

- `umask 077`: only the owner can read the dumps, because they contain all user data.
- `pg_restore --list` checks that the archive is readable. Old dumps are deleted only after that.
- For a remote database turn on point-in-time recovery at the provider, and create your own dumps with the same or a newer PostgreSQL major version:
  ```bash
  mkdir -p backup && chmod 700 backup
  PGPASSWORD="$(grep '^POSTGRES_PASSWORD=' .env | cut -d= -f2-)" docker run --rm \
    -e PGPASSWORD -e PGSSLMODE=verify-full -e PGSSLROOTCERT=/etc/ssl/cert.pem \
    postgres:18-alpine pg_dump --format=custom -h <host> -U neondb_owner app_db > backup/remote.dump
  ```
- **A backup on the same host is not a backup.** Copy each dump, encrypted, to another provider or account (for example with `restic` or `age` plus object storage with versioning).
- **Test a restore at least monthly** into a separate, empty database:
  ```bash
  docker exec -i <container> sh -c 'exec pg_restore --exit-on-error -U postgres -d restore_test' < backup/<file>.dump
  ```
  - With a remote database, restore into a separate test database or branch of the provider.
  - Do not add `--no-owner`. The tables would then belong to the superuser, and the next migration as `migrator` would fail.
  - On a new server, create the roles before the restore: `docker compose run --rm -T --entrypoint python acme-migrate db_roles.py`. Database-level rights are not in the dump, so run the `REVOKE ... ON DATABASE` and `GRANT CONNECT` lines again for a database you create by hand.
- Schedule it with cron or a systemd timer, and alert when the newest dump is older than expected.
- Nightly dumps can lose up to a day of data. If that is not acceptable, use WAL archiving (pgBackRest, WAL-G) or a managed database.

---

## 6. Developer & DevOps Command Cheat Sheet

```bash
# ── Once per Server ───────────────────────────────────────────────────────────
docker network create --subnet 172.30.0.0/24 edge-net

# ── Local Development / Staging Commands ──────────────────────────────────────
# Build and force-recreate all services with orphan container cleanup
docker compose up -d --build --force-recreate --remove-orphans

# Start all services in the background
docker compose up -d

# Stop and remove all service containers
docker compose down

# View status of running containers
docker compose ps

# Stream unified logs with tail
docker compose logs -f --tail=100

# Run automated tests inside the API container (Non-TTY).
# Needs dev dependencies in the image and a test database. Never run this against production.
docker compose exec -T acme-api pytest -v

# Run database migrations manually
docker compose run --rm -T acme-migrate

# Apply a changed Nginx configuration (it is part of the image)
docker compose up -d --build acme-nginx

# ── Production Server Commands (prod-docker-compose.yml) ──────────────────────
# First raise the release number of the images in prod-docker-compose.yml and commit it.
# Back up, then build and launch the production stack.
# No --force-recreate: it would also restart the database and Valkey on every release.
./backup.sh acme-postgres-prod
docker compose -f prod-docker-compose.yml build --pull
docker compose -f prod-docker-compose.yml up -d --remove-orphans

# Roll back to an earlier release (its images must still exist; check that migrations are compatible).
# --no-deps skips the migrate job, because old code does not know newer revisions.
git checkout <previous-release-commit> -- prod-docker-compose.yml
docker compose -f prod-docker-compose.yml up -d --no-build --no-deps \
  acme-api acme-worker acme-beat acme-frontend acme-nginx-prod

# Stop production stack
docker compose -f prod-docker-compose.yml down

# Stream production logs
docker compose -f prod-docker-compose.yml logs -f --tail=100

# View production container health
docker compose -f prod-docker-compose.yml ps
```

---

## 7. AI Agent Pre-Deployment Verification Checklist

Before completing any Docker or infrastructure modifications, the AI agent must verify:

- [ ] **Host Ports**: Locally only Nginx has `ports:`, bound to `127.0.0.1`. The production file has no `ports:` at all, and Nginx has `expose:` with port 80.
- [ ] **Readable Compose**: No `environment:` and no `${...}` in Compose files, only `env_file: .env`. Images, tags, ports, and limits are written directly. One empty line between services and between networks, none inside a service (Standard 11).
- [ ] **One Env File**: The check in section 0 was run and prints nothing: only `.env` and `.env.example` exist, with the same variables, and nothing refers to an old env file.
- [ ] **One Place per Value**: Nothing in `.env` repeats a Compose file, Dockerfile, or script, and no variable that something reads is missing.
- [ ] **Least Secrets**: Services that read no variables, such as Nginx, have no `env_file`. The API uses the `app` role, not the administrator.
- [ ] **Capacity**: Database connections, Valkey memory, and the sum of the memory limits follow the rules in sections 3E and 4A.
- [ ] **No Secrets in Images**: No Dockerfile copies `.env`. Every build context has a `.dockerignore`.
- [ ] **Resource Limits Assigned**: Every service includes multiline block `x-resource-profiles` (`*low`, `*mid`, or `*high`).
- [ ] **Healthchecks Configured**: Every long-running service except `beat` has a `HEALTHCHECK` in its Dockerfile. PostgreSQL has it in Compose.
- [ ] **Dependencies Use `service_healthy`**: Inter-service dependencies specify `condition: service_healthy`.
- [ ] **Non-Root & Hardened**: API, worker, and frontend images run as an unprivileged user, with `*hardened` applied.
- [ ] **Two Networks**: All containers share one bridge network, and only Nginx also joins the external `edge-net`. Valkey requires a password.
- [ ] **Migrations Isolated**: Migrations run in the `migrate` service, not in the API start command.
- [ ] **TLS Enforced**: No plain HTTP port is reachable from the internet.
- [ ] **Real Client IP**: `set_real_ip_from` matches the subnet of `edge-net`, and the Nginx log shows visitor addresses.
- [ ] **Versions Are Supported & Clean**: Every image follows the Version Policy, and Trivy reports no fixable CVE of any severity in the images you build.
- [ ] **Immutable Tags, Signed**: Images carry a release number written in Compose, a signature, and an SBOM.
- [ ] **Database Roles**: The API and worker connect as `app`, migrations as `migrator`, and nothing uses the superuser.
- [ ] **Egress Restricted**: Containers cannot reach the cloud metadata address or private networks.
- [ ] **Backups Restorable**: Dumps are copied off-host, and a restore has been tested.
- [ ] **Non-TTY Compliance**: Automated scripts, CI commands, and backup pipes use `-T` or `-i` (never `-t` or `-it`).
- [ ] **Persistent Data Segregated**: Stateful data binds strictly to `./docker-data/<service>`, and production uses its own `-prod` folders. There are no named volumes.
- [ ] **Clean Compose**: No `command:`, `entrypoint:`, or `healthcheck:` in Compose files (only PostgreSQL has a `healthcheck:`), and block style only (Standard 11).
- [ ] **No Comments**: No comments, section headers, or divider lines in Docker, Nginx, and env files.
- [ ] **Configuration in Images**: Own config files are copied in the Dockerfile. Any mounted config uses `:ro`.
- [ ] **Project Prefix**: Every service, container, built image, and network name starts with the project name.
- [ ] **Production Namespacing**: Production containers, images, and networks end with `-prod`. Service names are the same in both files, except `<project>-nginx-prod`.
- [ ] **Real Names, Plain Networks**: No `aliases:`, `ipam:`, or `subnet:` in Compose.
- [ ] **Log Rotation Configured**: Production containers specify `json-file` log size limits.
- [ ] **Orphan Container Prevention**: Startup commands include `--remove-orphans`.

# The 11 Docker Engineering Standards

## Standard 1: Zero Public Host Port Exposure & Zero Embedded Credentials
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
- **Every variable that something reads exists in `.env`.** If one is missing, add it to `.env` and `.env.example` (`references/existing-project.md`, step 2).
- Compose files contain no `${...}`. In `.env`, a URL uses the password variable, so each password is written only once: `redis://:${REDIS_PASSWORD}@acme-redis:6379/0`.
- **Never copy `.env` into an image.** Anyone who can pull the image can read every secret from its layers, even if a later layer deletes the file. Compose passes the secrets at runtime. Build-time secrets use `RUN --mount=type=secret`. Public build values use `ARG`.
- **One env file: `.env`.** The same file works for `docker-compose.yml` and `prod-docker-compose.yml`, because the service names are the same in both (Standard 9). Never create `.env.local`, `.env.prod`, or a file per service (Specification F). If the project already has such files, merge them and move them out of the project (`references/existing-project.md`).
- **A service that reads no variables gets no `env_file`.** Nginx and a frontend without server-side secrets do not have it. Every container with `env_file` can read all of `.env`, also the administrator password of the database. The owner of these projects chose this for readability. So treat a takeover of any such container as a takeover of all secrets, and rotate all of them.
- Protect `.env`: git-ignored, `chmod 600`, never sent by chat or email. Commit only `.env.example` with dummy values. The server has its own `.env` with the same variables and **its own secrets**.
- **Only Nginx has a port entry in Compose**, and it differs per environment:

  | File | Nginx entry | Result |
  | :--- | :--- | :--- |
  | `docker-compose.yml` | `ports:` with `"127.0.0.1:4310:80"` | Opens at `http://localhost:4310` on the developer machine |
  | `prod-docker-compose.yml` | `expose:` with `"80"` | No port on the server. The Cloudflare Tunnel reaches Nginx through `edge-net`. |

- **Never write `ports:` in the production file**, not even `"80"` alone: that publishes a random port on all interfaces. Docker-published ports also bypass host firewalls such as `ufw`.
- **Three database roles**: `postgres` (superuser, for administration only), `migrator` (owns the tables), and `app` (reads and writes rows only). The API and worker use `app`, so an SQL injection cannot drop tables, read server files, or run programs. `backend/db_roles.py` (Specification A) creates them before each migration.
- The database can be a container of the project or a remote service. For a remote one, follow "Remote database" in `references/compose.md`. A remote database always needs TLS with certificate verification (`verify-full`).
- **Two networks per project**:

  | Network | Type | Members | Purpose |
  | :--- | :--- | :--- | :--- |
  | `<project>-app-net` | bridge, created by Compose | All containers of the project | Internal traffic |
  | `edge-net` | external, created once per server | Nginx, the Cloudflare Tunnel, and the Nginx of other projects | Traffic into the project and between projects |

- **Only Nginx joins `edge-net`.** Everything from outside passes its rate limits and routing. Never connect the API, the database, or Valkey to it. Other projects call `http://<project>-nginx` (production: `http://<project>-nginx-prod`), and the API still checks their credentials. For calls in the other direction, add a `location` in this project's Nginx that forwards to the other project's Nginx.
- All containers of the project can reach the database port, so strong passwords and the three database roles are the protection. Generate each password with `openssl rand -hex 32`.

---

## Standard 2: Declarative Resource Allocation Profiles (`x-resource-profiles`)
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

---

## Standard 3: Multi-Stage Builds & Non-Root Least Privilege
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

---

## Standard 4: Strict Healthchecks & `condition: service_healthy` Dependency Chaining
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

---

## Standard 5: Docker Build Additional Contexts (`additional_contexts`)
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

---

## Standard 6: Cross-Architecture & Hardware Capability Safety
- Ensure images run consistently across x86_64 cloud environments and ARM64 / Apple Silicon developer machines (`aarch64`).
- When running native libraries on ARM64 Linux containers, guard against unsupported CPU instruction sets (e.g. SME/SVE illegal instruction crashes) using compilation flags or runtime interposition wrappers.

---

## Standard 7: All Data in `./docker-data/` & Portable Backups
- All persistent state (databases, caches, file uploads, metrics) lives in `./docker-data/` inside the project folder, mounted as a bind mount. Do not use named volumes, because they hide the data inside Docker:
  - `./docker-data/postgres` &rarr; `/var/lib/postgresql` (PostgreSQL 18+ images; version 17 and older used `/var/lib/postgresql/data`)
  - `./docker-data/redis` &rarr; `/data`
  - Production uses `./docker-data/postgres-prod` and `./docker-data/redis-prod`. Two PostgreSQL containers on the same folder destroy the database.
- **Move to another server** by copying the folder. Stop the stack first, because a copy of a running database is corrupt:
  ```bash
  docker compose down
  sudo tar --numeric-owner -czpf docker-data.tar.gz docker-data
  # On the new server, inside the project folder (create edge-net first, see references/compose.md):
  sudo tar --numeric-owner -xzpf docker-data.tar.gz
  docker compose up -d --build
  ```
  - `sudo` and `--numeric-owner` keep the file owners. Without them PostgreSQL refuses to start.
  - The new server needs the same PostgreSQL major version and the same CPU type (`amd64` or `arm64`). If either differs, use a dump (`backup.sh`).
  - Copy `.env` separately over a secure channel. The archive contains all user data, so encrypt it and delete it after the move.
- For regular backups while the stack is running, use `backup.sh` (`references/operations.md`), never a copy of the folder.
- **Never change the PostgreSQL major version by editing only the image tag.** The new version cannot read the old files. Create a dump with the old version, start the new version with an empty data folder, restore, check, and only then remove the old folder.
- `./docker-data/`, `./backup/`, and `.env*` must be listed in `.gitignore`, followed by `!.env.example`.
- Copy your own configuration files (such as Nginx) into the image in the Dockerfile. A rollback to an earlier tag then also restores its configuration. If a third-party image needs a mounted file, mount it read-only (`:ro`).

---

## Standard 8: The Non-TTY Pipeline Invariant (`-i` / `-T`)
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

---

## Standard 9: Dual Compose Architecture & Production Namespacing (`prod-docker-compose.yml`)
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

---

## Standard 10: Production Releases, TLS & Supply Chain
- **TLS**: Production traffic is always HTTPS. Cloudflare terminates it, and the tunnel reaches Nginx on port `80` through `edge-net` (`references/cloudflare-tunnel.md`). The server itself has no open web port. Never publish plain HTTP to the internet, because it exposes bearer tokens.
- **Immutable image tags**: The tag is written directly in `prod-docker-compose.yml` (`acme-api-prod:1.0.0`), never as a variable. All images of the project have the same number. Raise it and commit the file for every release: a build with an old number overwrites the image that a rollback needs. Rollback means going back to the previous version of the file. Write third-party images with their version only (`postgres:18-alpine`), without a digest, and pull them again for every release.
- **Supported base images**: Follow `references/version-policy.md`.
- **CI gate**: Fail the build on any fixable CVE (`trivy image --ignore-unfixed --exit-code 1 <image>`), and review CVEs without a fix weekly. Scan the repository for committed secrets. Sign images and attach an SBOM (`references/ci-cd.md`).
- **Two architectures**: Build with `docker buildx build --platform linux/amd64,linux/arm64`.
- **Migrations** run in the one-off `migrate` service before the API starts, never in the API start command.
- **Graceful shutdown**: Set `stop_grace_period` longer than the longest normal request or task.
- **Single-host limit**: Fixed `container_name` values prevent `--scale`, and recreating a container causes a short outage. For zero-downtime deployments use an orchestrator or a blue/green setup.

---

## Standard 11: Clean Compose Files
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
- **No comments in Docker files**: Compose files, Dockerfiles, `.dockerignore`, Nginx configuration, entrypoint scripts, and env files contain no comments, section headers, or divider lines. Use clear names instead. The explanations are in this skill: do not copy them into the files. Only lines that a tool reads stay: `#!`, `# syntax=`, `# shellcheck`, and the version after a pinned action SHA.
- **Spacing**: exactly one empty line between top-level blocks, between two services, and between the two networks. **No empty line inside a service**, and none inside an `x-` block. The templates in `references/compose.md` show it. In `.env`, one empty line between groups.
- `CMD` and `ENTRYPOINT` in a Dockerfile are different: there the JSON form `["program", "argument"]` is required, because the shell form does not pass on stop signals.

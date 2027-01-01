---
name: docker-engineering
description: "Use when writing or reviewing Dockerfiles, Docker Compose files, Nginx reverse proxy configuration, container hardening, healthchecks, secrets handling, production releases, or PostgreSQL backups."
---

# Docker Engineering

Standards and tested templates for production containers: Dockerfiles, Docker Compose, Nginx, Cloudflare Tunnel, releases, and backups.

This file is the index. The full rules and the tested code are in `references/`. Read the matching file before you write code, and do not write it from memory.

## When to Apply

Use this skill for every change to a Dockerfile, a Compose file, an Nginx configuration, an env file, a healthcheck, a release, a backup, a build pipeline, or a server that runs the containers.

For the application code inside the containers use `backend-engineering` and `frontend-engineering`.

## Standards by Priority

All eleven are mandatory. If two goals conflict, the higher priority wins. "Standard N" always means this table, in every file of the skill. The full text is in `references/standards.md`.

| Priority | Standard | Must Have | Never |
| :--- | :--- | :--- | :--- |
| CRITICAL | 1. Ports, secrets & networks | One `.env`, named with `env_file`. Every value in one place. Only Nginx joins `edge-net`. Three database roles | `ports:` in the production file, `environment:` or `${...}` in Compose, a second env file, `.env` in an image |
| CRITICAL | 11. Clean Compose files | Block style, one empty line between services and none inside, start commands and healthchecks in the Dockerfile | `command:`, `entrypoint:`, `[a, b]`, comments in Docker, Nginx, or env files |
| CRITICAL | 7. Data & backups | All data in `./docker-data/`, dumps with `backup.sh` | Named volumes, a copy of a running database, a new PostgreSQL major version by changing only the tag |
| CRITICAL | 3. Non-root builds | Multi-stage builds, unprivileged user, `*hardened`, `.dockerignore` | `privileged: true`, `/var/run/docker.sock` |
| HIGH | 9. Two Compose files & names | `docker-compose.yml` and `prod-docker-compose.yml`, project prefix, `-prod` for production, the same service names in both | `aliases:`, `ipam:`, `subnet:` in Compose |
| HIGH | 10. Releases & TLS | HTTPS, a release number in the image tag, CVE scan, one-off `migrate` service | Tags as variables, an old number for a new build |
| HIGH | 4. Healthchecks | `condition: service_healthy` or `service_completed_successfully` | `condition: service_started` |
| HIGH | 2. Resource limits | `*low`, `*mid`, or `*high` in every service | A service without a memory limit |
| HIGH | 8. No TTY in scripts | `-i` or `-T` in pipes, scripts, and CI | `-t` or `-it` there |
| MEDIUM | 5. Additional contexts | Shared, non-secret packages through `additional_contexts` | The repository root as a context |
| MEDIUM | 6. CPU architectures | Images for x86_64 and ARM64 | |

## Which File to Read

| Task | File |
| :--- | :--- |
| Any change | `references/standards.md`: the standards that apply to the task |
| **The project already has Docker or env files** | `references/existing-project.md` first. It is the order of work |
| How the containers fit together | `references/architecture.md` |
| `docker-compose.yml`, `prod-docker-compose.yml`, a remote database | `references/compose.md` |
| Dockerfiles for Python, Next.js, and Valkey, entrypoints, database roles, `.dockerignore` (Specifications A, B, D, E) | `references/dockerfiles.md` |
| Nginx (Specification C) | `references/nginx.md` |
| `.env` and `.env.example` (Specification F) | `references/env-file.md` |
| Public access without an open port | `references/cloudflare-tunnel.md` |
| `backup.sh`, daily commands, release and rollback | `references/operations.md` |
| Build pipeline, image signing, SBOM, CVE scans | `references/ci-cd.md` |
| Preparing a server, blocking outbound access | `references/host-hardening.md` |
| Choosing or changing an image version | `references/version-policy.md` and `--domain versions` |

## Running the Search Tool

Run it from the folder of this SKILL.md, or with its full path. It needs Python 3 and nothing else. Without Python, use the table "Which File to Read" and open the CSV files directly.

```bash
python3 scripts/search.py "healthcheck"                     # Every domain
python3 scripts/search.py "healthcheck" --domain guide      # Only the reference files
python3 scripts/search.py "nginx" --domain versions
python3 scripts/search.py --domain checklist                     # The whole list
```

A `guide` result is a file with line numbers: read those lines completely, because the result shows only the title.

| Domain | Content |
| :--- | :--- |
| `guide` | The sections of all reference files |
| `versions` | Supported versions, until when, and what not to use |
| `checklist` | The checks before delivery |

## Workflow

1. **New or existing?** If the project has any Compose, Docker, or env file, follow `references/existing-project.md` step by step. Otherwise start with the project files listed in `references/compose.md`.
2. **For a complete setup read, in this order**: `standards.md`, `env-file.md`, `dockerfiles.md`, `nginx.md`, `compose.md`. For one change read the standards that apply and the one matching file.
3. **Copy the template and replace `acme`** with the project name everywhere. Leave out services that the project does not use, with their variables and dependencies.
4. **Run the check** in the project folder. It compares the env files, the Compose files, and the scripts, and prints every problem. Fix them until it prints nothing:
   ```bash
   bash <folder of this skill>/scripts/check.sh
   ```
5. **Validate and start**: `docker compose config --quiet` for both Compose files, then start the local stack and check that every service is healthy.


## Before Delivering

Print the checklist and check every point that applies to the change:

```bash
python3 scripts/search.py --domain checklist
```

Never print the values of `.env`. Tell the user which points fail or could not be checked.

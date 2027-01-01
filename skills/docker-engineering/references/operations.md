# Backups & Commands

## Automated Database Backup Engine (`backup.sh`)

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

## Developer & DevOps Command Cheat Sheet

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

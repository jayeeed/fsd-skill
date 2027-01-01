# Version Policy: Long-Term Support & No Known CVEs

Use the newest release line that has long-term support, at its newest patch version, with no known CVE. Do not use a line only because it is the latest.

The versions are in `data/versions.csv`. Print them with `python3 scripts/search.py --domain versions`.

- **Official images still ship known CVEs** between their rebuilds. Every image in this skill except PostgreSQL therefore has a small Dockerfile that upgrades the OS packages and removes unused tools. On 2026-12-30 these patched images had **0** known CVEs in Trivy.
- **PostgreSQL uses the official image directly**, so the project needs no `postgres/` folder. On 2026-12-30 Trivy reported 79 known CVEs in `postgres:18-alpine`: 66 in `gosu`, a small program that runs only at container start, and 13 in OS packages. Keep the database unreachable from outside, and pull the newest image often.
- Before you change a version: check the support dates on `https://endoflife.date/<product>`, scan the image with Trivy, and check NVD for the application itself. If a version is affected, use the nearest fixed patch in the same line. If there is none, use the neighboring supported line.
- New CVEs appear daily. Rebuild with `docker compose build --pull --no-cache` and `docker compose pull <project>-postgres` at least weekly, and scan running images every night.
- **Alpine uses musl instead of glibc.** If a Python package has no musl wheel and does not compile (common for machine learning libraries), use `python:3.14-slim` for that service only and review its unfixed CVEs.

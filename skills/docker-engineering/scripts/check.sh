#!/usr/bin/env bash
# Run in the project folder. Prints every problem of the env and Compose layout, and nothing if all is right.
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

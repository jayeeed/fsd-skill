# Applying the Skill to an Existing Project

## Applying This Guide to an Existing Project

Changing the Compose files is only half of the work. The task is finished when the old layout is gone, and `scripts/check.sh` prints nothing.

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
   bash <folder of this skill>/scripts/check.sh
   ```
6. **The server is converted separately**, with its own values. Its `.env` comes from the env file that the running stack uses there, never from the developer's machine. Give the user these commands, and include the renaming of the data folders if they do not have the `-prod` names yet (Standard 7). If a Compose file changes service names, the running stack must be stopped with the old file first: `docker compose -f prod-docker-compose.yml down`, then `git pull`.

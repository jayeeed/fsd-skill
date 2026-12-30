# Full Stack Development

Three [Claude Code](https://code.claude.com/docs) skills for building production web applications. They share one set of rules, so the backend, the frontend, and the containers fit together.

| Skill | What it covers |
| :--- | :--- |
| `backend-engineering` | FastAPI, SQLAlchemy, Alembic, Pydantic, Celery, authentication, webhooks, uploads, WebSockets |
| `frontend-engineering` | Next.js, React, Tailwind CSS, TypeScript, token handling, streaming, accessibility, browser security |
| `docker-engineering` | Dockerfiles, Docker Compose, Nginx, Cloudflare Tunnel, releases, PostgreSQL backups, server hardening |

## Install

With npm (Node.js 20 or newer), for all your projects:

```bash
npx full-stack-development@latest
```

Or install the command permanently:

```bash
npm install -g full-stack-development
full-stack-development
```

Then start a new Claude Code session.

### As a Claude Code plugin

Type these inside Claude Code:

```
/plugin marketplace add jayeeed/full-stack-development
/plugin install full-stack-development@full-stack-development
```

Use either npm or the plugin, not both. Otherwise every skill appears twice.

## Use

Claude picks the right skill for the task by itself. You can also call one:

```
/docker-engineering Write the Docker setup for this project
/backend-engineering Add an endpoint for invoices
/frontend-engineering Review the login page
```

As a plugin, the names start with the plugin name: `/full-stack-development:docker-engineering`.

## Options

| Command | Result |
| :--- | :--- |
| `npx full-stack-development@latest` | Installs or updates the skills in `~/.claude/skills` |
| `npx full-stack-development --project` | Installs them only for the current project, in `.claude/skills` |
| `npx full-stack-development --dir <path>` | Installs them in another folder, for other tools that read `SKILL.md` |
| `npx full-stack-development --force` | Replaces skills of the same name that you already have, and keeps a backup |
| `npx full-stack-development uninstall` | Removes them |

An update replaces the installed files, so do not edit them there. The installer changes nothing else on your computer and runs only when you call it.

## The main rules

- One `.env` for development and production. Compose files name it with `env_file` and list no variables.
- Every value has one place.
- Only Nginx is reachable. In production no port is open, and traffic comes through a Cloudflare Tunnel.
- Versions with long-term support and no known CVE, checked before use.
- Access tokens stay in memory, and refresh tokens in `HttpOnly` cookies.

The version tables in the skills were checked on 2026-12-30. Each skill says how to check them again.

## Development

```
.claude-plugin/     Plugin and marketplace manifests
bin/cli.js          Installer
skills/<name>/      SKILL.md and its references
test/               Tests of the installer and the skill headers
```

```bash
npm test
node bin/cli.js --dir /tmp/skills
```

For a release, raise `version` in `package.json` and `.claude-plugin/plugin.json`, then run `npm publish`.

## License

[MIT](LICENSE)

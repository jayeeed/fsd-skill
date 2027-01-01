# AI-FSD

[![npm](https://img.shields.io/npm/v/ai-fsd)](https://www.npmjs.com/package/ai-fsd)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

AI-FSD (AI Full Stack Development) is a set of four [Claude Code](https://code.claude.com/docs) skills for building production web applications. They share one set of rules, so the backend, the frontend, the design, and the containers fit together.

| Skill | What it covers |
| :--- | :--- |
| `backend-engineering` | FastAPI, SQLAlchemy, Alembic, Pydantic, Celery, authentication, webhooks, uploads, WebSockets |
| `frontend-engineering` | Next.js, React, Tailwind CSS, TypeScript, token handling, streaming, accessibility, browser security |
| `ux-engineering` | Styles, color palettes, font pairings, layout, animation, charts, and UX rules, in a local database that Claude searches |
| `docker-engineering` | Dockerfiles, Docker Compose, Nginx, Cloudflare Tunnel, releases, PostgreSQL backups, server hardening |

## Install

Choose one way, npm or the plugin. With both, every skill appears twice.

### With npm

Needs Node.js 20 or newer. This installs AI-FSD for all your projects:

```bash
npx ai-fsd@latest
```

Then start a new Claude Code session. The search tools of the skills need Python 3. Run the same command again to update.

`npm install ai-fsd` alone only downloads the package. The `ai-fsd` command is what copies the skills to Claude Code.

### As a Claude Code plugin

Type these inside Claude Code:

```
/plugin marketplace add jayeeed/fsd-skill
/plugin install ai-fsd@ai-fsd
```

`jayeeed/fsd-skill` is the GitHub repository of AI-FSD.

## Use

Claude picks the right skill for the task by itself. You can also call one:

```
/docker-engineering Write the Docker setup for this project
/backend-engineering Add an endpoint for invoices
/frontend-engineering Review the login page
/ux-engineering Design a pricing page for a SaaS product
```

With the plugin, the names start with `ai-fsd:`, for example `/ai-fsd:docker-engineering`.

## Commands

| Command | Result |
| :--- | :--- |
| `npx ai-fsd@latest` | Installs or updates the skills in `~/.claude/skills` |
| `npx ai-fsd@latest --project` | Uses `.claude/skills` in the current folder instead |
| `npx ai-fsd@latest --dir <path>` | Uses another folder, for other tools that read `SKILL.md` |
| `npx ai-fsd@latest --force` | Also replaces skills of the same name that you already have, and keeps a backup |
| `npx ai-fsd@latest uninstall` | Removes the skills. Add the same `--project` or `--dir` that you installed with |

An update replaces the installed files, so do not edit them there. The installer changes only the skills folder (and the backup next to it), and runs only when you call it.

## The main rules

- One `.env` for development and production. Compose files name it with `env_file` and list no variables.
- Every value has one place.
- Only Nginx is reachable. In production no port is open, and traffic comes through a Cloudflare Tunnel.
- Versions with long-term support and no known CVE, checked before use.
- Access tokens stay in memory, and refresh tokens in `HttpOnly` cookies.

The version tables in the skills were checked on 2026-12-30. Each skill says how to check them again.

## Development

```bash
git clone https://github.com/jayeeed/fsd-skill.git
cd fsd-skill
npm test
node bin/cli.js --dir /tmp/skills
```

```
.claude-plugin/     Plugin and marketplace manifests
bin/cli.js          Installer
skills/<name>/
  SKILL.md          Index: when to use the skill, the main rules, and which file to read
  references/       The full rules and the code
  data/             Tables as CSV: versions, libraries, checklists
  scripts/          Search tool, and other helpers
test/               Tests of the installer and the skill headers
```

`scripts/search.py` is the same file in the backend, frontend, and docker skills. Change all three together.

For a release, raise `version` in `package.json` and `.claude-plugin/plugin.json`, then run `npm publish`.

## License

[MIT](LICENSE)

`ux-engineering` is based on [UI/UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) by Next Level Builder, also under the [MIT License](skills/ux-engineering/LICENSE).

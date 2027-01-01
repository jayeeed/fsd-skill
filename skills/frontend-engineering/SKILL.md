---
name: frontend-engineering
description: "Use when building, changing, or reviewing a Next.js, React, Tailwind CSS, or TypeScript frontend: components, state management, token handling, API calls, streaming, accessibility, or browser security."
---

# Frontend Engineering

Standards and tested recipes for production web frontends: Next.js (App Router), React 19, Tailwind CSS 4, TypeScript, Zustand, and TanStack React Query.

This file is the index. The full rules and the tested code are in `references/`. Read the matching file before you write code, and do not write it from memory.

## When to Apply

Use this skill for every change to a Next.js or React frontend: components, pages, state, API calls, sign-in and tokens, streaming, accessibility, security headers, and tests.

For colors, fonts, layout, and the look of a page use `ux-engineering`, and then build it with the rules here. For the API use `backend-engineering`, and for containers and Nginx `docker-engineering`.

## Standards by Priority

All nine are mandatory. If two goals conflict, the higher priority wins. "Standard N" always means this table, in every file of the skill. The full text is in `references/standards.md`.

| Priority | Standard | Must Have | Never |
| :--- | :--- | :--- | :--- |
| CRITICAL | 4. Tokens & `authFetch` | Access token in memory, refresh token in an `HttpOnly` cookie, every call through `authFetch()` | Tokens in `localStorage` or `sessionStorage`, headers such as `X-User-Id` |
| CRITICAL | 9. Browser security | Checked links and redirect targets, sanitized HTML | Secrets in `NEXT_PUBLIC_*`, untrusted `dangerouslySetInnerHTML`, UI checks as authorization |
| CRITICAL | 8. Standalone build & CSP | Security headers, a CSP with a nonce per request, `output: "standalone"` | Browser-only SDKs imported at the top of a server-rendered module |
| CRITICAL | 6. Accessibility | WCAG 2.2 AA, a table for every chart, labeled dialogs, skip link, reduced motion | Charts or icon buttons without a text alternative |
| HIGH | 7. Client & server state | React Query for server data, Zustand for UI state, Zod for responses, `queryClient.clear()` at signout | Server data in a Zustand store, private data cached on the server |
| HIGH | 5. Timeouts & one `.env` | Long timeouts for streams, `AbortController`, the `.env` of the project root | `.env.local` or `frontend/.env` |
| HIGH | 1. Design tokens | Semantic tokens from `globals.css`, light and dark mode | Hex codes in components, classes for undefined tokens |
| MEDIUM | 2. Numbers & currency | `formatCurrency()`, `formatCompactNumber()` | Raw floats in the UI, totals calculated in the browser |
| MEDIUM | 3. Clean labels | `cleanResourceName()` for technical names | Internal prefixes in titles and cards |

## Which File to Read

| Task | File |
| :--- | :--- |
| Any change | `references/standards.md`: the standards that apply to the task |
| New project, or where a file belongs | `references/architecture.md` |
| Dashboard sections, cards, modal dialogs (Recipes 1, 3) | `references/components.md` |
| API data, UI state, SSE streaming, sign-in and sign-out (Recipes 2, 4, 5) | `references/data-session.md` |
| `authFetch`, `next.config.ts`, CSP in `src/proxy.ts`, health route | `references/standards.md` (Standards 4 and 8) |
| Unit, component, end-to-end, and accessibility tests, and the commands to run | `references/testing.md` |
| Adding or changing a version or a package | `references/version-policy.md` and `--domain versions` |

## Running the Search Tool

Run it from the folder of this SKILL.md, or with its full path. It needs Python 3 and nothing else. Without Python, use the table "Which File to Read" and open the CSV files directly.

```bash
python3 scripts/search.py "modal dialog"                     # Every domain
python3 scripts/search.py "modal dialog" --domain guide      # Only the reference files
python3 scripts/search.py "next.js" --domain versions
python3 scripts/search.py --domain checklist                     # The whole list
```

A `guide` result is a file with line numbers: read those lines completely, because the result shows only the title.

| Domain | Content |
| :--- | :--- |
| `guide` | The sections of all reference files |
| `stack` | The library for each layer, and its role |
| `versions` | Supported versions, until when, and what not to use |
| `checklist` | The checks before delivery |

## Workflow

1. **Look at the project first**: its layout, its versions, the tokens in `globals.css`, and the components it already has. Reuse them, unless they break a standard.
2. **Find the rules**: read the standards for the task, then the recipe from the table. If you are not sure which one, search.
3. **Write the code** from the recipe. Recipes depend on each other: if one imports a file that the project does not have, search for that file name and add it too.
4. **Cover every state**: loading, empty, error, keyboard use, dark mode, and small screens.
5. **Run** lint, the type check, the tests, `npm audit`, and the build (`references/testing.md`).


## Before Delivering

Print the checklist and check every point that applies to the change:

```bash
python3 scripts/search.py --domain checklist
```

Tell the user which points fail or could not be checked.

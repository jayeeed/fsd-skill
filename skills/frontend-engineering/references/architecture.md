# Frontend Architecture & Layout

## System Architecture & Component Hierarchy

Modern production web frontends are designed as **responsive, accessible, component-driven client applications** balancing server-side rendering (SSR), static optimization, and rich client-side interactivity:

---

## Standard Frontend Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                       Client Browser                        │
│             (Desktop, Tablet, Mobile, Embedded Web)         │
└──────────────────────────────┬──────────────────────────────┘
                               │ HTTPS / SSE / WebSockets
                               ▼
┌─────────────────────────────────────────────────────────────┐
│ Ingress Reverse Proxy & Edge Routing (Nginx / Cloudflare)   │
│ - Routes '/' to Frontend Application (Port 3000)            │
│ - Routes '/api/' to Backend API Gateway (Port 8000)         │
│ - Bypasses proxy buffering for real-time streaming (SSE)    │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│ Next.js App Router Application (React 19 / Standalone)      │
│ ├── Root Layout (Fonts, ThemeProvider, QueryProvider)       │
│ ├── Authenticated Route Groups ((dashboard)/...)           │
│ ├── Public Route Groups (auth/..., marketing/...)          │
│ └── State Management:                                       │
│     ├── Client UI State -> Zustand Stores                   │
│     └── Server Data Caching -> TanStack React Query         │
└─────────────────────────────────────────────────────────────┘
```

---

## Directory Layout & Architecture Rules

Frontend applications must adhere to a clean, modular structure separating route definitions, reusable components, state stores, and utilities:

```
frontend/
├── Dockerfile                   # Multi-stage standalone runner (node:26-alpine)
├── package.json                 # Next.js, React, Tailwind CSS, dependencies
├── next.config.ts               # Standalone output, security headers, proxy timeouts, rewrites
├── postcss.config.mjs           # Tailwind v4 PostCSS plugin configuration
├── tsconfig.json                # Strict TypeScript configuration with @/* alias
├── public/                      # Static assets, favicons, logos
└── src/
    ├── proxy.ts                 # Content Security Policy with a nonce per request
    ├── app/                     # App Router pages and route handlers
    │   ├── (dashboard)/         # Authenticated application shell
    │   │   ├── layout.tsx       # Sidebar, Navbar, and Global Modals
    │   │   ├── overview/        # Main telemetry and dashboard metrics
    │   │   ├── settings/        # Account, team, and workspace configuration
    │   │   └── resources/       # Domain resource management pages
    │   ├── auth/                # Signin, signup, OAuth callbacks, 2FA
    │   ├── health/              # Healthcheck route for container probes
    │   ├── globals.css          # Tailwind v4 @theme inline tokens & CSS variables
    │   ├── error.tsx            # Error boundary: friendly message, no internal details
    │   ├── not-found.tsx        # 404 page
    │   ├── layout.tsx           # Root HTML layout, fonts, ThemeProvider, Toaster
    │   └── page.tsx             # Root redirector or landing page
    ├── components/              # Modular UI component tree
    │   ├── dashboard/           # Metrics cards, data charts, summary widgets
    │   ├── layout/              # Navbar, Sidebar, Breadcrumbs, CommandSearchModal
    │   ├── providers/           # QueryProvider, ThemeProvider
    │   └── shared/              # Reusable atoms (Buttons, Badges, Modals, Switches)
    ├── hooks/                   # React Query and custom hooks (useResources, useEventStream)
    ├── lib/                     # Client utilities and helpers
    │   ├── auth-fetch.ts        # In-memory access token, refresh, and authenticated fetch
    │   ├── session.ts           # Sign in and sign out, cache cleanup, other tabs
    │   └── utils.ts             # cn(), formatCurrency(), formatCompactNumber()
    ├── store/                   # Zustand global client state stores
    │   ├── useAuthStore.ts      # Session status and login/logout (never the token)
    │   ├── useAccountStore.ts   # User profile, active workspace, modal states
    │   └── usePreferencesStore.ts # Client preferences (theme, compact mode)
    └── types/                   # Central TypeScript interface declarations
        ├── api.ts               # Generated from the backend OpenAPI schema (never edited)
        └── index.ts             # Domain models, API response types, UserProfile
```

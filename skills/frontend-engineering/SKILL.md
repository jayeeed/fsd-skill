---
name: frontend-engineering
description: "Use when building, changing, or reviewing a Next.js, React, Tailwind CSS, or TypeScript frontend: components, state management, token handling, API calls, streaming, accessibility, or browser security."
---

# Production Frontend Engineering Skill Guide

> **Role & Purpose**: This document is the authoritative standard, design manual, and implementation playbook for AI agents and frontend engineers developing modern, accessible, high-performance web applications. It codifies proven enterprise standards for Next.js App Router, React 19, Tailwind CSS v4, TypeScript, Zustand, and TanStack React Query. Any new pages, UI components, state stores, or style modifications in any web application project should strictly follow the conventions documented here.

**Reference files**: read `references/testing.md` before you set up or write unit, component, end-to-end, or accessibility tests.

---

## 1. System Architecture & Component Hierarchy

Modern production web frontends are designed as **responsive, accessible, component-driven client applications** balancing server-side rendering (SSR), static optimization, and rich client-side interactivity:

### Standard Frontend Architecture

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

## 2. Canonical Frontend Technology Stack

| Layer | Recommended Technology | Role & Purpose |
| :--- | :--- | :--- |
| **Runtime** | Node.js 26 LTS | Build and server runtime |
| **Framework** | Next.js 16 LTS (App Router) | Server-side rendering, routing, and standalone container output |
| **UI Library** | React 19 | Declarative UI rendering with modern hooks and transitions |
| **Styling & Design** | Tailwind CSS v4 | CSS variables via `@theme inline`, semantic utility tokens |
| **Client State** | Zustand | Lightweight, unopinionated client-side state management |
| **Server State** | TanStack React Query | Query caching, optimistic updates, and background revalidation |
| **Icons** | Lucide React | Clean, tree-shakeable, and accessible SVG icon library |
| **Validation** | Zod | Runtime checks for API responses, forms, and environment variables |
| **Motion** | Motion (`motion`, imported from `motion/react`; formerly Framer Motion) | Smooth, hardware-accelerated animations and page transitions |
| **Notifications** | Sonner | Accessible, customizable, theme-aware toast notifications |
| **Theme Management** | Next Themes | Seamless Dark / Light mode switching with zero flash of unstyled content |
| **Utility Merging** | clsx + tailwind-merge | Conflict-free conditional CSS class resolution via `cn()` |
| **Testing** | Vitest + Testing Library + Playwright + axe | Unit, component, end-to-end, and accessibility tests |

### Version Policy: Long-Term Support & No Known CVEs

Use the newest release line that has long-term support, at its newest patch version, with no known CVE. Do not use a line only because it is the latest.

| Component | Use | Supported until | Not used, and why |
| :--- | :--- | :--- | :--- |
| Node.js | **26 LTS** | April 2029 | 24 is the older LTS line. Odd-numbered versions never become LTS. |
| Next.js | **16 LTS**, at least 16.4.1 | October 2027 | 15 ends in January 2027. Versions before 16.4.1 have unauthenticated remote code execution flaws. |
| TypeScript | **6.0**, newest patch | No LTS lines exist | 7 does not work with `eslint-config-next` yet: `npm install` stops with a peer dependency error. Change to 7 when `npm view typescript-eslint peerDependencies` allows it. |
| React, Tailwind CSS, Zod, and other libraries | Newest stable major version, locked | No LTS lines exist | Security fixes arrive only in new releases, so update at least monthly. |

- Before you add or change a version, check support dates on `https://endoflife.date/<product>` and the exact version on `https://osv.dev`. If it is affected, use the nearest fixed patch in the same line. If there is none, use the neighboring supported line.
- Commit `package-lock.json`. Run `npm audit` in CI and every night. Deploy critical `next` and `react` patches the same day.
- Before adding a package, check the exact name (typosquatting), maintainer, and download history. Prefer a few lines of your own code over a small package.
- Create `.npmrc` in the project root:
  ```ini
  # Most npm malware runs in install scripts, and is usually found within days
  ignore-scripts=true
  min-release-age=7
  ```
  For an urgent security patch that is newer than 7 days, run `npm install <package>@<version> --min-release-age=0` after reading its advisory.

---

## 3. Directory Layout & Architecture Rules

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

---

## 4. The 9 Invariable Frontend Engineering Standards

Every production frontend application must strictly comply with these nine standards:

### Standard 1: Design Tokens & Semantic Theming
- Styling strictly uses **Tailwind CSS v4 `@theme inline`** CSS variables.
- **Never use hardcoded arbitrary hex codes** (e.g. `text-[#3b82f6]`). Always utilize semantic tokens:
  - `bg-background`: Canvas background
  - `bg-card`, `text-card-foreground`, `border-border`: Surface cards and panels
  - `text-primary`, `bg-primary`: Primary brand action colors
  - `bg-muted`, `text-muted-foreground`: Secondary or disabled elements
  - `bg-surface`, `hover:bg-surface-hover`: Interactive list items and table rows
- Support both **Obsidian Dark Mode** (`#0b0d11`, `#13161f`) and **Clean Light Mode** (`#f0f2f5`, `#ffffff`) without hardcoded theme values.
- Define every token used by a class (including `card-border` and `surface-hover`) in `globals.css`. Tailwind silently drops classes for undefined tokens.

### Standard 2: Numeric, Currency & Financial Formatting
- Applications displaying usage, metrics, or financial data must protect precision:
  ```typescript
  // Formats dollar amounts supporting standard cents ($12.50) and micro-costs ($0.000048)
  export function formatCurrency(amount: number | null | undefined): string {
    const val = Number(amount) || 0;
    const abs = Math.abs(val);
    const sign = val < 0 ? "-" : "";
    if (abs === 0) return "$0.00";
    if (abs < 0.000001) return `${sign}<$0.000001`;
    // Micro-costs keep up to 6 decimals; everything else shows cents
    const digits = abs < 0.01 ? 6 : 2;
    return sign + new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(abs);
  }

  // Compact number formatting for large counters (1,250,000 -> 1.25M)
  export function formatCompactNumber(num: number): string {
    return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(num);
  }
  ```
- Formatting is for display only. The server calculates all totals, prices, and balances.
- Never display raw unformatted float numbers in the UI.

### Standard 3: Clean Resource & Label Sanitization
- Upstream backend resources often carry technical prefixes or identifiers (`vendor:resource-v1`).
- **Never expose raw internal prefix strings to end users in UI headers, cards, or titles.**
- Always sanitize technical identifiers using helper utilities before presenting to users:
  ```typescript
  export function cleanResourceName(name: string | null | undefined): string {
    if (!name) return "";
    return name.includes(":") ? name.split(":").pop() || name : name;
  }
  ```

### Standard 4: Token Handling & `authFetch`
- **Never store tokens in `localStorage` or `sessionStorage`.** Any injected script can read them and keep using the account from elsewhere.
- The short-lived **access token** lives only in a module variable in memory. The **refresh token** is an `HttpOnly; Secure; SameSite=Strict` cookie that JavaScript cannot read (session contract in the `backend-engineering` skill, Standard 5). A page reload gets a new access token from `/api/v1/auth/refresh`.
- All authenticated REST and streaming calls go through `authFetch()`. It accepts only same-origin `/api/` paths, so the token cannot be sent to another host.

  File: `src/lib/auth-fetch.ts`
  ```typescript
  let accessToken: string | null = null;
  let version = 0; // Changes at every login and logout
  let refreshing: Promise<boolean> | null = null;

  export function setAccessToken(token: string | null): void {
    accessToken = token;
    version += 1;
  }

  async function requestNewToken(): Promise<boolean> {
    const startedAt = version;
    try {
      const res = await fetch("/api/v1/auth/refresh", { method: "POST", credentials: "same-origin" });
      const token = res.ok ? ((await res.json()) as { access_token: string }).access_token : null;
      // The user logged out or in while this request was running: its result is outdated
      if (version !== startedAt) return accessToken !== null;
      accessToken = token;
      return token !== null;
    } catch {
      return false;
    }
  }

  // Parallel requests share one refresh, because the refresh token is single-use
  function refreshAccessToken(): Promise<boolean> {
    refreshing ??= requestNewToken().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  export async function logout(): Promise<void> {
    setAccessToken(null);
    try {
      const res = await fetch("/api/v1/auth/logout", { method: "POST", credentials: "same-origin" });
      if (!res.ok) throw new Error("Logout failed. Please try again.");
    } finally {
      setAccessToken(null); // Another request may have refreshed the token in the meantime
    }
  }

  export async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
    if (!path.startsWith("/api/")) throw new Error("authFetch only accepts same-origin /api/ paths.");

    const send = () => {
      const headers = new Headers(init.headers);
      if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
      return fetch(path, { ...init, headers, credentials: "same-origin" });
    };

    if (!accessToken) await refreshAccessToken();
    const res = await send();
    if (res.status !== 401 || !(await refreshAccessToken())) return res;
    return send();
  }
  ```
- Sign in and sign out through `startSession()` and `endSession()` (Recipe 5). They clear cached data and keep other tabs in step.
- **WebSockets**: send the access token as the first message, never in the URL. When the server closes the connection, get a new token and reconnect with increasing delays.
- Encode every dynamic path segment: `` authFetch(`/api/v1/resources/${encodeURIComponent(id)}`) ``.
- **Never send spoofable client identity headers like `X-User-Id` from client code.** Identity must be derived from cryptographically verified tokens on the server.

### Standard 5: Extended Connection & Proxy Timeouts
- Modern applications performing background operations, long data exports, or streaming completions can take several minutes.
- In development, `next.config.ts` proxies `/api` to the backend. Set `experimental: { proxyTimeout: 600_000 }` there, because the default closes connections after 30 seconds. In Docker, Nginx routes `/api/` directly to the backend.
- **`npm run dev` without Docker** needs the running local stack, because the API has no port of its own. Its variable `API_INTERNAL_URL=http://localhost:4310` (the local Nginx) is in the one `.env` of the project root, and in `.env.example`. Next.js does not read a file outside its own folder, so pass on only this variable in `package.json`:
  ```json
  "dev": "API_INTERNAL_URL=$(grep '^API_INTERNAL_URL=' ../.env | cut -d= -f2-) next dev"
  ```
  Add `http://localhost:3000` to `ALLOWED_ORIGINS` on the development machine. Without it the session refresh answers `403`. Use Chrome or Firefox for local work: Safari does not store `Secure` cookies from `http://localhost`, so every reload signs the user out.
- **Never create `.env.local`, `.env.production`, or `frontend/.env`.** All variables are in the one `.env` (`docker-engineering` skill, Standard 1). If the Next.js app is the project root itself, it reads that `.env` without help.
- In reverse proxy configs (Nginx), disable buffering and extend the read timeout for streaming endpoints only:
  ```nginx
  proxy_buffering off;
  proxy_read_timeout 600s;
  ```
- `X-Accel-Buffering: no` is a **response** header set by the backend. Setting it with `proxy_set_header` has no effect.
- Every stream or long request can be cancelled with an `AbortController`. For work longer than a few minutes, use a background job with a status endpoint.

### Standard 6: Strict Accessibility & Screen Reader Alternatives (WCAG 2.2 AA)
All UI components must be fully accessible:
1. **Charts & Visualizations**: Every SVG, canvas, or complex graphical chart must be marked `aria-hidden="true"` and paired with a visually hidden semantic HTML `<table className="sr-only">`:
   ```tsx
   <div aria-hidden="true">
     <DataSplineChart data={chartData} />
   </div>

   <table className="sr-only">
     <caption>Monthly Activity Summary</caption>
     <thead>
       <tr><th scope="col">Date</th><th scope="col">Units</th><th scope="col">Cost</th></tr>
     </thead>
     <tbody>
       {chartData.map(row => (
         <tr key={row.date}><td>{row.date}</td><td>{row.units}</td><td>{row.cost}</td></tr>
       ))}
     </tbody>
   </table>
   ```
2. **Modal Dialogs**: Modals must declare `role="dialog"`, `aria-modal="true"`, `aria-labelledby="dialog-title"`, contain a focus trap, return focus on close, and dismiss on the `Escape` key. The native `<dialog>` element with `showModal()` provides all of this except the label (Recipe 3).
3. **Custom Switches**: Custom toggle components must declare `role="switch"`, `aria-checked={checked}`, and handle `Space` and `Enter` key presses.
4. **Skip Navigation**: The root layout must include `<a href="#main-content" className="sr-only focus:not-sr-only ...">Skip to main content</a>` targeting `<main id="main-content" tabIndex={-1}>`.
5. **Reduced Motion**: Respect user preferences for reduced motion (`motion-reduce:transition-none`).

### Standard 7: Clean Separation of Client vs Server State
- **Client State**: Ephemeral UI toggles, active tabs, modal visibility, and user preferences belong in **Zustand stores**.
- **Server State**: Remote data, cache invalidation, pagination, and optimistic updates belong in **TanStack React Query**.
- Never copy server data into a Zustand store.
- **Server Components** are the default for pages, layouts, and public content. Add `"use client"` only to the smallest component that needs state, effects, or browser APIs.
- **Private data loads in the browser** through `authFetch` and React Query. The access token exists only there, and the refresh cookie is limited to `/api/v1/auth`, so Server Components cannot read it.
- **Never cache private data on the server.** Do not use `"use cache"` or `fetch` caching for anything that depends on the user.
- Modules with server secrets start with `import "server-only"`. The build then fails if a client component imports them.
- **Server Actions are public HTTP endpoints.** This architecture uses the backend API instead. If you add one, it must check authentication and ownership, and validate its input with Zod.
- Everything passed from a Server Component to a client component is visible in the browser. Pass only the fields the component shows.
- **Validate API responses with Zod** where they enter the application (Recipe 2). Generate the TypeScript types from the running local stack. The API port is not open, so read the schema inside the container:
  ```bash
  docker compose exec -T acme-api python -c "import json; from app.main import app; print(json.dumps(app.openapi()))" > openapi.json
  npx openapi-typescript openapi.json -o src/types/api.ts
  ```
- The React Compiler (`reactCompiler: true`) is optional. With it, do not add `useMemo` or `useCallback` by hand.
- On signout, or when a session refresh fails, call `setAccessToken(null)`, reset the client stores, **and call `queryClient.clear()`** (Recipe 5). Otherwise the next user on the same browser sees cached data from the previous one.

### Standard 8: Production Standalone Containerization & Browser-Only API Isolation
- **Next.js Standalone Configuration (`next.config.ts`)**:
  ```typescript
  import type { NextConfig } from "next";

  const securityHeaders = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // Allow microphone=(self) or camera=(self) only if the app uses them
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    // Content-Security-Policy is set per request in src/proxy.ts
  ];

  const nextConfig: NextConfig = {
    output: "standalone",
    poweredByHeader: false,
    experimental: {
      proxyTimeout: 600_000,
    },
    async headers() {
      return [{ source: "/:path*", headers: securityHeaders }];
    },
    async rewrites() {
      // Development only. Rewrites are fixed at build time, and Nginx routes /api/ in production.
      if (process.env.NODE_ENV !== "development") return [];
      const apiTarget = process.env.API_INTERNAL_URL;
      if (!apiTarget) throw new Error("API_INTERNAL_URL is required in development.");
      return [{ source: "/api/:path*", destination: `${apiTarget}/api/:path*` }];
    },
  };

  export default nextConfig;
  ```
- **Content Security Policy** (`src/proxy.ts`). Next.js reads the nonce from the request header and adds it to its own scripts:
  ```typescript
  import { NextResponse, type NextRequest } from "next/server";

  export function proxy(request: NextRequest) {
    const nonce = btoa(crypto.randomUUID());
    const isDev = process.env.NODE_ENV === "development";
    const csp = [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'", // UI libraries set inline styles
      "img-src 'self' blob: data:",
      "font-src 'self'",
      "connect-src 'self'", // Add exact hosts for analytics or error tracking
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; ");

    const headers = new Headers(request.headers);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", csp);
    const response = NextResponse.next({ request: { headers } });
    response.headers.set("Content-Security-Policy", csp);
    return response;
  }

  export const config = {
    // "api/" and "health$" are exact: a page such as /healthcare must still get the policy
    matcher: ["/((?!api/|health$|_next/static|_next/image|favicon\\.ico$).*)"],
  };
  ```
  - A nonce needs a new HTML page per request. Call `await connection()` (from `next/server`) in the root layout. Without it, prerendered pages have no nonce and their scripts are blocked.
  - Give the nonce to components that add their own script, such as `next-themes`: `(await headers()).get("x-nonce")`.
  - On an existing site, start with the `Content-Security-Policy-Report-Only` header and check the reports first.
- **Container health route** (`src/app/health/route.ts`):
  ```typescript
  export const dynamic = "force-dynamic";

  export function GET() {
    return Response.json({ status: "ok" });
  }
  ```
- **Dynamic Imports for Browser-Only WebRTC, Audio & WebSocket APIs**:
  - External SDKs that touch `window`, `navigator.mediaDevices`, `AudioContext`, or WebSockets (e.g. `@elevenlabs/client`) must NEVER be imported top-level in server-rendered modules.
  - Dynamically import them at runtime inside user action handlers:
    ```typescript
    // ✅ CORRECT: Browser-safe dynamic import inside click / start handler
    const { Conversation } = await import("@elevenlabs/client");
    const conversation = await Conversation.startSession({ ... });
    ```
  - Alternatively, render the component via `next/dynamic` with `{ ssr: false }`. This guarantees clean static analysis during container Docker compilation (`npm run build`).
- Build production images using multi-stage Dockerfiles running as an unprivileged user (`USER nextjs`, `uid 1001:gid 1001`).

### Standard 9: Browser Security Rules
- **`NEXT_PUBLIC_*` variables are public.** They are compiled into the JavaScript bundle. Never put a secret in one. Next.js needs them at build time, when `.env` is not available, so write each one in the builder stage of `frontend/Dockerfile` and not in `.env` or Compose. A value that is the same everywhere is simply a constant in the code.
- **Never pass untrusted content to `dangerouslySetInnerHTML`.** If HTML must be rendered, sanitize it with DOMPurify first.
- **Validate URLs from users or the API** before using them in `href` or `src`: allow only `https:`, `http:`, and `mailto:`. This blocks `javascript:` links.
- **Validate redirect targets** such as `?next=`. Resolve with `new URL(next, location.origin)` and require the same `origin`.
- **UI checks are not authorization.** Hidden buttons, layouts, and `proxy.ts` / `middleware.ts` are only for user experience. The backend checks every request, and Server Actions and route handlers must each check authentication themselves.
- **`postMessage`**: check `event.origin` against an exact list before reading `event.data`, and never send with the target `"*"`.
- **Third-party scripts** run with full access to the page. Avoid them, or load a fixed version with an `integrity` hash.
- **AI output is untrusted.** Render model Markdown without raw HTML, and do not load images from URLs in the answer automatically, because those URLs can carry private data out.
- Restrict `images.remotePatterns` to exact hosts. Leave `dangerouslyAllowSVG` off.
- Do not serve production source maps publicly. Upload them to the error tracker instead.
- Report client errors to a tracker (for example Sentry) with tokens and personal data removed.

---

## 5. Implementation Recipes & Best Practices

### Recipe 1: Building a Standard Dashboard Section with Header & Cards

File: `src/components/dashboard/OverviewSection.tsx`

```tsx
"use client";

import React from "react";
import { TrendingUp, Users, DollarSign, Activity } from "lucide-react";
import { formatCurrency, formatCompactNumber } from "@/lib/utils";

interface MetricCardProps {
  label: string;
  value: string;
  change: string;
  icon: React.ComponentType<{ className?: string }>;
}

function MetricCard({ label, value, change, icon: Icon }: MetricCardProps) {
  return (
    <div className="rounded-2xl border border-card-border bg-card p-5 shadow-xs transition-all duration-200 hover:border-border">
      <div className="flex items-center justify-between text-muted-foreground">
        <span className="text-xs font-medium">{label}</span>
        <Icon className="h-4 w-4 text-primary" />
      </div>
      <div className="mt-3 text-2xl font-bold font-mono text-foreground">{value}</div>
      <div className="mt-1 flex items-center gap-1 text-xs text-primary">
        <TrendingUp className="h-3 w-3" />
        <span>{change} vs last month</span>
      </div>
    </div>
  );
}

export function OverviewSection() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          System Overview
        </h1>
        <p className="text-xs text-muted-foreground sm:text-sm">
          Real-time metrics, operational performance, and resource throughput.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Total Revenue" value={formatCurrency(24580.50)} change="+14.2%" icon={DollarSign} />
        <MetricCard label="Active Users" value={formatCompactNumber(12540)} change="+8.1%" icon={Users} />
        <MetricCard label="Throughput" value="99.98%" change="+0.02%" icon={Activity} />
      </div>
    </div>
  );
}
```

---

### Recipe 2: Server Data with React Query, UI State with Zustand

```typescript
// 1. src/hooks/useResources.ts - Server state
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { authFetch } from "@/lib/auth-fetch";
import { ApiError } from "@/lib/session";

// Checked at runtime. Field names match the backend schema (snake_case).
const resourceSchema = z.object({
  id: z.string(),
  title: z.string(),
  content: z.string(),
  status: z.enum(["active", "paused", "archived"]),
  created_at: z.iso.datetime({ offset: true }),
  updated_at: z.iso.datetime({ offset: true }),
});
export type ResourceItem = z.infer<typeof resourceSchema>;

const resourcesKey = ["resources"] as const;

async function ensureOk(res: Response, message: string): Promise<Response> {
  if (!res.ok) throw new ApiError(message, res.status);
  return res;
}

export function useResources() {
  return useQuery({
    queryKey: resourcesKey,
    queryFn: async ({ signal }): Promise<ResourceItem[]> => {
      const res = await authFetch("/api/v1/resources", { signal });
      const body: unknown = await (await ensureOk(res, "Failed to load resources.")).json();
      return z.array(resourceSchema).parse(body);
    },
  });
}

export function useCreateResource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: Pick<ResourceItem, "title" | "content">): Promise<ResourceItem> => {
      const res = await authFetch("/api/v1/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const body: unknown = await (await ensureOk(res, "Failed to create resource.")).json();
      return resourceSchema.parse(body);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: resourcesKey }),
  });
}

export function useDeleteResource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const res = await authFetch(`/api/v1/resources/${encodeURIComponent(id)}`, { method: "DELETE" });
      await ensureOk(res, "Failed to delete resource.");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: resourcesKey }),
  });
}


// 2. src/store/useResourceUiStore.ts - Client state only
import { create } from "zustand";

interface ResourceUiState {
  selectedId: string | null;
  isCreateOpen: boolean;
  select: (id: string | null) => void;
  setCreateOpen: (open: boolean) => void;
  reset: () => void;
}

const initialState = { selectedId: null, isCreateOpen: false };

export const useResourceUiStore = create<ResourceUiState>((set) => ({
  ...initialState,
  select: (selectedId) => set({ selectedId }),
  setCreateOpen: (isCreateOpen) => set({ isCreateOpen }),
  reset: () => set(initialState),
}));
```

---

### Recipe 3: Accessible Modal Dialog Component (WCAG 2.2 AA)

File: `src/components/shared/AccessibleModal.tsx`

```tsx
"use client";

import React, { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";

interface AccessibleModalProps {
  isOpen: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
}

// showModal() provides the dialog role, aria-modal, focus containment, focus return, and an inert background
export function AccessibleModal({
  isOpen,
  title,
  description,
  onClose,
  children,
}: AccessibleModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [isOpen]);

  // Keep <dialog> mounted: the browser cannot return focus if the element is removed before close()
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className="m-auto w-full max-w-lg rounded-2xl border border-card-border bg-card p-0 shadow-2xl backdrop:bg-black/60"
      onCancel={(e) => {
        e.preventDefault(); // Escape: let the parent state close the dialog
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // Click on the backdrop
      }}
    >
      {isOpen && (
        <div className="p-6">
          <div className="flex items-center justify-between">
            <h2 id={titleId} className="text-base font-bold text-foreground">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-muted-foreground hover:bg-surface hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              aria-label="Close dialog"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {description && (
            <p id={descriptionId} className="mt-2 text-xs text-muted-foreground sm:text-sm">
              {description}
            </p>
          )}

          <div className="mt-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}
```

---

### Recipe 4: Real-Time Server-Sent Events (SSE) Streaming Hook

File: `src/hooks/useEventStream.ts`

```typescript
import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";

interface StreamEvent {
  chunk?: string;
  error?: string;
}

export function useEventStream() {
  const [streamContent, setStreamContent] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const stopStream = useCallback(() => controllerRef.current?.abort(), []);

  // Leaving the page cancels the request, so the server stops working too
  useEffect(() => stopStream, [stopStream]);

  const startStream = useCallback(async (endpoint: string, payload: unknown) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setIsStreaming(true);
    setStreamContent("");
    setError(null);

    try {
      const response = await authFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        throw new Error(`Streaming failed with status: ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        // The server always ends with [DONE], so an earlier end means lost data
        if (done) throw new Error("Stream ended unexpectedly.");

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? ""; // Keep the incomplete last line for the next read

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue; // Skips blank lines and ": ping"
          const data = line.slice(6).trim();
          if (data === "[DONE]") {
            await reader.cancel();
            return;
          }
          const event = JSON.parse(data) as StreamEvent;
          if (event.error) throw new Error(event.error);
          if (event.chunk) setStreamContent((prev) => prev + event.chunk);
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "Stream interrupted.");
      }
    } finally {
      // A newer stream may have replaced this one
      if (controllerRef.current === controller) setIsStreaming(false);
    }
  }, []);

  return { streamContent, isStreaming, error, startStream, stopStream };
}
```

---

### Recipe 5: Session Start, Session End & Query Client

File: `src/lib/session.ts`

```typescript
import { QueryCache, QueryClient } from "@tanstack/react-query";
import { logout, setAccessToken } from "@/lib/auth-fetch";
import { useResourceUiStore } from "@/store/useResourceUiStore";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(`${message} (${status})`);
  }
}

const SIGN_IN = "/auth/signin";

export const queryClient = new QueryClient({
  // authFetch already tried a refresh, so a 401 that arrives here means that the session is over
  queryCache: new QueryCache({ onError: (error) => isSignedOut(error) && leave() }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // A 4xx answer does not change when the request is repeated
      retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500),
    },
  },
});

function isSignedOut(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

// Every store that holds data of the user is reset here
function clearUserData(): void {
  setAccessToken(null);
  queryClient.clear();
  useResourceUiStore.getState().reset();
}

function leave(): void {
  clearUserData();
  // A full page load on purpose: it also removes data that components still hold
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  if (window.location.pathname !== SIGN_IN) window.location.assign(SIGN_IN);
}

// The refresh cookie belongs to all tabs. If one tab changes the user, the others must not keep the old data.
const channel = typeof window === "undefined" ? null : new BroadcastChannel("session");
channel?.addEventListener("message", () => {
  clearUserData();
  window.location.reload();
});

export function startSession(accessToken: string): void {
  clearUserData();
  setAccessToken(accessToken);
  channel?.postMessage("changed");
}

export async function endSession(): Promise<void> {
  await logout(); // Throws if the server did not end the session. Show the error and let the user try again.
  channel?.postMessage("changed");
  leave();
}
```

File: `src/components/providers/QueryProvider.tsx`

```tsx
"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/session";

// One shared client is safe here only because private data is never loaded on the server (Standard 7)
export function QueryProvider({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
```

- The sign-in page calls `/api/v1/auth/login` with `fetch`, then `startSession(access_token)`. If the answer is `401` with `code_required`, ask for the 2FA code and send the same request with `code`.
- Mutations that receive a `401` show their error. The next query then ends the session.

---

## 6. Developer & Testing Runbook

```bash
# Run local development server
npm run dev

# Execute ESLint validation (script: "eslint ."; Next.js 16 removed `next lint`, and `next build` no longer lints)
npm run lint

# Validate TypeScript types
npx tsc --noEmit

# Unit and component tests, then end-to-end and accessibility tests
npx vitest run
npx playwright test

# Check all dependencies for known vulnerabilities
npm audit

# Validate TypeScript types and production standalone build
npm run build
```

---

## 7. AI Agent Pre-Commit Verification Checklist

Before completing any frontend code modification or submitting a PR, the AI agent must verify:

- [ ] **Semantic Theming**: Uses Tailwind CSS v4 design tokens (`bg-background`, `bg-card`, `text-primary`, `border-border`) without arbitrary hardcoded hex strings.
- [ ] **Numeric Precision**: Currency and usage metrics pass through `formatCurrency()` or `formatCompactNumber()` to protect precision.
- [ ] **Accessibility (Charts)**: All visual charts have an accompanying `<table className="sr-only">` and the visual container has `aria-hidden="true"`.
- [ ] **Accessibility (Modals)**: Modals declare `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, and dismiss on `Escape`.
- [ ] **Skip Navigation**: Dashboard layout retains `<a href="#main-content">Skip to main content</a>`.
- [ ] **Auth Token Handling**: REST calls use `authFetch()`; no token is written to `localStorage` or `sessionStorage`; no spoofed client headers like `X-User-Id` are attached.
- [ ] **Session Cleanup**: Sign-in and sign-out use `startSession()` and `endSession()`. Every store with user data is reset in `clearUserData()`.
- [ ] **No Public Secrets**: No secret is in a `NEXT_PUBLIC_*` variable or in client code.
- [ ] **One Env File**: The frontend has no env file of its own. Every variable that the code reads is in the `.env` and `.env.example` of the project root, except `NODE_ENV`, `CI`, and `NEXT_PUBLIC_*`.
- [ ] **Untrusted Content**: HTML is sanitized. User-supplied links and redirect targets are validated.
- [ ] **Security Headers**: `next.config.ts` sends the headers from Standard 8, and `src/proxy.ts` sends the nonce-based CSP. The browser console shows no CSP errors.
- [ ] **Validated Responses**: API responses pass through a Zod schema.
- [ ] **Server Boundary**: No private data is cached on the server, and modules with secrets import `server-only`.
- [ ] **Versions Are Supported & Clean**: Every version follows the Version Policy, and `npm audit` reports 0 vulnerabilities.
- [ ] **Tests Pass**: Unit, end-to-end, and accessibility tests pass (`references/testing.md`).
- [ ] **Proxy Timeout Guard**: Streaming endpoints have `proxy_read_timeout 600s` in Nginx and `proxyTimeout: 600_000` for development.
- [ ] **Browser-Only API Isolation**: WebRTC, WebSocket, and AudioContext SDKs are loaded via runtime dynamic imports or `ssr: false`.
- [ ] **Type-Safe Code**: All components strictly declare TypeScript props and interfaces without `any` regressions.
- [ ] **Build Validation**: `npm run build` succeeds cleanly without compilation or type errors.

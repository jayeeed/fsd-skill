# The 9 Frontend Engineering Standards

## Standard 1: Design Tokens & Semantic Theming
- Styling strictly uses **Tailwind CSS v4 `@theme inline`** CSS variables.
- **Never use hardcoded arbitrary hex codes** (e.g. `text-[#3b82f6]`). Always utilize semantic tokens:
  - `bg-background`: Canvas background
  - `bg-card`, `text-card-foreground`, `border-border`: Surface cards and panels
  - `text-primary`, `bg-primary`: Primary brand action colors
  - `bg-muted`, `text-muted-foreground`: Secondary or disabled elements
  - `bg-surface`, `hover:bg-surface-hover`: Interactive list items and table rows
- Support both **Obsidian Dark Mode** (`#0b0d11`, `#13161f`) and **Clean Light Mode** (`#f0f2f5`, `#ffffff`) without hardcoded theme values.
- Define every token used by a class (including `card-border` and `surface-hover`) in `globals.css`. Tailwind silently drops classes for undefined tokens.

---

## Standard 2: Numeric, Currency & Financial Formatting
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

---

## Standard 3: Clean Resource & Label Sanitization
- Upstream backend resources often carry technical prefixes or identifiers (`vendor:resource-v1`).
- **Never expose raw internal prefix strings to end users in UI headers, cards, or titles.**
- Always sanitize technical identifiers using helper utilities before presenting to users:
  ```typescript
  export function cleanResourceName(name: string | null | undefined): string {
    if (!name) return "";
    return name.includes(":") ? name.split(":").pop() || name : name;
  }
  ```

---

## Standard 4: Token Handling & `authFetch`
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

---

## Standard 5: Extended Connection & Proxy Timeouts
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

---

## Standard 6: Strict Accessibility & Screen Reader Alternatives (WCAG 2.2 AA)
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

---

## Standard 7: Clean Separation of Client vs Server State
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

---

## Standard 8: Production Standalone Containerization & Browser-Only API Isolation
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

---

## Standard 9: Browser Security Rules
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

# Frontend Testing

| Level | Tool | Test |
| :--- | :--- | :--- |
| Unit | Vitest | Formatters, Zod schemas, `authFetch`, stores |
| Component | Vitest + Testing Library | What the user sees and does, found by role and label |
| End-to-end | Playwright | Login, logout, payment, and the main workflow in a real browser |
| Accessibility | axe with Playwright | WCAG rules on every important page |

```bash
npm install -D vitest jsdom @vitejs/plugin-react @testing-library/react @playwright/test @axe-core/playwright
npx playwright install chromium
```

File: `vitest.config.mts`

```typescript
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // globals: Testing Library uses the global afterEach to remove the page of the previous test
  test: { globals: true, environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"], restoreMocks: true, unstubGlobals: true },
});
```

File: `src/lib/auth-fetch.test.ts`

```typescript
import { beforeEach, expect, test, vi } from "vitest";
import { authFetch, logout, setAccessToken } from "./auth-fetch";

const sentTokens: (string | null)[] = [];
let refreshCount = 0;
let sessionEnded = false;

beforeEach(() => {
  sentTokens.length = 0;
  refreshCount = 0;
  sessionEnded = false;
  setAccessToken(null);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/refresh")) {
      refreshCount += 1;
      const allowed = !sessionEnded;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return allowed ? Response.json({ access_token: "new" }) : new Response(null, { status: 401 });
    }
    if (url.endsWith("/logout")) {
      await new Promise((resolve) => setTimeout(resolve, 40));
      sessionEnded = true;
      return new Response(null, { status: 204 });
    }
    const token = new Headers(init.headers).get("Authorization");
    sentTokens.push(token);
    return new Response(null, { status: token === "Bearer new" ? 200 : 401 });
  });
});

test("parallel requests share one refresh", async () => {
  const responses = await Promise.all([authFetch("/api/a"), authFetch("/api/b"), authFetch("/api/c")]);
  expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
  expect(refreshCount).toBe(1);
});

test("no token survives a logout, whenever the refresh happens", async () => {
  const before = authFetch("/api/a"); // Its refresh is running when the logout starts
  const ending = logout();
  const during = authFetch("/api/b"); // Starts while the logout is running
  await Promise.all([before, during, ending]);
  sentTokens.length = 0;
  await authFetch("/api/c");
  expect(sentTokens.filter(Boolean)).toEqual([]);
});

test("the token is never sent to another host", async () => {
  await expect(authFetch("https://evil.example/api/")).rejects.toThrow();
  await expect(authFetch("//evil.example/api/")).rejects.toThrow();
});
```

File: `playwright.config.ts`

```typescript
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  use: { baseURL: "http://localhost:4310", trace: "on-first-retry" },
});
```

File: `e2e/home.spec.ts`

```typescript
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("home page has no script errors, CSP violations, or accessibility problems", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) problems.push(message.text());
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations).toEqual([]);
  expect(problems).toEqual([]);
});
```

Run end-to-end tests against the full Compose stack with test data, never against production. axe finds only part of all accessibility problems, so also test the main workflow with the keyboard and a screen reader.

---

## Developer & Testing Runbook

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

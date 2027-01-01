# Data, Streaming & Session Recipes

## Recipe 2: Server Data with React Query, UI State with Zustand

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

## Recipe 4: Real-Time Server-Sent Events (SSE) Streaming Hook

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

## Recipe 5: Session Start, Session End & Query Client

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

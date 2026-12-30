import { lazy } from "react";
import {
  createBrowserHistory,
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
} from "@tanstack/react-router";
import type { PortalMode, PortalPage } from "./types";

const CHUNK_RELOAD_KEY = "hansonhub.portal.chunk_reload_at";
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

/**
 * Attempt a single guarded page reload when a stale hashed JS chunk 404s after a
 * Portal deployment or dev rebuild, preventing a blank white screen on route switch.
 * Returns true if a reload was initiated.
 */
export function attemptChunkReloadOnce(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.sessionStorage.getItem(CHUNK_RELOAD_KEY);
    const last = raw ? Number(raw) : 0;
    if (Number.isFinite(last) && Date.now() - last < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    // Storage may be unavailable in private browsing; avoid blind reload loops.
    return false;
  }
  window.location.reload();
  return true;
}

export function isChunkLoadError(err: unknown): boolean {
  const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? "");
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Unable to preload CSS/i.test(
    message
  );
}

/**
 * Listen to Vite's `vite:preloadError` event so stale hashed module/CSS preloads
 * transparently refresh into the latest Portal bundle instead of crashing the tree.
 */
export function installChunkReloadGuard(): () => void {
  if (typeof window === "undefined") return () => {};
  const onPreloadError = (event: Event) => {
    if (attemptChunkReloadOnce()) {
      event.preventDefault();
    }
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  return () => window.removeEventListener("vite:preloadError", onPreloadError);
}

export function withChunkReload<T>(loader: () => Promise<T>): () => Promise<T> {
  return () =>
    loader().catch((err: unknown) => {
      if (isChunkLoadError(err) && attemptChunkReloadOnce()) {
        // Hold Suspense cleanly while the browser navigates to the fresh index.html.
        return new Promise<never>(() => {});
      }
      throw err;
    });
}

// Lazy-loaded secondary route views: code-split in cloud builds, inlined in guest CLI single-file builds.
export const LazyUsageBillingView = lazy(
  withChunkReload(() =>
    import("./views/UsageBillingView").then((m) => ({ default: m.UsageBillingView }))
  )
);
export const LazyDataPrivacyView = lazy(
  withChunkReload(() =>
    import("./views/DataPrivacyView").then((m) => ({ default: m.DataPrivacyView }))
  )
);
export const LazyAccountView = lazy(
  withChunkReload(() =>
    import("./views/AccountView").then((m) => ({ default: m.AccountView }))
  )
);
export const LazyOAuthConsentView = lazy(
  withChunkReload(() =>
    import("./views/OAuthConsentView").then((m) => ({ default: m.OAuthConsentView }))
  )
);
export const LazyDevicePairView = lazy(
  withChunkReload(() =>
    import("./views/DevicePairView").then((m) => ({ default: m.DevicePairView }))
  )
);

export interface PortalSearchParams {
  focus?: string;
  client?: string;
  profile?: string;
  takeover?: string;
  code?: string;
  client_id?: string;
  redirect_uri?: string;
  scope?: string;
  state?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  response_type?: string;
  previous_token?: string;
  env?: string;
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const val = record[key];
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function validatePortalSearch(raw: Record<string, unknown>): PortalSearchParams {
  return {
    focus: readOptionalString(raw, "focus"),
    client: readOptionalString(raw, "client"),
    profile: readOptionalString(raw, "profile"),
    takeover: readOptionalString(raw, "takeover"),
    code: readOptionalString(raw, "code"),
    client_id: readOptionalString(raw, "client_id"),
    redirect_uri: readOptionalString(raw, "redirect_uri"),
    scope: readOptionalString(raw, "scope"),
    state: readOptionalString(raw, "state"),
    code_challenge: readOptionalString(raw, "code_challenge"),
    code_challenge_method: readOptionalString(raw, "code_challenge_method"),
    response_type: readOptionalString(raw, "response_type"),
    previous_token: readOptionalString(raw, "previous_token"),
    env: readOptionalString(raw, "env"),
  };
}

export function detectCloudBasepath(pathname?: string): string {
  const current =
    pathname ?? (typeof window !== "undefined" ? window.location.pathname : "/");
  if (current === "/portal" || current.startsWith("/portal/")) {
    return "/portal";
  }
  return "/";
}

export function pageToRoutePath(page: PortalPage): string {
  switch (page) {
    case "workspace":
      return "/workspace";
    case "billing":
      return "/billing";
    case "privacy":
      return "/privacy";
    case "account":
      return "/account";
    case "oauth":
      return "/oauth";
    case "pair":
      return "/pair";
  }
}

export function routePathToPage(pathname: string): PortalPage {
  const clean = pathname.replace(/\/+$/, "").toLowerCase();
  if (clean.endsWith("/billing")) return "billing";
  if (clean.endsWith("/privacy")) return "privacy";
  if (clean.endsWith("/account")) return "account";
  if (clean.endsWith("/oauth")) return "oauth";
  if (clean.endsWith("/pair")) return "pair";
  return "workspace";
}

function EmptyRouteOutlet() {
  return null;
}

export function createPortalRouter(mode: PortalMode) {
  const rootRoute = createRootRoute({
    validateSearch: validatePortalSearch,
    component: Outlet,
  });

  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: EmptyRouteOutlet,
  });

  const workspaceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/workspace",
    component: EmptyRouteOutlet,
  });

  const billingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/billing",
    component: EmptyRouteOutlet,
  });

  const privacyRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/privacy",
    component: EmptyRouteOutlet,
  });

  const accountRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/account",
    component: EmptyRouteOutlet,
  });

  const oauthRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/oauth",
    component: EmptyRouteOutlet,
  });

  const pairRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/pair",
    component: EmptyRouteOutlet,
  });

  const routeTree = rootRoute.addChildren([
    indexRoute,
    workspaceRoute,
    billingRoute,
    privacyRoute,
    accountRoute,
    oauthRoute,
    pairRoute,
  ]);

  const history =
    mode === "local" ? createHashHistory() : createBrowserHistory();
  const basepath = mode === "cloud" ? detectCloudBasepath() : "/";

  return createRouter({
    routeTree,
    history,
    basepath,
    defaultPreload: false,
  });
}

export type PortalRouter = ReturnType<typeof createPortalRouter>;

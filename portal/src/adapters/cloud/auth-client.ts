import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { CloudEnvKey } from "../../types";
import { isDevicePairLocation, savePendingAuthReturn } from "../../utils/auth-handoff";
import {
  getFallbackRuntimeConfig,
  isProductionHostname,
  loadRuntimeConfig,
  type RuntimeCloudConfig,
} from "../../utils/runtime-config";
import {
  createSessionStorageAdapter,
  loadStoredSession,
  safeJsonParse,
  saveStoredSession,
  SESSION_PREFIX,
  StaleSessionError,
  toStoredSession,
  type CloudEndpointConfig,
  type StoredSession,
} from "./session";

export interface AuthClientState {
  env: CloudEnvKey;
  explicitEnvOverride: boolean;
  runtimeConfig: RuntimeCloudConfig;
  runtimeConfigLoaded: boolean;
  supabaseClients: Map<string, SupabaseClient>;
  session: StoredSession | null;
  sessionGeneration: number;
  refreshPromises: Map<number, Promise<StoredSession | null>>;
  accountTelemetryEnabled: boolean | null;
  prefillEmail: string | null;
}

export function getOrCreateSupabaseClient(
  state: AuthClientState,
  cfg: CloudEndpointConfig,
  env: CloudEnvKey
): SupabaseClient {
  const cacheKey = `${env}:${cfg.url}`;
  const existing = state.supabaseClients.get(cacheKey);
  if (existing) return existing;
  const pathname = typeof window !== "undefined" ? window.location.pathname : "";
  const search = typeof window !== "undefined" ? window.location.search : "";
  const client = createClient(cfg.url, cfg.publishableKey, {
    auth: {
      flowType: "pkce",
      persistSession: true,
      // CloudSupabaseAdapter owns single-flight token refresh with sessionGeneration fencing;
      // disabling GoTrue's background ticker avoids refresh-token races and stale storage removal.
      autoRefreshToken: false,
      detectSessionInUrl: !isDevicePairLocation(pathname, search),
      storageKey: `${SESSION_PREFIX}${env}`,
      storage: createSessionStorageAdapter(),
    },
    global: {
      fetch: ((input: RequestInfo | URL, init?: RequestInit) =>
        globalThis.fetch(input, init)) as typeof fetch,
    },
  });
  state.supabaseClients.set(cacheKey, client);
  return client;
}

export async function ensureCloudRuntimeConfig(state: AuthClientState): Promise<void> {
  if (state.runtimeConfigLoaded) return;
  const hostname = typeof window !== "undefined" ? window.location.hostname : "hansonhub.dev";
  const loaded = await loadRuntimeConfig({ hostname });
  state.runtimeConfigLoaded = true;
  if (loaded.source === "runtime") {
    if (loaded.env !== state.env && isProductionHostname(hostname)) {
      state.env = loaded.env;
      state.session = loadStoredSession(state.env);
    } else if (
      !state.explicitEnvOverride &&
      (loaded.env === state.env || !isProductionHostname(hostname))
    ) {
      state.env = loaded.env;
      state.session = loadStoredSession(state.env);
    }
    state.runtimeConfig = loaded;
  } else {
    state.runtimeConfig = getFallbackRuntimeConfig(state.env);
  }
}

/* Honor ?switch=1 and ?account=<email> links from the marketing site account picker. */
export function consumeAccountSwitchQueryParams(
  state: AuthClientState,
  onReset: () => void
): void {
  const search = window.location?.search;
  if (!search) return;
  const params = new URLSearchParams(search);
  const hasSwitch = params.get("switch") === "1" || params.get("switch") === "true";
  const requestedAccount = params.get("account")?.trim() || null;
  if (!hasSwitch && !requestedAccount) return;

  if (hasSwitch) {
    onReset();
    state.session = null;
    saveStoredSession(state.env, null);
    state.prefillEmail = requestedAccount;
  } else if (requestedAccount) {
    const currentEmail = state.session?.user?.email?.trim().toLowerCase() ?? null;
    if (state.session && currentEmail !== requestedAccount.toLowerCase()) {
      onReset();
      state.session = null;
      saveStoredSession(state.env, null);
    }
    if (!state.session) state.prefillEmail = requestedAccount;
  }
  params.delete("switch");
  params.delete("account");
  const nextSearch = params.toString();
  const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash || ""}`;
  try {
    window.history?.replaceState?.(null, "", nextUrl);
  } catch {
    // Ignore history restrictions.
  }
}

export async function hydratePkceSessionFromUrl(
  state: AuthClientState,
  getClient: (env: CloudEnvKey) => SupabaseClient
): Promise<void> {
  if (typeof window === "undefined") return;
  if (isDevicePairLocation(window.location.pathname, window.location.search)) return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has("code") && !params.has("error_description")) return;

  const env = state.env;
  const gen = state.sessionGeneration;
  const { data, error } = await getClient(env).auth.getSession();
  if (state.sessionGeneration !== gen) return;
  if (!error && data.session?.access_token) {
    state.sessionGeneration += 1;
    state.refreshPromises.clear();
    state.accountTelemetryEnabled = null;
    state.prefillEmail = null;
    const stored = toStoredSession(data.session);
    state.session = stored;
    saveStoredSession(env, stored);
    try {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash || ""}`);
    } catch {
      // Ignore history restrictions.
    }
  }
}

/* Single-flight refresh per session generation so concurrent 401s rotate once and retired envs never clobber active state. */
export function refreshCloudSessionOnce(
  state: AuthClientState,
  getClient: (env: CloudEnvKey) => SupabaseClient,
  env: CloudEnvKey,
  gen: number,
  refreshToken: string
): Promise<StoredSession | null> {
  const existing = state.refreshPromises.get(gen);
  if (existing) return existing;

  const client = getClient(env);
  const promise = (async (): Promise<StoredSession | null> => {
    try {
      const { data, error } = await client.auth.refreshSession({ refresh_token: refreshToken });
      if (error || !data.session?.access_token) {
        const errStatus =
          typeof (error as { status?: unknown } | null)?.status === "number"
            ? (error as { status: number }).status
            : null;
        const errName =
          typeof (error as { name?: unknown } | null)?.name === "string"
            ? (error as { name: string }).name
            : "";
        const errMsg = typeof error?.message === "string" ? error.message : "";
        const isTransient =
          errName === "AuthRetryableFetchError" ||
          errStatus === 0 ||
          (errStatus !== null && errStatus >= 500) ||
          /failed to fetch|load failed|network|timed? ?out|abort/i.test(errMsg);
        if (
          !isTransient &&
          state.sessionGeneration === gen &&
          state.session?.refresh_token === refreshToken
        ) {
          state.session = null;
          state.accountTelemetryEnabled = null;
          saveStoredSession(env, null);
        }
        return null;
      }
      if (state.sessionGeneration !== gen) return null;
      const refreshed = toStoredSession(data.session);
      if (!refreshed?.access_token) return null;
      const merged: StoredSession = {
        access_token: refreshed.access_token,
        refresh_token: refreshed.refresh_token ?? refreshToken,
        ...(typeof refreshed.expires_at === "number" ? { expires_at: refreshed.expires_at } : {}),
        ...(typeof refreshed.expires_in === "number" ? { expires_in: refreshed.expires_in } : {}),
        ...(typeof refreshed.token_type === "string" ? { token_type: refreshed.token_type } : {}),
        user: refreshed.user ?? state.session?.user,
      };
      state.session = merged;
      saveStoredSession(env, merged);
      return merged;
    } catch {
      return null;
    }
  })().finally(() => {
    if (state.refreshPromises.get(gen) === promise) state.refreshPromises.delete(gen);
  });

  state.refreshPromises.set(gen, promise);
  return promise;
}

export async function supaRequest<T>(
  state: AuthClientState,
  getCfg: (env: CloudEnvKey) => CloudEndpointConfig,
  refreshOnce: (env: CloudEnvKey, gen: number, refreshToken: string) => Promise<StoredSession | null>,
  path: string,
  init?: RequestInit,
  hasRetried = false,
  overrideSession?: StoredSession
): Promise<T> {
  const env = state.env;
  const gen = state.sessionGeneration;
  let session = overrideSession ?? state.session;
  if (!session?.access_token) throw new Error("Sign in required.");
  if (
    !hasRetried &&
    typeof session.expires_at === "number" &&
    session.expires_at * 1000 - Date.now() < 30_000 &&
    session.refresh_token
  ) {
    const refreshed = await refreshOnce(env, gen, session.refresh_token);
    if (state.sessionGeneration !== gen) throw new StaleSessionError();
    if (refreshed?.access_token) session = refreshed;
  }
  const cfg = getCfg(env);
  const reqMethod = (init?.method ?? "GET").toUpperCase();
  const fetchOnce = () =>
    fetch(`${cfg.url}${path}`, {
      signal: AbortSignal.timeout(10_000),
      ...init,
      headers: {
        apikey: cfg.publishableKey,
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
  let res: Response;
  try {
    res = await fetchOnce();
  } catch (firstErr) {
    const online = typeof navigator === "undefined" || navigator.onLine !== false;
    if (
      init?.signal?.aborted ||
      reqMethod !== "GET" ||
      !online ||
      state.sessionGeneration !== gen
    ) {
      throw firstErr;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
    if (state.sessionGeneration !== gen) throw new StaleSessionError();
    res = await fetchOnce();
  }
  if (state.sessionGeneration !== gen) throw new StaleSessionError();
  const text = await res.text();
  if (state.sessionGeneration !== gen) throw new StaleSessionError();
  const data = safeJsonParse(text);
  if (!res.ok) {
    if (res.status === 401) {
      if (!hasRetried) {
        if (
          state.sessionGeneration === gen &&
          state.session?.access_token &&
          state.session.access_token !== session.access_token
        ) {
          return supaRequest<T>(state, getCfg, refreshOnce, path, init, true, state.session);
        }
        if (session.refresh_token) {
          const refreshed = await refreshOnce(env, gen, session.refresh_token);
          if (state.sessionGeneration !== gen) throw new StaleSessionError();
          if (refreshed?.access_token) {
            return supaRequest<T>(state, getCfg, refreshOnce, path, init, true, refreshed);
          }
        } else if (
          state.sessionGeneration === gen &&
          state.session?.access_token === session.access_token
        ) {
          state.session = null;
          state.accountTelemetryEnabled = null;
          saveStoredSession(env, null);
        }
      } else if (
        state.sessionGeneration === gen &&
        state.session?.access_token === session.access_token
      ) {
        state.session = null;
        state.accountTelemetryEnabled = null;
        saveStoredSession(env, null);
      }
    }
    const msg =
      data && typeof data === "object" && "message" in data
        ? String((data as { message: unknown }).message)
        : `Control plane request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export function startCloudOAuth(
  env: CloudEnvKey,
  getClient: (env: CloudEnvKey) => SupabaseClient,
  provider: "google" | "github"
): void {
  const returnPath = `${window.location.pathname}${window.location.search}`;
  if (
    returnPath.includes("/oauth") ||
    returnPath.includes("/pair") ||
    new URLSearchParams(window.location.search).has("focus")
  ) {
    savePendingAuthReturn(returnPath);
  }
  const isProd = isProductionHostname(window.location.hostname.toLowerCase());
  const basePath = window.location.pathname.startsWith("/portal") ? "/portal/" : "/";
  const redirectUrl = new URL(`${window.location.origin}${basePath}`);
  if (!isProd && env !== "prod") redirectUrl.searchParams.set("env", env);
  const focus = new URLSearchParams(window.location.search).get("focus");
  if (focus) redirectUrl.searchParams.set("focus", focus);

  void getClient(env)
    .auth.signInWithOAuth({
      provider,
      options: { redirectTo: redirectUrl.toString(), skipBrowserRedirect: true },
    })
    .then(({ data, error }) => {
      if (!error && data?.url) window.location.assign(data.url);
    });
}

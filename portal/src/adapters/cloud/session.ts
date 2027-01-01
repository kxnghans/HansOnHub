import type { Session, SupportedStorage } from "@supabase/supabase-js";
import type { CloudEnvKey } from "../../types";
import {
  getFallbackRuntimeConfig,
  isProductionHostname,
  resolveInitialEnvKey,
  type RuntimeCloudConfig,
} from "../../utils/runtime-config";

export const ENV_KEY = "hansonhub.portal.env";
export const SESSION_PREFIX = "hansonhub.portal.session.";
export const ACCOUNTS_KEY = "hansonhub.portal.accounts";
export const WAITLIST_CACHE_KEY = "hansonhub.portal.waitlist";

export interface StoredSession {
  access_token: string;
  refresh_token?: string;
  expires_at?: number;
  expires_in?: number;
  token_type?: string;
  user?: {
    id?: string;
    email?: string;
    created_at?: string;
    app_metadata?: { provider?: string; providers?: string[] };
    user_metadata?: { username?: string; display_name?: string; full_name?: string };
    identities?: Array<{ provider?: string }>;
  };
}

export interface CloudEndpointConfig {
  url: string;
  publishableKey: string;
  relayUrl: string;
}

export type PortalTelemetryEvent =
  | "portal_signed_in"
  | "portal_tab_viewed"
  | "portal_policy_saved"
  | "portal_approval_decided"
  | "portal_proposal_decided"
  | "portal_pause_toggled"
  | "portal_privacy_exported"
  | "portal_privacy_purged"
  | "portal_billing_started"
  | "site_waitlist_submitted";

export class StaleSessionError extends Error {
  public readonly isStaleSession = true;

  public constructor(message = "Session changed before request completed.") {
    super(message);
    this.name = "StaleSessionError";
  }
}

export function safeJsonParse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function mergeUniqueById(
  primary: Array<Record<string, unknown>>,
  secondary: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  const out: Array<Record<string, unknown>> = [];
  for (const row of [...primary, ...secondary]) {
    const id = String(row.id ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(row);
  }
  return out;
}

export function buildCloudEndpointConfig(
  env: CloudEnvKey,
  runtimeConfig: RuntimeCloudConfig
): CloudEndpointConfig {
  const devSameOriginProxy =
    runtimeConfig.source === "runtime" &&
    typeof window !== "undefined" &&
    runtimeConfig.relayUrl === window.location.origin;
  const base =
    env === runtimeConfig.env ? runtimeConfig : getFallbackRuntimeConfig(env);
  return {
    url: base.supabaseUrl,
    publishableKey: base.supabasePublishableKey,
    relayUrl: devSameOriginProxy
      ? `${window.location.origin}/_dev-relay/${env === "prod" ? "prod" : "beta"}`
      : base.relayUrl,
  };
}

export function readCachedWaitlist(email: string | null): Array<{ planTier: string; createdAt: string }> {
  if (!email) return [];
  try {
    const raw = window.localStorage.getItem(WAITLIST_CACHE_KEY);
    if (!raw) return [];
    const map = JSON.parse(raw) as Record<string, Array<{ planTier: string; createdAt: string }>>;
    const rows = map[email.toLowerCase()];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export function writeCachedWaitlist(
  email: string | null,
  planTier: string,
  action: "join" | "leave"
): void {
  if (!email) return;
  try {
    const raw = window.localStorage.getItem(WAITLIST_CACHE_KEY);
    const map = raw
      ? (JSON.parse(raw) as Record<string, Array<{ planTier: string; createdAt: string }>>)
      : {};
    const key = email.toLowerCase();
    const existing = Array.isArray(map[key]) ? map[key] : [];
    const filtered = existing.filter((entry) => entry.planTier !== planTier);
    if (action === "join") {
      filtered.push({ planTier, createdAt: new Date().toISOString() });
    }
    map[key] = filtered;
    window.localStorage.setItem(WAITLIST_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage restrictions.
  }
}

export function getEnvKey(): CloudEnvKey {
  let stored: string | null = null;
  try {
    stored = window.sessionStorage.getItem(ENV_KEY);
  } catch {
    // Ignore storage restriction.
  }
  const hostname = typeof window !== "undefined" ? window.location.hostname : "hansonhub.dev";
  const search = typeof window !== "undefined" ? window.location.search : "";
  const resolved = resolveInitialEnvKey({ hostname, search, storedEnv: stored });
  if (!isProductionHostname(hostname)) {
    try {
      window.sessionStorage.setItem(ENV_KEY, resolved);
    } catch {
      // Ignore storage restriction.
    }
  }
  return resolved;
}

export function createSessionStorageAdapter(): SupportedStorage {
  return {
    getItem: (key: string) => {
      try {
        return typeof window !== "undefined" ? window.sessionStorage.getItem(key) : null;
      } catch {
        return null;
      }
    },
    setItem: (key: string, value: string) => {
      try {
        window?.sessionStorage?.setItem(key, value);
      } catch {
        // Ignore storage restriction.
      }
    },
    removeItem: (key: string) => {
      try {
        window?.sessionStorage?.removeItem(key);
      } catch {
        // Ignore storage restriction.
      }
    },
  };
}

export function toStoredSession(session: Session | null): StoredSession | null {
  if (!session?.access_token) return null;
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token || undefined,
    ...(typeof session.expires_at === "number" ? { expires_at: session.expires_at } : {}),
    ...(typeof session.expires_in === "number" ? { expires_in: session.expires_in } : {}),
    ...(typeof session.token_type === "string" ? { token_type: session.token_type } : {}),
    user: session.user
      ? {
          id: session.user.id,
          email: session.user.email,
          created_at: session.user.created_at,
          app_metadata: session.user.app_metadata as StoredSession["user"] extends infer U
            ? U extends { app_metadata?: infer M }
              ? M
              : never
            : never,
          user_metadata: session.user.user_metadata as StoredSession["user"] extends infer U
            ? U extends { user_metadata?: infer M }
              ? M
              : never
            : never,
          identities: session.user.identities?.map((i) => ({ provider: i.provider })),
        }
      : undefined,
  };
}

export function loadStoredSession(env: CloudEnvKey): StoredSession | null {
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_PREFIX}${env}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    return parsed?.access_token ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredSession(env: CloudEnvKey, session: StoredSession | null): void {
  try {
    if (!session) {
      window.sessionStorage.removeItem(`${SESSION_PREFIX}${env}`);
    } else {
      window.sessionStorage.setItem(`${SESSION_PREFIX}${env}`, JSON.stringify(session));
    }
  } catch {
    // Ignore storage restriction.
  }
}

/* Keep the lightweight non-secret account directory synced for the hansonhub.dev merged navbar picker. */
export function rememberAccountDirectory(email: string, username: string, label: string): void {
  if (!email) return;
  try {
    const raw = window.localStorage.getItem(ACCOUNTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Array<{ email: string; username?: string; label?: string }>) : [];
    const list = Array.isArray(parsed) ? parsed : [];
    const key = email.trim().toLowerCase();
    const next = list.filter((entry) => entry?.email?.toLowerCase() !== key);
    next.unshift({ email: email.trim(), username: username.trim(), label: label.trim() });
    window.localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(next.slice(0, 6)));
  } catch {
    // Ignore storage restrictions.
  }
}

export function emitPortalEvent(
  event: PortalTelemetryEvent,
  properties: Record<string, string | boolean>,
  accountTelemetryEnabled: boolean | null
): void {
  if (accountTelemetryEnabled !== true) return;
  const host = window.location.hostname.toLowerCase();
  if (host === "127.0.0.1" || host === "localhost" || host === "::1") return;
  try {
    if (window.localStorage.getItem("hansonhub.telemetry.opt_out") === "1") return;
  } catch {
    return;
  }
  void fetch("/api/t", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, surface: "portal", properties }),
    keepalive: true,
  }).catch(() => undefined);
}

export async function fetchAuthProviders(
  cfg: CloudEndpointConfig
): Promise<{ googleEnabled: boolean; githubEnabled: boolean }> {
  try {
    const res = await fetch(`${cfg.url}/auth/v1/settings`, {
      signal: AbortSignal.timeout(8_000),
      headers: { apikey: cfg.publishableKey },
    });
    if (!res.ok) return { googleEnabled: false, githubEnabled: false };
    const settings = (await res.json()) as { external?: { google?: boolean; github?: boolean } };
    return {
      googleEnabled: settings.external?.google === true,
      githubEnabled: settings.external?.github === true,
    };
  } catch {
    return { googleEnabled: false, githubEnabled: false };
  }
}

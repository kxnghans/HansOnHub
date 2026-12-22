import type { CloudEnvKey } from "../types";

export interface RuntimeCloudConfig {
  env: CloudEnvKey;
  supabaseUrl: string;
  supabasePublishableKey: string;
  relayUrl: string;
  portalOrigin: string;
  source: "runtime" | "fallback";
}

export class RuntimeConfigError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "RuntimeConfigError";
  }
}

const FALLBACK_CONFIGS: Record<
  CloudEnvKey,
  Omit<RuntimeCloudConfig, "env" | "source">
> = {
  prod: {
    supabaseUrl: "https://apunsfabsndizoedcbuv.supabase.co",
    supabasePublishableKey: "sb_publishable_rbvVPVOsVbUpLjIfhznhhQ_uQ0EalDq",
    relayUrl: "https://relay.hansonhub.dev",
    portalOrigin: "https://app.hansonhub.dev",
  },
  qa: {
    supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
    supabasePublishableKey: "sb_publishable_fKBS3o9pxugot8RflQRfZw_LeLlo4kq",
    relayUrl: "https://qa-relay.hansonhub.dev",
    portalOrigin: "https://qa.hansonhub.dev",
  },
};

export function isLocalDevHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

export function isProductionHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return (
    host === "hansonhub.dev" ||
    host === "app.hansonhub.dev" ||
    host === "www.hansonhub.dev"
  );
}

export function resolveEnvForHost(hostname: string): CloudEnvKey {
  const host = hostname.trim().toLowerCase();
  if (
    host.startsWith("qa.") ||
    host.includes("pages.dev") ||
    isLocalDevHostname(host)
  ) {
    return "qa";
  }
  return "prod";
}

export function getFallbackRuntimeConfig(env: CloudEnvKey): RuntimeCloudConfig {
  return {
    env,
    ...FALLBACK_CONFIGS[env],
    source: "fallback",
  };
}

function normalizeEnvName(raw: unknown): CloudEnvKey | null {
  if (typeof raw !== "string") return null;
  const val = raw.trim().toLowerCase();
  if (val === "prod" || val === "production") return "prod";
  if (val === "qa" || val === "staging") return "qa";
  return null;
}

function normalizeHttpsOrigin(raw: unknown, allowHttpLocal: boolean): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return parsed.origin;
    if (allowHttpLocal && parsed.protocol === "http:" && isLocalDevHostname(parsed.hostname)) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function parseRuntimeConfigPayload(
  raw: unknown,
  options?: { allowHttpLocal?: boolean }
): RuntimeCloudConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const env = normalizeEnvName(record.env);
  const allowHttpLocal = options?.allowHttpLocal === true;
  const supabaseUrl = normalizeHttpsOrigin(record.supabaseUrl, allowHttpLocal);
  const relayUrl = normalizeHttpsOrigin(record.relayUrl, allowHttpLocal);
  const portalOrigin = normalizeHttpsOrigin(record.portalOrigin, allowHttpLocal);
  const supabasePublishableKey =
    typeof record.supabasePublishableKey === "string"
      ? record.supabasePublishableKey.trim()
      : "";

  if (!env || !supabaseUrl || !supabasePublishableKey || !relayUrl || !portalOrigin) {
    return null;
  }

  return {
    env,
    supabaseUrl,
    supabasePublishableKey,
    relayUrl,
    portalOrigin,
    source: "runtime",
  };
}

/**
 * Determine initial env before async `/config.json` resolves.
 * Production hostnames strictly ignore `?env=` query overrides to prevent cross-env leakage.
 */
export function resolveInitialEnvKey(options?: {
  hostname?: string;
  search?: string;
  storedEnv?: string | null;
}): CloudEnvKey {
  const hostname =
    options?.hostname ??
    (typeof window !== "undefined" ? window.location.hostname : "hansonhub.dev");
  const isProdHost = isProductionHostname(hostname);

  if (isProdHost) {
    return "prod";
  }

  if (isLocalDevHostname(hostname)) {
    const search =
      options?.search ?? (typeof window !== "undefined" ? window.location.search : "");
    const queryEnv = normalizeEnvName(new URLSearchParams(search).get("env"));
    if (queryEnv) return queryEnv;

    const stored = normalizeEnvName(options?.storedEnv);
    if (stored) return stored;
  }

  return resolveEnvForHost(hostname);
}

/**
 * Load hosted runtime configuration from `GET /config.json` with zero cross-env leakage.
 * In production/hosted builds, `?env=` is strictly ignored. Deterministic fallback is allowed
 * only on localhost dev/tests when `strict` is not requested and `/config.json` is unavailable.
 */
export async function loadRuntimeConfig(options?: {
  fetchImpl?: typeof fetch;
  hostname?: string;
  strict?: boolean;
}): Promise<RuntimeCloudConfig> {
  const hostname =
    options?.hostname ??
    (typeof window !== "undefined" ? window.location.hostname : "localhost");
  const isLocal = isLocalDevHostname(hostname);
  const fetcher = options?.fetchImpl ?? globalThis.fetch;

  try {
    const res = await fetcher("/config.json", {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (res.ok) {
      const payload = (await res.json().catch(() => null)) as unknown;
      const parsed = parseRuntimeConfigPayload(payload, { allowHttpLocal: isLocal });
      if (parsed) {
        return parsed;
      }
      if (options?.strict && !isLocal) {
        throw new RuntimeConfigError("Runtime /config.json payload is incomplete or invalid.");
      }
    } else if (options?.strict && !isLocal) {
      throw new RuntimeConfigError(`Failed to load /config.json (HTTP ${res.status}).`);
    }
  } catch (err) {
    if (err instanceof RuntimeConfigError) {
      throw err;
    }
    if (options?.strict && !isLocal) {
      throw new RuntimeConfigError("Unable to reach runtime /config.json.");
    }
  }

  return getFallbackRuntimeConfig(resolveEnvForHost(hostname));
}

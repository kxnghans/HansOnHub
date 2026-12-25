import { spawnSync } from "node:child_process";
import { HansonError } from "../contracts/schemas";
import {
  parseAllowedHosts,
  parseAllowedHostsList,
  readLocalConfig,
  writeLocalConfig,
  type LocalConfig,
} from "../core/config-store";

export type TunnelProvider = "tailscale" | "cloudflared" | "ngrok";

export interface TunnelPlan {
  readonly provider: TunnelProvider | "custom";
  readonly hostname: string | null;
  readonly publicOrigin: string | null;
  readonly remoteMcpUrl: string | null;
  readonly command: string | null;
  readonly allowedHostsRegistered: boolean;
  readonly allowedHostsValue: string | null;
}

const VALID_TUNNEL_PROVIDERS = new Set<TunnelProvider>(["tailscale", "cloudflared", "ngrok"]);
const HOSTNAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

/** Validate a `--tunnel` CLI value against the supported BYO tunnel providers. */
export function parseTunnelProvider(raw: string): TunnelProvider {
  const normalized = raw.trim().toLowerCase();
  if (!VALID_TUNNEL_PROVIDERS.has(normalized as TunnelProvider)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Invalid --tunnel "${raw}". Use tailscale, cloudflared, or ngrok.`
    );
  }
  return normalized as TunnelProvider;
}

/**
 * Validate a `--public-url` HTTPS origin for BYO tunnel / reverse-proxy setups.
 * Rejects non-HTTPS schemes, embedded credentials, paths, query strings, fragments,
 * and malformed hostnames.
 */
export function parsePublicTunnelUrl(raw: string): {
  origin: string;
  hostname: string;
  port: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Invalid --public-url "${raw}": expected an https:// origin (for example https://laptop.tailnet.ts.net:8443)`
    );
  }

  if (parsed.protocol !== "https:") {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--public-url must use https:// to protect MCP bearer tokens in transit"
    );
  }
  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--public-url must not contain embedded credentials"
    );
  }
  if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--public-url must be a bare https:// origin without path, query, or fragment"
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname.length === 0 || hostname.length > 253 || !HOSTNAME_PATTERN.test(hostname)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Invalid hostname "${hostname}" in --public-url`
    );
  }

  return {
    origin: parsed.origin,
    hostname,
    port: parsed.port,
  };
}

/**
 * Best-effort local Tailscale MagicDNS hostname lookup via `tailscale status --json`.
 * Returns null safely when Tailscale is not installed or not signed in.
 */
export function detectTailscaleHostname(): string | null {
  const candidates =
    process.platform === "darwin"
      ? ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]
      : ["tailscale"];
  for (const bin of candidates) {
    try {
      const res = spawnSync(bin, ["status", "--json"], {
        encoding: "utf8",
        timeout: 2_000,
        stdio: ["ignore", "pipe", "ignore"],
      });
      if (res.status !== 0 || !res.stdout) {
        continue;
      }
      const parsed = JSON.parse(res.stdout) as { Self?: { DNSName?: unknown } };
      const dnsName = typeof parsed?.Self?.DNSName === "string" ? parsed.Self.DNSName.trim() : "";
      const normalized = dnsName.replace(/\.+$/, "").toLowerCase();
      if (normalized.length > 0 && HOSTNAME_PATTERN.test(normalized)) {
        return normalized;
      }
    } catch {
      // Try next candidate executable.
    }
  }
  return null;
}

/**
 * Add a validated tunnel hostname to `config.json` `allowedHosts` without clobbering
 * existing allowed hostnames or other local config fields.
 */
export function registerAllowedHost(
  homeDir: string,
  hostname: string
): { allowedHosts: string; added: boolean } {
  const cleanHost = parseAllowedHosts(hostname);
  const current = readLocalConfig(homeDir);
  const existing = current.allowedHosts ? parseAllowedHostsList(current.allowedHosts) : [];
  const added = !existing.includes(cleanHost);
  const merged = parseAllowedHosts([...existing, cleanHost].join(","));

  if (added) {
    const next: LocalConfig = { ...current, allowedHosts: merged };
    writeLocalConfig(homeDir, next);
  }

  return { allowedHosts: merged, added };
}

/**
 * Build a safe BYO tunnel command plan, optionally auto-registering the tunnel hostname
 * into `allowedHosts` so the loopback daemon accepts forwarded `Host` headers.
 */
export function prepareByoTunnelPlan(params: {
  homeDir: string;
  port: number;
  provider?: TunnelProvider;
  publicUrl?: string;
  detectTailscaleHostFn?: () => string | null;
}): TunnelPlan {
  const parsedPublic = params.publicUrl ? parsePublicTunnelUrl(params.publicUrl) : null;
  let hostname = parsedPublic?.hostname ?? null;
  let publicOrigin = parsedPublic?.origin ?? null;

  if (!hostname && params.provider === "tailscale") {
    const detected = (params.detectTailscaleHostFn ?? detectTailscaleHostname)();
    if (detected) {
      hostname = detected;
      publicOrigin = `https://${detected}:8443`;
    }
  }

  let allowedHostsRegistered = false;
  let allowedHostsValue: string | null = null;
  if (hostname) {
    const registered = registerAllowedHost(params.homeDir, hostname);
    allowedHostsRegistered = true;
    allowedHostsValue = registered.allowedHosts;
  }

  const loopbackTarget = `http://127.0.0.1:${params.port}`;
  let command: string | null = null;

  if (params.provider === "tailscale") {
    const httpsPort = parsedPublic?.port || "8443";
    command = `tailscale serve --bg --https=${httpsPort} ${loopbackTarget}`;
  } else if (params.provider === "cloudflared") {
    command = `cloudflared tunnel --url ${loopbackTarget}`;
  } else if (params.provider === "ngrok") {
    command = publicOrigin
      ? `ngrok http --url=${publicOrigin} ${loopbackTarget}`
      : `ngrok http ${loopbackTarget}`;
  }

  return {
    provider: params.provider ?? "custom",
    hostname,
    publicOrigin,
    remoteMcpUrl: publicOrigin ? `${publicOrigin}/mcp` : null,
    command,
    allowedHostsRegistered,
    allowedHostsValue,
  };
}

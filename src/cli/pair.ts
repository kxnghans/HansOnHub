import crypto from "node:crypto";
import os from "node:os";
import { z } from "zod";
import {
  DisplayNameSchema,
  HansonError,
  RelayNodeIdSchema,
  RelayOriginSchema,
  RelaySecretSchema,
  SupabaseAnonKeySchema,
  SupabaseUrlSchema,
  buildRemoteMcpUrl,
} from "../contracts/index.ts";
import {
  getConfigPath,
  mergeConfigIntoEnv,
  readLocalConfig,
  redactSensitiveValue,
  resolveKeychainBackend,
  writeLocalConfig,
  type KeychainBackend,
  type KeychainBackendKind,
} from "../core/index.ts";
import { CLI_VERSION } from "./args.ts";

const DEFAULT_PAIR_TIMEOUT_MS = 5_000;
export const DEFAULT_PAIR_TTL_HOURS = 720;

const PairingRpcResponseSchema = z.object({
  node_id: RelayNodeIdSchema,
  pairing_token: RelaySecretSchema,
  expires_at: z.string().nullable().optional(),
  relay_tier: z.string().optional(),
});

export interface RunPairOptions {
  homeDir: string;
  nodeId?: string;
  name?: string;
  relayUrl?: string;
  supabaseUrl?: string;
  anonKey?: string;
  ttlHours?: number;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  fetchImpl?: typeof fetch;
  keychain?: KeychainBackend;
  timeoutMs?: number;
}

/** Secret-free pairing result safe for both human output and `--json`. */
export interface PairResult {
  paired: true;
  nodeId: string;
  nodeName: string;
  supabaseOrigin: string;
  relayOrigin: string | null;
  remoteMcpUrl: string | null;
  relayTier: string;
  expiresAt: string | null;
  tokenPrefix: string;
  keychainBackend: KeychainBackendKind;
  configPath: string;
}

/** Mask a pairing token to a non-secret prefix so raw secrets never appear in logs or JSON. */
export function maskPairingToken(token: string): string {
  const trimmed = token.trim();
  if (trimmed.length <= 14) {
    return "***";
  }
  return `${trimmed.slice(0, 12)}...`;
}

/** Derive a valid lowercase RelayNodeId from the host name when `--node-id` is omitted. */
export function deriveDefaultNodeId(hostname: string = os.hostname()): string {
  const slug = hostname
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+|-+$/g, "")
    .slice(0, 48);
  const suffix = crypto.randomBytes(3).toString("hex");
  const candidate = slug ? `${slug}-${suffix}` : `node-${suffix}`;
  return RelayNodeIdSchema.parse(candidate);
}

function scrubPairError(err: unknown, secrets: readonly string[]): string {
  const raw = err instanceof Error ? err.message : String(err);
  let cleaned = raw;
  for (const secret of secrets) {
    if (secret.length > 0) {
      cleaned = cleaned.split(secret).join("[REDACTED]");
    }
  }
  return redactSensitiveValue(cleaned).slice(0, 240);
}

/**
 * Pair the local HansOnHub node against Supabase (`POST /rest/v1/rpc/issue_node_pairing_token`),
 * persisting non-secret metadata to `config.json` and the one-time pairing token to OS Keychain.
 */
export async function runPair(options: RunPairOptions): Promise<PairResult> {
  const rawEnv = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const backend = options.keychain ?? resolveKeychainBackend(options.homeDir, rawEnv, platform);
  const mergedEnv = mergeConfigIntoEnv(options.homeDir, rawEnv, backend);

  const rawSupabaseUrl = (options.supabaseUrl ?? mergedEnv.HANSONHUB_SUPABASE_URL ?? "").trim();
  const rawAnonKey = (options.anonKey ?? mergedEnv.HANSONHUB_SUPABASE_ANON_KEY ?? "").trim();
  const accessToken = (
    mergedEnv.HANSONHUB_ACCESS_TOKEN ??
    backend.getSecret("cloudAccessToken") ??
    ""
  ).trim();
  const rawRelayUrl = (options.relayUrl ?? mergedEnv.HANSONHUB_RELAY_URL ?? "").trim();

  if (!rawSupabaseUrl) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Supabase URL is required. Pass --supabase-url <url> or set it via hansonhub config set supabaseUrl <url>."
    );
  }
  if (!rawAnonKey) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Supabase anon/publishable key is required. Pass --anon-key <key> or set it via hansonhub config set supabaseAnonKey <key>."
    );
  }
  if (!accessToken) {
    throw new HansonError(
      "UNAUTHORIZED",
      "Operator access token is required. Set HANSONHUB_ACCESS_TOKEN or run hansonhub config set cloudAccessToken <token>."
    );
  }

  const supabaseUrl = SupabaseUrlSchema.parse(rawSupabaseUrl);
  const supabaseAnonKey = SupabaseAnonKeySchema.parse(rawAnonKey);
  const relayUrl = rawRelayUrl.length > 0 ? RelayOriginSchema.parse(rawRelayUrl) : undefined;

  const existingNodeId =
    options.nodeId ??
    ((mergedEnv.HANSONHUB_CLOUD_NODE_ID ?? "").trim() ||
      (mergedEnv.HANSONHUB_RELAY_NODE_ID ?? "").trim() ||
      undefined);
  const nodeId = existingNodeId ? RelayNodeIdSchema.parse(existingNodeId) : deriveDefaultNodeId();
  const nodeName = DisplayNameSchema.parse(
    (options.name ?? os.hostname() ?? nodeId).trim() || nodeId
  );
  const ttlHours = options.ttlHours ?? DEFAULT_PAIR_TTL_HOURS;
  if (!Number.isInteger(ttlHours) || ttlHours < 1 || ttlHours > 8760) {
    throw new HansonError("VALIDATION_ERROR", "--ttl-hours must be an integer between 1 and 8760");
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_PAIR_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const secrets = [supabaseAnonKey, accessToken];

  let response: Response;
  let payload: unknown;
  try {
    response = await fetchImpl(`${supabaseUrl}/rest/v1/rpc/issue_node_pairing_token`, {
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        p_node_id: nodeId,
        p_name: nodeName,
        p_platform: platform,
        p_daemon_version: CLI_VERSION,
        p_ttl_hours: ttlHours,
      }),
      redirect: "error",
      signal: controller.signal,
    });

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      throw new HansonError("FORBIDDEN", "Unexpected HTTP redirect from Supabase pairing endpoint");
    }

    const rawText = await response.text();
    if (rawText.trim().length > 0) {
      try {
        payload = JSON.parse(rawText) as unknown;
      } catch {
        payload = null;
      }
    }
  } catch (err) {
    if (err instanceof HansonError) {
      throw err;
    }
    const isTimeout =
      controller.signal.aborted || (err instanceof Error && err.name === "AbortError");
    throw new HansonError(
      "INTERNAL_ERROR",
      isTimeout
        ? `Pairing request timed out after ${timeoutMs}ms`
        : scrubPairError(err, secrets)
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const code = response.status === 401 || response.status === 403 ? "UNAUTHORIZED" : "INTERNAL_ERROR";
    const remoteMsg =
      typeof payload === "object" && payload !== null && "message" in payload && typeof payload.message === "string"
        ? scrubPairError(payload.message, secrets)
        : `Pairing RPC failed with HTTP ${response.status}`;
    throw new HansonError(code, remoteMsg);
  }

  const parsed = PairingRpcResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Unexpected response payload from issue_node_pairing_token RPC"
    );
  }

  const pairingData = parsed.data;
  const currentConfig = readLocalConfig(options.homeDir);
  writeLocalConfig(options.homeDir, {
    ...currentConfig,
    cloudNodeId: pairingData.node_id,
    relayNodeId: pairingData.node_id,
    supabaseUrl,
    supabaseAnonKey,
    ...(relayUrl !== undefined ? { relayUrl } : {}),
  });

  // Store the one-time pairing token strictly inside the OS Keychain, never in config.json or stdout.
  backend.setSecret("relaySecret", pairingData.pairing_token);

  const effectiveRelayOrigin = relayUrl ?? currentConfig.relayUrl ?? null;
  const remoteMcpUrl = effectiveRelayOrigin
    ? buildRemoteMcpUrl(effectiveRelayOrigin, pairingData.node_id)
    : null;

  return {
    paired: true,
    nodeId: pairingData.node_id,
    nodeName,
    supabaseOrigin: supabaseUrl,
    relayOrigin: effectiveRelayOrigin,
    remoteMcpUrl,
    relayTier: pairingData.relay_tier ?? "free",
    expiresAt: pairingData.expires_at ?? null,
    tokenPrefix: maskPairingToken(pairingData.pairing_token),
    keychainBackend: backend.kind,
    configPath: getConfigPath(options.homeDir),
  };
}

/** Format secret-free pairing confirmation output for terminal or `--json`. */
export function formatPairResult(result: PairResult, json = false): string {
  if (json) {
    return JSON.stringify(result, null, 2);
  }

  const lines = [
    `Paired HansOnHub node "${result.nodeId}" (${result.nodeName})`,
    `Supabase:    ${result.supabaseOrigin}`,
    `Relay tier:  ${result.relayTier}`,
    `Token:       ${result.tokenPrefix} (stored securely in ${result.keychainBackend})`,
    `Config file: ${result.configPath}`,
  ];
  if (result.expiresAt) {
    lines.push(`Expires at:  ${result.expiresAt}`);
  }
  if (result.remoteMcpUrl) {
    lines.push(`Remote MCP:  ${result.remoteMcpUrl}`);
  }
  lines.push("Next:        Restart or start your daemon with \"hansonhub up\" to connect.");
  return lines.join("\n");
}

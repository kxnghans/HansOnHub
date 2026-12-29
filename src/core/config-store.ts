import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { CloudEnvNameSchema, SupabaseAnonKeySchema, SupabaseUrlSchema } from "../contracts/cloud";
import { resolveHansonHome } from "../contracts/paths";
import { RelayNodeIdSchema, RelayOriginSchema, RelaySecretSchema } from "../contracts/relay";
import { HansonError, SafeIdentifierSchema } from "../contracts/schemas";
import type { LocalPeerNodeConfig } from "../contracts/types";

/**
 * Local operator configuration (`config.json`) + OS Keychain secret adapter.
 * Eliminates `.env` sprawl while keeping Guest Mode 100% offline by default.
 */

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const ALLOWED_HOST_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const MAX_ALLOWED_HOSTS = 10;

/**
 * Parse and validate an opt-in comma-separated list of extra Host header hostnames
 * (for example a private Tailscale Serve `*.ts.net` hostname). Rejects schemes, ports,
 * paths, wildcards, and malformed labels so DNS-rebinding boundaries stay exact.
 */
export function parseAllowedHostsList(input: string): string[] {
  const rawParts = input
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0);

  if (rawParts.length === 0) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "allowedHosts must include at least one valid hostname (for example laptop.tailnet.ts.net)"
    );
  }
  if (rawParts.length > MAX_ALLOWED_HOSTS) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `allowedHosts supports at most ${MAX_ALLOWED_HOSTS} hostnames`
    );
  }

  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const host of rawParts) {
    if (host.length > 253 || !ALLOWED_HOST_LABEL_PATTERN.test(host)) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `Invalid hostname "${host}" in allowedHosts (provide bare hostnames without scheme, port, path, or wildcards)`
      );
    }
    if (!seen.has(host)) {
      seen.add(host);
      normalized.push(host);
    }
  }
  return normalized;
}

/** Validate and canonicalize `allowedHosts` into a comma-separated string for config persistence. */
export function parseAllowedHosts(input: string): string {
  return parseAllowedHostsList(input).join(",");
}

export const AllowedHostsSchema = z
  .string()
  .trim()
  .min(1, "allowedHosts must not be empty")
  .transform((raw, ctx) => {
    try {
      return parseAllowedHosts(raw);
    } catch (err) {
      ctx.addIssue({
        code: "custom",
        message: err instanceof Error ? err.message : "Invalid allowedHosts",
      });
      return z.NEVER;
    }
  });

/**
 * Validate an optional approval alert webhook URL.
 * Requires HTTPS for remote webhooks and permits HTTP strictly on loopback hosts for local tests.
 */
export function parseApprovalWebhookUrl(input: string): string {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "approvalWebhookUrl must be a non-empty URL up to 2048 characters"
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid approvalWebhookUrl format");
  }
  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "approvalWebhookUrl must not contain embedded credentials"
    );
  }
  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLoopbackHttp) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "approvalWebhookUrl must use https:// (or http://127.0.0.1 / http://localhost for local tests)"
    );
  }
  return parsed.toString();
}

export const ApprovalWebhookUrlSchema = z
  .string()
  .trim()
  .min(1, "approvalWebhookUrl must not be empty")
  .transform((raw, ctx) => {
    try {
      return parseApprovalWebhookUrl(raw);
    } catch (err) {
      ctx.addIssue({
        code: "custom",
        message: err instanceof Error ? err.message : "Invalid approvalWebhookUrl",
      });
      return z.NEVER;
    }
  });

/**
 * Validate an off-the-grid peer daemon URL (`https://...` anywhere, or `http://` strictly on loopback).
 * Rejects embedded credentials, query strings, and fragments.
 */
export function parsePeerNodeUrl(input: string): string {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > 512) {
    throw new HansonError("VALIDATION_ERROR", "Peer URL must be between 1 and 512 characters");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid peer URL format (use https://host.tailnet.ts.net)");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Peer URL must not contain credentials, query parameters, or fragments"
    );
  }
  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLoopbackHttp) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Peer URL must use https:// (or http://127.0.0.1 / http://localhost for local tests)"
    );
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

export const LocalPeerNodeSchema = z.object({
  id: SafeIdentifierSchema,
  name: z.string().trim().min(1).max(80),
  url: z.string().trim().min(1).max(512).transform((raw, ctx) => {
    try {
      return parsePeerNodeUrl(raw);
    } catch (err) {
      ctx.addIssue({
        code: "custom",
        message: err instanceof Error ? err.message : "Invalid peer URL",
      });
      return z.NEVER;
    }
  }),
  transport: z.enum(["tailscale", "tunnel", "lan"]).default("tailscale"),
  lastSeenAt: z.string().datetime().optional(),
  lastPlatform: z.string().trim().max(32).optional(),
  lastVersion: z.string().trim().max(40).optional(),
  lastProfilesCount: z.number().int().min(0).max(500).optional(),
  lastClientsCount: z.number().int().min(0).max(500).optional(),
  lastVaultStates: z
    .array(z.object({ id: z.string().trim().min(1).max(40), state: z.string().trim().min(1).max(40) }))
    .max(16)
    .optional(),
});

export const LOCAL_CONFIG_KEYS = [
  "nodeName",
  "relayUrl",
  "relayNodeId",
  "supabaseUrl",
  "supabaseAnonKey",
  "cloudNodeId",
  "cloudEnv",
  "paceMinIntervalMs",
  "approvalWebhookUrl",
  "allowedHosts",
] as const;
export type LocalConfigKey = (typeof LOCAL_CONFIG_KEYS)[number];

export const SECRET_CONFIG_KEYS = ["relaySecret", "cloudAccessToken"] as const;
export type SecretConfigKey = (typeof SECRET_CONFIG_KEYS)[number];
export type VaultSecretKey =
  | "infisicalApiToken"
  | "infisicalClientId"
  | "infisicalClientSecret"
  | "bitwardenSession";
export type PeerSecretKey = `peerAdminToken:${string}`;
export type KeychainSecretKey = SecretConfigKey | VaultSecretKey | PeerSecretKey;

export function peerAdminTokenKey(peerId: string, peerUrl?: string): PeerSecretKey {
  const safeId = SafeIdentifierSchema.parse(peerId);
  if (peerUrl) {
    const normalizedUrl = parsePeerNodeUrl(peerUrl);
    const endpointHash = crypto.createHash("sha256").update(normalizedUrl).digest("hex").slice(0, 12);
    return `peerAdminToken:${safeId}:${endpointHash}`;
  }
  return `peerAdminToken:${safeId}`;
}

export const ALL_CONFIG_KEYS = [...LOCAL_CONFIG_KEYS, ...SECRET_CONFIG_KEYS] as const;
export type AllConfigKey = LocalConfigKey | SecretConfigKey;

export type KeychainBackendKind =
  | "macos_keychain"
  | "windows_dpapi"
  | "linux_secret_tool"
  | "file_0600_fallback";

export const LocalConfigSchema = z
  .object({
    nodeName: z.string().trim().min(1).max(80).optional(),
    relayUrl: RelayOriginSchema.optional(),
    relayNodeId: RelayNodeIdSchema.optional(),
    supabaseUrl: SupabaseUrlSchema.optional(),
    supabaseAnonKey: SupabaseAnonKeySchema.optional(),
    cloudNodeId: SafeIdentifierSchema.optional(),
    cloudEnv: CloudEnvNameSchema.optional(),
    paceMinIntervalMs: z.number().int().min(0).max(10_000).optional(),
    approvalWebhookUrl: ApprovalWebhookUrlSchema.optional(),
    allowedHosts: AllowedHostsSchema.optional(),
    peerNodes: z.array(LocalPeerNodeSchema).max(16).optional(),
    nodeOrder: z.array(z.string().trim().min(1).max(80)).max(32).optional(),
  })
  .strict();

export type LocalConfig = z.infer<typeof LocalConfigSchema>;

export interface KeychainSecurityPosture {
  readonly backend: KeychainBackendKind;
  readonly encryptedAtRest: boolean;
  readonly degradedPlaintextFallback: boolean;
  readonly bunSecretsAvailable: boolean;
  readonly summary: string;
  readonly remediation: string | null;
}

export interface KeychainBackend {
  readonly kind: KeychainBackendKind;
  readonly degradedPlaintextFallback?: boolean;
  getSecret(key: KeychainSecretKey): string | null;
  setSecret(key: KeychainSecretKey, value: string): void;
  deleteSecret(key: KeychainSecretKey): boolean;
}

/**
 * Safely detect whether the runtime exposes Bun's native `Bun.secrets` API without throwing
 * on older Bun versions or platforms without native keychain bindings.
 *
 * Compatibility note: Bun 1.5 exposes `Bun.secrets`, which delegates to native OS credential
 * stores. HansOnHub intentionally retains its explicit CLI backends (`macos_keychain`,
 * `windows_dpapi`, `linux_secret_tool`) so writes avoid exposing secrets in argv (`security -i`),
 * Windows DPAPI works reliably in headless shells, unit tests can deterministically mock spawns,
 * and headless Linux falls back safely to `file_0600_fallback` with explicit degraded posture
 * instead of crashing on missing libsecret/D-Bus support.
 */
export function isBunSecretsAvailable(): boolean {
  try {
    const candidate = (
      globalThis as {
        Bun?: { secrets?: { get?: unknown; set?: unknown; delete?: unknown } };
      }
    ).Bun?.secrets;
    return (
      typeof candidate?.get === "function" &&
      typeof candidate?.set === "function" &&
      typeof candidate?.delete === "function"
    );
  } catch {
    return false;
  }
}

export const FILE_FALLBACK_REMEDIATION =
  "Enable libsecret/secret-tool with an active D-Bus session (DBUS_SESSION_BUS_ADDRESS), or run on macOS Keychain / Windows DPAPI to encrypt secrets at rest.";

/** Return explicit, non-secret security posture metadata for a resolved keychain backend. */
export function getKeychainSecurityPosture(
  backend: Pick<KeychainBackend, "kind" | "degradedPlaintextFallback">
): KeychainSecurityPosture {
  const degradedPlaintextFallback =
    backend.degradedPlaintextFallback === true || backend.kind === "file_0600_fallback";
  const bunSecretsAvailable = isBunSecretsAvailable();

  if (degradedPlaintextFallback) {
    return {
      backend: backend.kind,
      encryptedAtRest: false,
      degradedPlaintextFallback: true,
      bunSecretsAvailable,
      summary:
        "Degraded plaintext fallback active (file_0600_fallback): secrets are stored in a 0600 plaintext file without OS keychain encryption at rest.",
      remediation: FILE_FALLBACK_REMEDIATION,
    };
  }

  return {
    backend: backend.kind,
    encryptedAtRest: true,
    degradedPlaintextFallback: false,
    bunSecretsAvailable,
    summary: `OS keychain backend active (${backend.kind}): secrets are encrypted at rest.`,
    remediation: null,
  };
}

const KEYCHAIN_SERVICE = "hansonhub";

export function isLocalConfigKey(key: string): key is LocalConfigKey {
  return (LOCAL_CONFIG_KEYS as readonly string[]).includes(key);
}

export function isSecretConfigKey(key: string): key is SecretConfigKey {
  return (SECRET_CONFIG_KEYS as readonly string[]).includes(key);
}

export function isAllConfigKey(key: string): key is AllConfigKey {
  return isLocalConfigKey(key) || isSecretConfigKey(key);
}

export function getConfigPath(homeDir: string): string {
  return path.join(homeDir, "config.json");
}

function getSecretsDir(homeDir: string): string {
  return path.join(homeDir, "secrets");
}

function getSecretFilePath(homeDir: string, key: KeychainSecretKey, ext: string): string {
  // Replace `:` (illegal on Windows NTFS filenames, where `:` denotes Alternate Data Streams)
  // with `.` (disallowed in SafeIdentifierSchema, so injective) while keeping legacy keys untouched.
  const safeFileStem = key.replaceAll(":", ".").replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(getSecretsDir(homeDir), `${safeFileStem}.${ext}`);
}

/** Validate a single config value before persisting it to `config.json` or Keychain. */
export function validateConfigValue(key: AllConfigKey, rawValue: string): string | number {
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    throw new HansonError("VALIDATION_ERROR", `Config value for "${key}" must not be empty`);
  }

  switch (key) {
    case "nodeName":
      if (trimmed.length > 80) {
        throw new HansonError("VALIDATION_ERROR", "nodeName must be 80 characters or fewer");
      }
      return trimmed;
    case "relayUrl":
      return RelayOriginSchema.parse(trimmed);
    case "relayNodeId":
      return RelayNodeIdSchema.parse(trimmed);
    case "supabaseUrl":
      return SupabaseUrlSchema.parse(trimmed);
    case "supabaseAnonKey":
      return SupabaseAnonKeySchema.parse(trimmed);
    case "cloudNodeId":
      return SafeIdentifierSchema.parse(trimmed);
    case "cloudEnv":
      return CloudEnvNameSchema.parse(trimmed);
    case "paceMinIntervalMs": {
      if (!/^\d+$/.test(trimmed)) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "paceMinIntervalMs must be an integer between 0 and 10000"
        );
      }
      const parsed = Number(trimmed);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10_000) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "paceMinIntervalMs must be an integer between 0 and 10000"
        );
      }
      return parsed;
    }
    case "approvalWebhookUrl":
      return parseApprovalWebhookUrl(trimmed);
    case "allowedHosts":
      return parseAllowedHosts(trimmed);
    case "relaySecret":
      return RelaySecretSchema.parse(trimmed);
    case "cloudAccessToken":
      if (trimmed.length < 16 || trimmed.length > 4096 || /\s/.test(trimmed)) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "cloudAccessToken must be 16-4096 non-whitespace characters"
        );
      }
      return trimmed;
  }
}

/** Read non-secret local config from `HANSONHUB_HOME/config.json`. */
export function readLocalConfig(homeDir: string): LocalConfig {
  const configPath = getConfigPath(homeDir);
  if (!fs.existsSync(configPath)) {
    return {};
  }
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, "utf8")) as unknown;
    const parsed = LocalConfigSchema.safeParse(raw);
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/** Atomically write non-secret local config to `HANSONHUB_HOME/config.json` with 0600 permissions. */
export function writeLocalConfig(homeDir: string, config: LocalConfig): void {
  const validated = LocalConfigSchema.parse(config);
  fs.mkdirSync(homeDir, { recursive: true });
  const configPath = getConfigPath(homeDir);
  const tempPath = path.join(homeDir, `.config.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tempPath, `${JSON.stringify(validated, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.renameSync(tempPath, configPath);
}

/** List persisted off-the-grid peer nodes from `HANSONHUB_HOME/config.json`. */
export function listLocalPeerNodes(homeDir: string): LocalPeerNodeConfig[] {
  return readLocalConfig(homeDir).peerNodes ?? [];
}

/** Persist operator-defined device priority order in `HANSONHUB_HOME/config.json`. */
export function saveLocalNodeOrder(homeDir: string, nodeIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of nodeIds) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 80 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
    if (normalized.length >= 32) break;
  }
  const config = readLocalConfig(homeDir);
  if (normalized.length === 0) {
    const { nodeOrder: _removed, ...rest } = config;
    writeLocalConfig(homeDir, rest);
  } else {
    writeLocalConfig(homeDir, { ...config, nodeOrder: normalized });
  }
  return normalized;
}

/** Derive a safe, deterministic, endpoint-scoped identifier for an off-the-grid peer node. */
export function derivePeerNodeId(name: string, url: string): string {
  const normalizedUrl = (() => {
    try {
      return parsePeerNodeUrl(url);
    } catch {
      return url.trim().toLowerCase();
    }
  })();
  const urlHash = crypto.createHash("sha256").update(normalizedUrl).digest("hex").slice(0, 8);
  const fromName = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 31);
  if (fromName.length > 0 && SafeIdentifierSchema.safeParse(`${fromName}-${urlHash}`).success) {
    return `${fromName}-${urlHash}`;
  }
  try {
    const hostSlug = new URL(normalizedUrl).hostname
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 31);
    if (hostSlug.length > 0 && SafeIdentifierSchema.safeParse(`${hostSlug}-${urlHash}`).success) {
      return `${hostSlug}-${urlHash}`;
    }
  } catch {
    // Fall through to deterministic hash default.
  }
  return `peer-${urlHash}`;
}

/** Upsert a persistent off-the-grid peer node in `HANSONHUB_HOME/config.json`. */
export function upsertLocalPeerNode(
  homeDir: string,
  input: Omit<LocalPeerNodeConfig, "id"> & { id?: string }
): {
  peer: LocalPeerNodeConfig;
  peers: LocalPeerNodeConfig[];
  urlChanged: boolean;
  previousUrl?: string;
} {
  const normalizedUrl = parsePeerNodeUrl(input.url);
  const id = input.id ? SafeIdentifierSchema.parse(input.id) : derivePeerNodeId(input.name, normalizedUrl);
  const validated = LocalPeerNodeSchema.parse({
    ...input,
    id,
    url: normalizedUrl,
  });
  const config = readLocalConfig(homeDir);
  const existing = config.peerNodes ?? [];
  const prev = existing.find((entry) => entry.id === validated.id);
  const urlChanged = Boolean(prev && prev.url !== validated.url);
  const merged: LocalPeerNodeConfig = urlChanged
    ? validated
    : {
        ...(prev ?? {}),
        ...validated,
      };
  const next = prev
    ? existing.map((entry) => (entry.id === validated.id ? merged : entry))
    : [...existing, merged];
  if (next.length > 16) {
    throw new HansonError("VALIDATION_ERROR", "At most 16 off-the-grid peer devices are supported");
  }
  writeLocalConfig(homeDir, { ...config, peerNodes: next });
  return { peer: merged, peers: next, urlChanged, ...(prev ? { previousUrl: prev.url } : {}) };
}

/** Remove an off-the-grid peer node from `HANSONHUB_HOME/config.json`. */
export function removeLocalPeerNode(homeDir: string, peerId: string): boolean {
  const safeId = SafeIdentifierSchema.parse(peerId);
  const config = readLocalConfig(homeDir);
  const existing = config.peerNodes ?? [];
  const next = existing.filter((entry) => entry.id !== safeId);
  if (next.length === existing.length) {
    return false;
  }
  if (next.length === 0) {
    const { peerNodes: _removed, ...rest } = config;
    writeLocalConfig(homeDir, rest);
  } else {
    writeLocalConfig(homeDir, { ...config, peerNodes: next });
  }
  return true;
}

/** Persist latest non-secret peer probe metadata so offline peers retain last-seen details across restarts. */
export function updateLocalPeerNodeSnapshot(
  homeDir: string,
  peerId: string,
  patch: Partial<
    Pick<
      LocalPeerNodeConfig,
      "lastSeenAt" | "lastPlatform" | "lastVersion" | "lastProfilesCount" | "lastClientsCount" | "lastVaultStates"
    >
  >,
  expectedUrl?: string
): void {
  const config = readLocalConfig(homeDir);
  const existing = config.peerNodes;
  if (!existing || existing.length === 0) return;
  let changed = false;
  const next = existing.map((entry) => {
    if (entry.id !== peerId) return entry;
    if (expectedUrl && entry.url !== expectedUrl) return entry;
    const updated: LocalPeerNodeConfig = { ...entry, ...patch };
    if (JSON.stringify(updated) !== JSON.stringify(entry)) {
      changed = true;
    }
    return updated;
  });
  if (changed) {
    writeLocalConfig(homeDir, { ...config, peerNodes: next });
  }
}

/** Strict 0600 file-based secret fallback (used in tests and headless Linux without D-Bus). */
function createFileFallbackKeychain(homeDir: string): KeychainBackend {
  return {
    kind: "file_0600_fallback",
    degradedPlaintextFallback: true,
    getSecret(key) {
      const target = getSecretFilePath(homeDir, key, "secret");
      if (!fs.existsSync(target)) {
        return null;
      }
      const value = fs.readFileSync(target, "utf8").trim();
      return value.length > 0 ? value : null;
    },
    setSecret(key, value) {
      const dir = getSecretsDir(homeDir);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const target = getSecretFilePath(homeDir, key, "secret");
      fs.writeFileSync(target, `${value}\n`, { encoding: "utf8", mode: 0o600 });
    },
    deleteSecret(key) {
      const target = getSecretFilePath(homeDir, key, "secret");
      if (!fs.existsSync(target)) {
        return false;
      }
      fs.rmSync(target, { force: true });
      return true;
    },
  };
}

/**
 * Windows DPAPI (CurrentUser) secret store backed by PowerShell `ProtectData`/`UnprotectData`.
 * Encrypts per-user at the OS level with zero plaintext on disk and works in headless shells.
 */
function createWindowsDpapiKeychain(homeDir: string): KeychainBackend {
  return {
    kind: "windows_dpapi",
    degradedPlaintextFallback: false,
    getSecret(key) {
      const target = getSecretFilePath(homeDir, key, "dpapi");
      if (!fs.existsSync(target)) {
        return null;
      }
      const protectedBlob = fs.readFileSync(target, "utf8").trim();
      if (!protectedBlob) {
        return null;
      }
      const result = spawnSync(
        "powershell",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "$b=[Console]::In.ReadToEnd().Trim(); $s=ConvertTo-SecureString $b; [System.Net.NetworkCredential]::new('', $s).Password",
        ],
        { input: protectedBlob, encoding: "utf8", timeout: 5000 }
      );
      if (result.status !== 0) {
        return null;
      }
      const plain = result.stdout.trim();
      return plain.length > 0 ? plain : null;
    },
    setSecret(key, value) {
      const result = spawnSync(
        "powershell",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "$p=[Console]::In.ReadToEnd().Trim(); $s=ConvertTo-SecureString $p -AsPlainText -Force; ConvertFrom-SecureString $s",
        ],
        { input: value, encoding: "utf8", timeout: 5000 }
      );
      if (result.status !== 0 || !result.stdout.trim()) {
        throw new HansonError("INTERNAL_ERROR", "Windows DPAPI encryption failed");
      }
      const dir = getSecretsDir(homeDir);
      fs.mkdirSync(dir, { recursive: true });
      const target = getSecretFilePath(homeDir, key, "dpapi");
      fs.writeFileSync(target, `${result.stdout.trim()}\n`, { encoding: "utf8", mode: 0o600 });
    },
    deleteSecret(key) {
      const target = getSecretFilePath(homeDir, key, "dpapi");
      if (!fs.existsSync(target)) {
        return false;
      }
      fs.rmSync(target, { force: true });
      return true;
    },
  };
}

/** Quote a single argument for macOS `security -i` stdin command parsing. */
function quoteMacOsSecurityArg(value: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Keychain secret values must not contain newline or NUL characters"
    );
  }
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/**
 * Derive the OS keychain service name for a given `homeDir`.
 * Keeps the legacy `"hansonhub"` service for the default platform home directory (100% backward compatible),
 * while automatically namespacing any non-default `homeDir` (whether set via `HANSONHUB_HOME` or passed
 * programmatically) so isolated instances never overwrite each other's OS Keychain credentials.
 */
export function resolveKeychainServiceName(
  homeDir: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): string {
  const resolved = path.resolve(homeDir);
  const defaultHome =
    platform === process.platform
      ? path.resolve(resolveHansonHome({ ...env, HANSONHUB_HOME: undefined }))
      : platform === "darwin"
        ? path.resolve(os.homedir(), "Library", "Application Support", "HansOnHub")
        : platform === "win32"
          ? path.resolve(env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "HansOnHub")
          : path.resolve(env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share"), "hansonhub");
  if (resolved === defaultHome) {
    return KEYCHAIN_SERVICE;
  }
  const suffix = crypto.createHash("sha256").update(resolved).digest("hex").slice(0, 12);
  return `${KEYCHAIN_SERVICE}:${suffix}`;
}

/** Build the `security -i` stdin line so macOS Keychain writes never expose secrets in argv (`ps`). */
export function buildMacOsKeychainSetCommand(
  key: KeychainSecretKey,
  value: string,
  service: string = KEYCHAIN_SERVICE
): string {
  return `add-generic-password -U -s ${quoteMacOsSecurityArg(service)} -a ${quoteMacOsSecurityArg(key)} -w ${quoteMacOsSecurityArg(value)}\n`;
}

/** macOS Keychain backend using the native `security` CLI (`-i` stdin for secret writes). */
function createMacOsKeychain(
  spawnImpl: typeof spawnSync = spawnSync,
  service: string = KEYCHAIN_SERVICE
): KeychainBackend {
  return {
    kind: "macos_keychain",
    degradedPlaintextFallback: false,
    getSecret(key) {
      const res = spawnImpl(
        "security",
        ["find-generic-password", "-s", service, "-a", key, "-w"],
        { encoding: "utf8", timeout: 5000 }
      );
      if (res.status !== 0) {
        return null;
      }
      const value = res.stdout.trim();
      return value.length > 0 ? value : null;
    },
    setSecret(key, value) {
      const commandLine = buildMacOsKeychainSetCommand(key, value, service);
      const res = spawnImpl("security", ["-i"], {
        input: commandLine,
        encoding: "utf8",
        timeout: 5000,
      });
      if (res.status !== 0) {
        throw new HansonError("INTERNAL_ERROR", "Failed to store secret in macOS Keychain");
      }
    },
    deleteSecret(key) {
      const res = spawnImpl(
        "security",
        ["delete-generic-password", "-s", service, "-a", key],
        { encoding: "utf8", timeout: 5000 }
      );
      return res.status === 0;
    },
  };
}

/** Linux libsecret (`secret-tool`) backend when desktop keyring D-Bus is active. */
function createLinuxSecretToolKeychain(service: string = KEYCHAIN_SERVICE): KeychainBackend {
  return {
    kind: "linux_secret_tool",
    degradedPlaintextFallback: false,
    getSecret(key) {
      const res = spawnSync(
        "secret-tool",
        ["lookup", "service", service, "key", key],
        { encoding: "utf8", timeout: 5000 }
      );
      if (res.status !== 0) {
        return null;
      }
      const value = res.stdout.trim();
      return value.length > 0 ? value : null;
    },
    setSecret(key, value) {
      const res = spawnSync(
        "secret-tool",
        ["store", `--label=HansOnHub ${key}`, "service", service, "key", key],
        { input: value, encoding: "utf8", timeout: 5000 }
      );
      if (res.status !== 0) {
        throw new HansonError("INTERNAL_ERROR", "Failed to store secret via Linux secret-tool");
      }
    },
    deleteSecret(key) {
      const res = spawnSync(
        "secret-tool",
        ["clear", "service", service, "key", key],
        { encoding: "utf8", timeout: 5000 }
      );
      return res.status === 0;
    },
  };
}

function isSecretToolAvailable(env: NodeJS.ProcessEnv): boolean {
  if (!env.DBUS_SESSION_BUS_ADDRESS) {
    return false;
  }
  const probe = spawnSync("which", ["secret-tool"], { encoding: "utf8", timeout: 2000 });
  return probe.status === 0;
}

/**
 * Resolve the active Keychain backend for the current OS and environment.
 * Honors `HANSONHUB_KEYCHAIN_MODE=file` for deterministic isolated unit tests.
 */
export function resolveKeychainBackend(
  homeDir: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  spawnImpl: typeof spawnSync = spawnSync
): KeychainBackend {
  if (env.HANSONHUB_KEYCHAIN_MODE === "file") {
    return createFileFallbackKeychain(homeDir);
  }
  const service = resolveKeychainServiceName(homeDir, env, platform);
  if (platform === "darwin") {
    return createMacOsKeychain(spawnImpl, service);
  }
  if (platform === "win32") {
    return createWindowsDpapiKeychain(homeDir);
  }
  if (platform === "linux" && isSecretToolAvailable(env)) {
    return createLinuxSecretToolKeychain(service);
  }
  return createFileFallbackKeychain(homeDir);
}

/**
 * Return a derived env object where explicit `env` values win and unset `HANSONHUB_*`
 * variables fall back to `HANSONHUB_HOME/config.json` and the OS Keychain.
 */
export function mergeConfigIntoEnv(
  homeDir: string,
  env: NodeJS.ProcessEnv = process.env,
  keychain?: KeychainBackend
): NodeJS.ProcessEnv {
  const config = readLocalConfig(homeDir);
  const merged: NodeJS.ProcessEnv = { ...env };

  const setIfEmpty = (envKey: string, value: string | number | undefined): void => {
    if (value === undefined) {
      return;
    }
    const existing = (merged[envKey] ?? "").trim();
    if (existing.length === 0) {
      merged[envKey] = String(value);
    }
  };

  setIfEmpty("HANSONHUB_RELAY_URL", config.relayUrl);
  setIfEmpty("HANSONHUB_RELAY_NODE_ID", config.relayNodeId);
  setIfEmpty("HANSONHUB_SUPABASE_URL", config.supabaseUrl);
  setIfEmpty("HANSONHUB_SUPABASE_ANON_KEY", config.supabaseAnonKey);
  setIfEmpty("HANSONHUB_CLOUD_NODE_ID", config.cloudNodeId);
  setIfEmpty("HANSONHUB_CLOUD_ENV", config.cloudEnv);
  setIfEmpty("HANSONHUB_PACE_MS", config.paceMinIntervalMs);
  setIfEmpty("HANSONHUB_APPROVAL_WEBHOOK_URL", config.approvalWebhookUrl);
  setIfEmpty("HANSONHUB_ALLOWED_HOSTS", config.allowedHosts);

  // Only hit the OS Keychain when a relay or cloud endpoint is actually configured,
  // keeping Guest Mode 100% free of unnecessary keychain prompts.
  const needsRelaySecret =
    Boolean((merged.HANSONHUB_RELAY_URL ?? "").trim()) &&
    !(merged.HANSONHUB_RELAY_SECRET ?? "").trim();
  const needsCloudToken =
    Boolean((merged.HANSONHUB_SUPABASE_URL ?? "").trim()) &&
    !(merged.HANSONHUB_ACCESS_TOKEN ?? "").trim();

  if (needsRelaySecret || needsCloudToken) {
    const backend = keychain ?? resolveKeychainBackend(homeDir, env);
    if (needsRelaySecret) {
      const secret = backend.getSecret("relaySecret");
      if (secret) {
        merged.HANSONHUB_RELAY_SECRET = secret;
      }
    }
    if (needsCloudToken) {
      const token = backend.getSecret("cloudAccessToken");
      if (token) {
        merged.HANSONHUB_ACCESS_TOKEN = token;
      }
    }
  }

  return merged;
}

/** Return a secret-free summary of all local config and keychain entries for CLI display. */
export function summarizeConfig(
  homeDir: string,
  env: NodeJS.ProcessEnv = process.env,
  keychain?: KeychainBackend
): {
  configPath: string;
  keychainBackend: KeychainBackendKind;
  degradedPlaintextFallback: boolean;
  securityPosture: KeychainSecurityPosture;
  values: LocalConfig;
  secrets: Record<SecretConfigKey, boolean>;
} {
  const backend = keychain ?? resolveKeychainBackend(homeDir, env);
  const securityPosture = getKeychainSecurityPosture(backend);
  const values = readLocalConfig(homeDir);
  return {
    configPath: getConfigPath(homeDir),
    keychainBackend: backend.kind,
    degradedPlaintextFallback: securityPosture.degradedPlaintextFallback,
    securityPosture,
    values,
    secrets: {
      relaySecret: backend.getSecret("relaySecret") !== null,
      cloudAccessToken: backend.getSecret("cloudAccessToken") !== null,
    },
  };
}

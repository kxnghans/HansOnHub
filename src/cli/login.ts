import os from "node:os";
import { z } from "zod";
import {
  CloudEnvNameSchema,
  HansonError,
  RelayNodeIdSchema,
  RelayOriginSchema,
  RelaySecretSchema,
  SupabaseAnonKeySchema,
  SupabaseUrlSchema,
  buildRemoteMcpUrl,
  type CloudEnvName,
} from "../contracts/index.ts";
import {
  getConfigPath,
  mergeConfigIntoEnv,
  readLocalConfig,
  resolveKeychainBackend,
  writeLocalConfig,
  type KeychainBackend,
  type KeychainBackendKind,
} from "../core/index.ts";
import { resolveCliInvocation } from "../contracts/onboarding.ts";
import { CLI_VERSION } from "./args.ts";
import { deriveDefaultNodeId, maskPairingToken } from "./pair.ts";

export const DEFAULT_CONSOLE_ORIGIN = "https://hansonhub.dev";
export const DEFAULT_LOGIN_TIMEOUT_MS = 600_000;
export const DEFAULT_DEVICE_POLL_INTERVAL_SECONDS = 5;
const DEVICE_POLL_SLOW_DOWN_INCREMENT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_CONSECUTIVE_POLL_RETRIES = 3;
const TRANSIENT_POLL_HTTP_STATUSES = new Set([502, 503, 504]);
const TRANSIENT_ERROR_CODE_RE =
  /\b(?:ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)\b/i;
const TRANSIENT_ERROR_MESSAGE_RE =
  /\b(?:ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|socket hang up|fetch failed|network|timed?\s*out|abort(?:ed)?)\b/i;

function isTransientPollError(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return TRANSIENT_ERROR_MESSAGE_RE.test(String(err));
  }
  const maybeErr = err as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown };
  if (maybeErr.name === "AbortError" || maybeErr.name === "TimeoutError") return true;
  if (typeof maybeErr.code === "string" && TRANSIENT_ERROR_CODE_RE.test(maybeErr.code)) return true;
  if (typeof maybeErr.message === "string" && TRANSIENT_ERROR_MESSAGE_RE.test(maybeErr.message)) {
    return true;
  }
  if (maybeErr.cause && typeof maybeErr.cause === "object") {
    const cause = maybeErr.cause as { code?: unknown; message?: unknown };
    if (typeof cause.code === "string" && TRANSIENT_ERROR_CODE_RE.test(cause.code)) return true;
    if (typeof cause.message === "string" && TRANSIENT_ERROR_MESSAGE_RE.test(cause.message)) {
      return true;
    }
  }
  return false;
}
const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const USER_CODE_RE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;

const DeviceAuthStartResponseSchema = z.object({
  device_code: z.string().trim().min(16, "device_code is missing").max(256),
  user_code: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .refine((value) => USER_CODE_RE.test(value), "Invalid user_code format"),
  verification_uri: z.string().trim().min(1),
  verification_uri_complete: z.string().trim().min(1),
  expires_in: z.number().finite().positive(),
  interval: z.number().finite().positive().optional(),
});

const DeviceAuthPollApprovedSchema = z.object({
  node_id: RelayNodeIdSchema,
  pairing_token: RelaySecretSchema,
  expires_at: z.string().nullable().optional(),
  relay_tier: z.string().optional(),
  relay_url: RelayOriginSchema,
  supabase_url: SupabaseUrlSchema,
  supabase_publishable_key: z.union([SupabaseAnonKeySchema, z.null(), z.undefined()]),
  env: z.string().trim().optional(),
});

const DeviceAuthPollErrorSchema = z.object({
  error: z.string().trim().min(1),
  retry_after: z.number().finite().positive().optional(),
});

/** Non-secret device pairing prompt metadata safe for stdout display and callbacks. */
export interface LoginDeviceAuthInfo {
  nodeId: string;
  consoleOrigin: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  expiresIn: number;
  interval: number;
}

export interface RunLoginOptions {
  homeDir: string;
  nodeId?: string;
  nodeName?: string;
  consoleUrl?: string;
  openBrowser?: boolean;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  keychain?: KeychainBackend;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  nowImpl?: () => number;
  openUrl?: (url: string) => void;
  onDeviceCode?: (info: LoginDeviceAuthInfo) => void;
}

/** Secret-free login result safe for both human terminal output and `--json`. */
export interface LoginResult {
  paired: true;
  nodeId: string;
  relayOrigin: string;
  remoteMcpUrl: string;
  supabaseOrigin: string;
  cloudEnv: CloudEnvName;
  tokenPrefix: string;
  cloudAccessTokenStored: false;
  keychainBackend: KeychainBackendKind;
  configPath: string;
}

/**
 * Validate and normalize a console URL to its canonical origin.
 * Allows HTTPS for remote consoles and HTTP strictly on loopback hosts for local tests.
 */
export function parseConsoleOrigin(input: string): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid --console-url format");
  }

  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--console-url must not contain embedded credentials"
    );
  }

  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());

  if (!isHttps && !isLoopbackHttp) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--console-url must use https:// (or http://127.0.0.1 / http://localhost for local tests)"
    );
  }

  if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--console-url must be an origin without path, query string, or fragment"
    );
  }

  return parsed.origin;
}

/**
 * Validate a verification URL returned by the pairing server before displaying or opening it.
 * Accepts HTTPS globally and HTTP strictly on loopback hosts for local tests.
 */
function parseVerificationUrl(input: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", `Invalid ${label} returned by pairing server`);
  }

  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `${label} must not contain embedded credentials`
    );
  }

  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());

  if (!isHttps && !isLoopbackHttp) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `${label} must use https:// (or http://127.0.0.1 / http://localhost for local tests)`
    );
  }

  return parsed.toString();
}

/**
 * @deprecated Legacy loopback callback URL builder retained for backwards compatibility.
 * `runLogin` now uses RFC 8628 device-code pairing (`/api/device-auth/start` & `/poll`).
 */
export function buildConsoleLoginUrl(params: {
  consoleOrigin: string;
  port: number;
  state: string;
  nodeId: string;
}): string {
  const origin = parseConsoleOrigin(params.consoleOrigin);
  const query = new URLSearchParams({
    cli_port: String(params.port),
    cli_state: params.state,
    node_id: params.nodeId,
  });
  return `${origin}/#console?${query.toString()}`;
}

function normalizeCloudEnv(raw: string | undefined, fallback: CloudEnvName): CloudEnvName {
  if (!raw) {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "prod") return "production";
  if (normalized === "dev") return "development";
  const parsed = CloudEnvNameSchema.safeParse(normalized);
  return parsed.success ? parsed.data : fallback;
}

function defaultNodeName(nodeId: string): string {
  const raw = os.hostname().trim().slice(0, 128);
  return raw.length > 0 ? raw : nodeId;
}

async function postJson(
  fetchImpl: typeof fetch,
  url: string,
  body: Record<string, unknown>,
  signal?: AbortSignal
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), REQUEST_TIMEOUT_MS);
  const onExternalAbort = () => timeoutController.abort();
  signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: timeoutController.signal,
    });
    const text = await response.text();
    let data: unknown = null;
    if (text.trim().length > 0) {
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        data = { error: text.slice(0, 200) };
      }
    }
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", onExternalAbort);
  }
}

function extractErrorMessage(data: unknown, fallback: string): string {
  if (typeof data === "object" && data !== null && "error" in data) {
    const err = (data as { error?: unknown }).error;
    if (typeof err === "string" && err.trim().length > 0) {
      return err.trim().slice(0, 200);
    }
  }
  return fallback;
}

/** Format the RFC 8628 device-code verification prompt for terminal stdout. */
export function formatDeviceCodePrompt(info: LoginDeviceAuthInfo): string {
  const minutes = Math.max(1, Math.round(info.expiresIn / 60));
  return [
    `Pairing node "${info.nodeId}" with ${info.consoleOrigin}`,
    `User code:   ${info.userCode}`,
    `Verify URL:  ${info.verificationUriComplete}`,
    `Expires in:  ${minutes} min (${info.expiresIn}s)`,
    "Waiting for browser approval...",
  ].join("\n");
}

/**
 * Run RFC 8628 device-code pairing (`hansonhub login`):
 * - Calls `POST ${consoleOrigin}/api/device-auth/start` to obtain a short-lived user code.
 * - Works on both interactive desktops (optionally opening `verification_uri_complete`) and
 *   headless SSH / VPS sessions without binding any local HTTP callback port.
 * - Polls `POST ${consoleOrigin}/api/device-auth/poll`, respecting `interval`, `slow_down`,
 *   `authorization_pending`, `access_denied`, `expired_token`, and `invalid_grant`.
 * - Persists ONLY the revocable `hsn_node_...` `pairing_token` in the OS keychain (`relaySecret`)
 *   and public config in `config.json`. Never requests or stores operator Supabase tokens.
 */
export async function runLogin(options: RunLoginOptions): Promise<LoginResult> {
  const rawEnv = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const backend = options.keychain ?? resolveKeychainBackend(options.homeDir, rawEnv, platform);
  const mergedEnv = mergeConfigIntoEnv(options.homeDir, rawEnv, backend);
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleepImpl = options.sleepImpl ?? ((ms: number) => Bun.sleep(ms));
  const nowImpl = options.nowImpl ?? (() => Date.now());

  const consoleOrigin = parseConsoleOrigin(options.consoleUrl ?? DEFAULT_CONSOLE_ORIGIN);
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 600_000) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--timeout-ms must be an integer between 100 and 600000"
    );
  }

  const existingNodeId =
    options.nodeId ??
    ((mergedEnv.HANSONHUB_CLOUD_NODE_ID ?? "").trim() ||
      (mergedEnv.HANSONHUB_RELAY_NODE_ID ?? "").trim() ||
      undefined);
  const nodeId = existingNodeId
    ? RelayNodeIdSchema.parse(existingNodeId)
    : deriveDefaultNodeId();
  const nodeName = (options.nodeName ?? defaultNodeName(nodeId)).trim().slice(0, 128) || nodeId;

  const startUrl = `${consoleOrigin}/api/device-auth/start`;
  let startResponse: { ok: boolean; status: number; data: unknown };
  try {
    startResponse = await postJson(fetchImpl, startUrl, {
      node_id: nodeId,
      node_name: nodeName,
      platform: String(platform).slice(0, 64) || "unknown",
      daemon_version: CLI_VERSION.slice(0, 64) || "0.1.0",
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new HansonError(
      "INTERNAL_ERROR",
      `Failed to contact device pairing endpoint at ${startUrl}: ${detail}`
    );
  }

  if (!startResponse.ok) {
    const message = extractErrorMessage(
      startResponse.data,
      `HTTP ${startResponse.status} from device pairing start endpoint`
    );
    throw new HansonError(
      "INTERNAL_ERROR",
      `Unable to start device pairing: ${message}`
    );
  }

  const parsedStart = DeviceAuthStartResponseSchema.safeParse(startResponse.data);
  if (!parsedStart.success) {
    const issue = parsedStart.error.issues[0];
    const field = issue?.path.join(".") || "response";
    throw new HansonError(
      "VALIDATION_ERROR",
      `Invalid device pairing start response (${field}): ${issue?.message ?? "unexpected format"}`
    );
  }

  const start = parsedStart.data;
  const verificationUri = parseVerificationUrl(start.verification_uri, "verification_uri");
  const verificationUriComplete = parseVerificationUrl(
    start.verification_uri_complete,
    "verification_uri_complete"
  );
  const intervalSeconds = start.interval ?? DEFAULT_DEVICE_POLL_INTERVAL_SECONDS;
  let pollIntervalMs = Math.max(100, Math.round(intervalSeconds * 1000));

  const deviceInfo: LoginDeviceAuthInfo = {
    nodeId,
    consoleOrigin,
    userCode: start.user_code,
    verificationUri,
    verificationUriComplete,
    expiresIn: start.expires_in,
    interval: intervalSeconds,
  };

  options.onDeviceCode?.(deviceInfo);

  if (options.openBrowser !== false && rawEnv.CI !== "true") {
    options.openUrl?.(verificationUriComplete);
  }

  const effectiveTimeoutMs = Math.min(timeoutMs, Math.round(start.expires_in * 1000));
  const deadline = nowImpl() + effectiveTimeoutMs;
  const pollUrl = `${consoleOrigin}/api/device-auth/poll`;
  let consecutiveTransientFailures = 0;
  let skipNextIntervalSleep = false;

  while (true) {
    const remainingMs = deadline - nowImpl();
    if (remainingMs <= 0) {
      throw new HansonError(
        "INTERNAL_ERROR",
        `Login timed out after ${Math.max(1, Math.round(effectiveTimeoutMs / 1000))}s waiting for device authorization`
      );
    }

    if (skipNextIntervalSleep) {
      skipNextIntervalSleep = false;
    } else {
      const waitMs = Math.min(pollIntervalMs, remainingMs);
      await sleepImpl(waitMs);
    }

    if (nowImpl() >= deadline) {
      throw new HansonError(
        "INTERNAL_ERROR",
        `Login timed out after ${Math.max(1, Math.round(effectiveTimeoutMs / 1000))}s waiting for device authorization`
      );
    }

    let pollResponse: { ok: boolean; status: number; data: unknown };
    try {
      pollResponse = await postJson(fetchImpl, pollUrl, {
        device_code: start.device_code,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      if (isTransientPollError(err) && consecutiveTransientFailures < MAX_CONSECUTIVE_POLL_RETRIES) {
        consecutiveTransientFailures += 1;
        const backoffRemainingMs = deadline - nowImpl();
        if (backoffRemainingMs <= 0) {
          throw new HansonError(
            "INTERNAL_ERROR",
            `Login timed out after ${Math.max(1, Math.round(effectiveTimeoutMs / 1000))}s waiting for device authorization`
          );
        }
        const backoffMs = Math.min(
          pollIntervalMs * Math.pow(2, consecutiveTransientFailures - 1),
          backoffRemainingMs
        );
        await sleepImpl(backoffMs);
        skipNextIntervalSleep = true;
        continue;
      }
      throw new HansonError(
        "INTERNAL_ERROR",
        `Failed to poll device pairing endpoint at ${pollUrl}: ${detail}`
      );
    }

    if (pollResponse.ok) {
      consecutiveTransientFailures = 0;
      const approved = DeviceAuthPollApprovedSchema.safeParse(pollResponse.data);
      if (!approved.success) {
        const issue = approved.error.issues[0];
        const field = issue?.path.join(".") || "response";
        throw new HansonError(
          "VALIDATION_ERROR",
          `Invalid device pairing approval response (${field}): ${issue?.message ?? "unexpected format"}`
        );
      }

      const payload = approved.data;
      const currentConfig = readLocalConfig(options.homeDir);
      const resolvedAnonKey =
        payload.supabase_publishable_key ??
        currentConfig.supabaseAnonKey ??
        (mergedEnv.HANSONHUB_SUPABASE_ANON_KEY ?? "").trim();
      const parsedAnonKey = SupabaseAnonKeySchema.safeParse(resolvedAnonKey);
      if (!parsedAnonKey.success) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Device pairing approval did not include a valid supabase_publishable_key"
        );
      }

      const cloudEnv = normalizeCloudEnv(payload.env, currentConfig.cloudEnv ?? "production");

      writeLocalConfig(options.homeDir, {
        ...currentConfig,
        relayUrl: payload.relay_url,
        relayNodeId: payload.node_id,
        supabaseUrl: payload.supabase_url,
        supabaseAnonKey: parsedAnonKey.data,
        cloudNodeId: payload.node_id,
        cloudEnv,
      });

      // Persist ONLY the revocable node pairing token in the OS Keychain.
      // Never request or retain operator Supabase access/refresh tokens.
      // Restore prior config if keychain persistence fails so existing local state stays consistent.
      try {
        backend.setSecret("relaySecret", payload.pairing_token);
      } catch (err) {
        writeLocalConfig(options.homeDir, currentConfig);
        throw err;
      }
      backend.deleteSecret("cloudAccessToken");

      const remoteMcpUrl = buildRemoteMcpUrl(payload.relay_url, payload.node_id);
      return {
        paired: true,
        nodeId: payload.node_id,
        relayOrigin: payload.relay_url,
        remoteMcpUrl,
        supabaseOrigin: payload.supabase_url,
        cloudEnv,
        tokenPrefix: maskPairingToken(payload.pairing_token),
        cloudAccessTokenStored: false,
        keychainBackend: backend.kind,
        configPath: getConfigPath(options.homeDir),
      };
    }

    if (
      TRANSIENT_POLL_HTTP_STATUSES.has(pollResponse.status) &&
      consecutiveTransientFailures < MAX_CONSECUTIVE_POLL_RETRIES
    ) {
      consecutiveTransientFailures += 1;
      const backoffRemainingMs = deadline - nowImpl();
      if (backoffRemainingMs <= 0) {
        throw new HansonError(
          "INTERNAL_ERROR",
          `Login timed out after ${Math.max(1, Math.round(effectiveTimeoutMs / 1000))}s waiting for device authorization`
        );
      }
      const backoffMs = Math.min(
        pollIntervalMs * Math.pow(2, consecutiveTransientFailures - 1),
        backoffRemainingMs
      );
      await sleepImpl(backoffMs);
      skipNextIntervalSleep = true;
      continue;
    }

    const parsedErr = DeviceAuthPollErrorSchema.safeParse(pollResponse.data);
    const errorCode = parsedErr.success ? parsedErr.data.error : "server_error";

    if (errorCode === "authorization_pending") {
      consecutiveTransientFailures = 0;
      continue;
    }

    if (errorCode === "slow_down") {
      consecutiveTransientFailures = 0;
      const retryAfterMs =
        parsedErr.success && parsedErr.data.retry_after !== undefined
          ? Math.round(parsedErr.data.retry_after * 1000)
          : undefined;
      pollIntervalMs =
        retryAfterMs !== undefined && retryAfterMs > pollIntervalMs
          ? retryAfterMs
          : pollIntervalMs + DEVICE_POLL_SLOW_DOWN_INCREMENT_MS;
      continue;
    }

    if (errorCode === "access_denied") {
      throw new HansonError(
        "FORBIDDEN",
        "Device pairing was denied in the browser."
      );
    }

    if (errorCode === "expired_token") {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Device pairing code expired before it was approved. Run hansonhub login again."
      );
    }

    if (errorCode === "invalid_grant") {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Device pairing code is invalid or was already consumed. Run hansonhub login again."
      );
    }

    throw new HansonError(
      "INTERNAL_ERROR",
      `Device pairing failed (HTTP ${pollResponse.status}): ${errorCode}`
    );
  }
}

/** Format secret-free device pairing confirmation output for terminal or `--json`. */
export function formatLoginResult(result: LoginResult, json = false): string {
  if (json) {
    return JSON.stringify(result, null, 2);
  }

  const command = resolveCliInvocation().displayCommand;
  const lines = [
    `Logged in and paired HansOnHub node "${result.nodeId}"`,
    `Supabase:    ${result.supabaseOrigin} (${result.cloudEnv})`,
    `Relay:       ${result.relayOrigin}`,
    `Remote MCP:  ${result.remoteMcpUrl}`,
    `Token:       ${result.tokenPrefix} (stored securely in ${result.keychainBackend})`,
    "Cloud sync:  uses the paired node credential (no operator token stored)",
    `Config file: ${result.configPath}`,
    `Next:        If already running, run "${command} stop". Then run "${command} up" to load this pairing.`,
  ];
  return lines.join("\n");
}

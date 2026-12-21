import crypto from "node:crypto";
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
import { deriveDefaultNodeId, maskPairingToken } from "./pair.ts";

export const DEFAULT_CONSOLE_ORIGIN = "https://hansonhub.dev";
export const DEFAULT_LOGIN_TIMEOUT_MS = 180_000;
const MAX_CALLBACK_BODY_BYTES = 32 * 1024;
const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

const OptionalAccessTokenSchema = z
  .string()
  .trim()
  .min(16, "accessToken must be at least 16 characters")
  .max(4096, "accessToken exceeds maximum length")
  .refine((value) => !/\s/.test(value), "accessToken must not contain whitespace");

const LoginCallbackPayloadSchema = z.object({
  state: z.string().trim().min(1, "state is required").max(256),
  nodeId: RelayNodeIdSchema,
  pairingToken: RelaySecretSchema,
  relayUrl: RelayOriginSchema,
  supabaseUrl: SupabaseUrlSchema,
  supabaseAnonKey: SupabaseAnonKeySchema,
  accessToken: z
    .union([OptionalAccessTokenSchema, z.literal(""), z.null(), z.undefined()])
    .transform((value) => (typeof value === "string" && value.length > 0 ? value : undefined)),
  cloudEnv: CloudEnvNameSchema.optional(),
});

export interface LoginListeningInfo {
  port: number;
  state: string;
  nodeId: string;
  consoleOrigin: string;
  loginUrl: string;
}

export interface RunLoginOptions {
  homeDir: string;
  nodeId?: string;
  consoleUrl?: string;
  openBrowser?: boolean;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  keychain?: KeychainBackend;
  openUrl?: (url: string) => void;
  onListening?: (info: LoginListeningInfo) => void;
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
  cloudAccessTokenStored: boolean;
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

/** Build the browser console pairing URL targeting the ephemeral loopback callback port. */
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

function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) {
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

function buildCorsHeaders(allowedOrigin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Private-Network": "true",
    "Access-Control-Max-Age": "60",
    Vary: "Origin",
    "Cache-Control": "no-store",
  };
}

function jsonCallbackResponse(
  status: number,
  body: Record<string, unknown>,
  corsOrigin?: string
): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...(corsOrigin ? buildCorsHeaders(corsOrigin) : { Vary: "Origin" }),
  };
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Run 1-command per-user browser pairing (`hansonhub login`):
 * starts an ephemeral `127.0.0.1:0` callback server guarded by strict `Origin` matching
 * and a 32-byte constant-time `state` nonce, persists non-secret metadata to `config.json`,
 * and saves `relaySecret` (+ optional `cloudAccessToken`) strictly in the OS Keychain.
 */
export async function runLogin(options: RunLoginOptions): Promise<LoginResult> {
  const rawEnv = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const backend = options.keychain ?? resolveKeychainBackend(options.homeDir, rawEnv, platform);
  const mergedEnv = mergeConfigIntoEnv(options.homeDir, rawEnv, backend);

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
  const defaultNodeId = existingNodeId
    ? RelayNodeIdSchema.parse(existingNodeId)
    : deriveDefaultNodeId();

  const expectedState = crypto.randomBytes(32).toString("hex");
  let settled = false;
  let resolveLogin: ((result: LoginResult) => void) | null = null;
  let rejectLogin: ((err: Error) => void) | null = null;

  const completionPromise = new Promise<LoginResult>((resolve, reject) => {
    resolveLogin = resolve;
    rejectLogin = reject;
  });

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== "/callback") {
        return jsonCallbackResponse(404, {
          error: { code: "VALIDATION_ERROR", message: "Not found" },
        });
      }

      const method = request.method.toUpperCase();
      if (method !== "OPTIONS" && method !== "POST") {
        return jsonCallbackResponse(405, {
          error: { code: "VALIDATION_ERROR", message: "Method not allowed" },
        });
      }

      // Strictly enforce exact Origin match before acknowledging preflight or processing payloads.
      const requestOrigin = (request.headers.get("origin") ?? "").trim();
      if (requestOrigin !== consoleOrigin) {
        return jsonCallbackResponse(403, {
          error: { code: "FORBIDDEN", message: "Origin not allowed" },
        });
      }

      if (method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: buildCorsHeaders(consoleOrigin),
        });
      }

      if (settled) {
        return jsonCallbackResponse(
          409,
          { error: { code: "VALIDATION_ERROR", message: "Login callback already completed" } },
          consoleOrigin
        );
      }

      let rawBody: string;
      try {
        rawBody = await request.text();
      } catch {
        return jsonCallbackResponse(
          400,
          { error: { code: "VALIDATION_ERROR", message: "Unable to read callback body" } },
          consoleOrigin
        );
      }

      if (Buffer.byteLength(rawBody, "utf8") > MAX_CALLBACK_BODY_BYTES) {
        return jsonCallbackResponse(
          413,
          { error: { code: "VALIDATION_ERROR", message: "Callback payload too large" } },
          consoleOrigin
        );
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody) as unknown;
      } catch {
        return jsonCallbackResponse(
          400,
          { error: { code: "VALIDATION_ERROR", message: "Callback body must be valid JSON" } },
          consoleOrigin
        );
      }

      // Verify state nonce in constant time before validating or persisting any fields.
      const rawState =
        typeof parsedJson === "object" &&
        parsedJson !== null &&
        "state" in parsedJson &&
        typeof (parsedJson as { state?: unknown }).state === "string"
          ? (parsedJson as { state: string }).state.trim()
          : "";
      if (!rawState || !constantTimeEquals(rawState, expectedState)) {
        return jsonCallbackResponse(
          403,
          { error: { code: "FORBIDDEN", message: "Invalid login state nonce" } },
          consoleOrigin
        );
      }

      // Allow Portal to confirm listener readiness + state match before rotating pairing credentials.
      if (
        typeof parsedJson === "object" &&
        parsedJson !== null &&
        (parsedJson as { probe?: unknown }).probe === true
      ) {
        return jsonCallbackResponse(200, { ok: true, ready: true }, consoleOrigin);
      }

      const validated = LoginCallbackPayloadSchema.safeParse(parsedJson);
      if (!validated.success) {
        const firstIssue = validated.error.issues[0];
        const field = firstIssue?.path.join(".") || "payload";
        const message = firstIssue?.message ?? "Invalid callback payload";
        return jsonCallbackResponse(
          400,
          { error: { code: "VALIDATION_ERROR", message: `${field}: ${message}` } },
          consoleOrigin
        );
      }

      const payload = validated.data;
      const currentConfig = readLocalConfig(options.homeDir);
      const cloudEnv: CloudEnvName = payload.cloudEnv ?? currentConfig.cloudEnv ?? "production";

      try {
        writeLocalConfig(options.homeDir, {
          ...currentConfig,
          relayUrl: payload.relayUrl,
          relayNodeId: payload.nodeId,
          supabaseUrl: payload.supabaseUrl,
          supabaseAnonKey: payload.supabaseAnonKey,
          cloudNodeId: payload.nodeId,
          cloudEnv,
        });

        // Persist secrets strictly in the OS Keychain, never in config.json or stdout.
        backend.setSecret("relaySecret", payload.pairingToken);
        if (!payload.accessToken) {
          backend.deleteSecret("cloudAccessToken");
        } else {
          backend.setSecret("cloudAccessToken", payload.accessToken);
        }
      } catch (err) {
        const message =
          err instanceof HansonError ? err.message : "Failed to save pairing credentials locally";
        return jsonCallbackResponse(
          500,
          { error: { code: "INTERNAL_ERROR", message } },
          consoleOrigin
        );
      }

      const remoteMcpUrl = buildRemoteMcpUrl(payload.relayUrl, payload.nodeId);
      const result: LoginResult = {
        paired: true,
        nodeId: payload.nodeId,
        relayOrigin: payload.relayUrl,
        remoteMcpUrl,
        supabaseOrigin: payload.supabaseUrl,
        cloudEnv,
        tokenPrefix: maskPairingToken(payload.pairingToken),
        cloudAccessTokenStored: payload.accessToken !== undefined,
        keychainBackend: backend.kind,
        configPath: getConfigPath(options.homeDir),
      };

      settled = true;
      // Resolve after returning the HTTP 200 response so the browser receives clean confirmation.
      setTimeout(() => resolveLogin?.(result), 15);

      return jsonCallbackResponse(
        200,
        {
          ok: true,
          nodeId: payload.nodeId,
          remoteMcpUrl,
        },
        consoleOrigin
      );
    },
  });

  const boundPort = server.port;
  if (typeof boundPort !== "number" || boundPort <= 0) {
    server.stop(true);
    throw new HansonError("INTERNAL_ERROR", "Failed to bind loopback login callback port");
  }

  const loginUrl = buildConsoleLoginUrl({
    consoleOrigin,
    port: boundPort,
    state: expectedState,
    nodeId: defaultNodeId,
  });

  const timer = setTimeout(() => {
    if (!settled) {
      settled = true;
      rejectLogin?.(
        new HansonError(
          "INTERNAL_ERROR",
          `Login timed out after ${Math.round(timeoutMs / 1000)}s waiting for browser authorization`
        )
      );
    }
  }, timeoutMs);

  try {
    options.onListening?.({
      port: boundPort,
      state: expectedState,
      nodeId: defaultNodeId,
      consoleOrigin,
      loginUrl,
    });

    if (options.openBrowser !== false && rawEnv.CI !== "true") {
      options.openUrl?.(loginUrl);
    }

    return await completionPromise;
  } finally {
    clearTimeout(timer);
    server.stop(true);
  }
}

/** Format secret-free browser login confirmation output for terminal or `--json`. */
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
    `Cloud sync:  ${result.cloudAccessTokenStored ? "access token stored in keychain" : "uses the paired node credential"}`,
    `Config file: ${result.configPath}`,
    `Next:        If already running, run "${command} stop". Then run "${command} up" to load this pairing.`,
  ];
  return lines.join("\n");
}

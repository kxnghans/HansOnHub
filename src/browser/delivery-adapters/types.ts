import { realpathSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  getStagingRootDir,
  HansonError,
  isLoopbackOriginsAllowed,
  isSsrfBlockedHostname,
  type DownloadReceipt,
} from "../../contracts";

export type StorageAdapterFamily =
  | "local_synced"
  | "s3_compatible"
  | "webdav"
  | "custom_cli";

export type BuiltInStorageProvider =
  | "drive"
  | "icloud"
  | "dropbox"
  | "local"
  | "s3"
  | "r2"
  | "minio"
  | "gcs_s3"
  | "webdav"
  | "custom_cli";

export interface StorageProviderInfo {
  provider: string;
  family: StorageAdapterFamily;
  verification: "local" | "remote";
  description: string;
}

export interface DeliveryResult {
  provider: string;
  name: string;
  verified: "local" | "remote";
}

export const ENV_VAR_NAME_REGEX = /^[A-Z_][A-Z0-9_]*$/;

export const FORBIDDEN_SECRET_KEYS = new Set([
  "password",
  "passwd",
  "secret",
  "clientsecret",
  "token",
  "bearertoken",
  "apikey",
  "accesskey",
  "accesskeyid",
  "secretaccesskey",
  "authorization",
  "auth",
  "credentials",
  "credential",
  "privatekey",
]);

export const destinationConfigSchema = z.object({
  profile: z.string().min(1),
  client: z.string().min(1),
  origin: z.string().url(),
  provider: z.string().trim().min(1),
  folder: z.string().min(1).optional(),
  endpoint: z.string().trim().min(1).optional(),
  region: z.string().trim().min(1).optional(),
  usernameEnvVar: z.string().trim().regex(ENV_VAR_NAME_REGEX).optional(),
  passwordEnvVar: z.string().trim().regex(ENV_VAR_NAME_REGEX).optional(),
  bearerTokenEnvVar: z.string().trim().regex(ENV_VAR_NAME_REGEX).optional(),
  executable: z.string().trim().min(1).optional(),
  args: z.array(z.string()).optional(),
});

export type DestinationConfig = z.infer<typeof destinationConfigSchema>;

export interface StorageValidationOptions {
  allowLoopback?: boolean;
  env?: Record<string, string | undefined>;
  allowedExecutables?: readonly string[];
}

export interface ExecFileResult {
  stdout: string;
  stderr: string;
}

export type ExecFileImpl = (
  file: string,
  args: readonly string[],
  options: {
    signal?: AbortSignal;
    timeout?: number;
    windowsHide?: boolean;
    env?: NodeJS.ProcessEnv;
    maxBuffer?: number;
  },
) => Promise<ExecFileResult>;

export type FetchImpl = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface DeliverOptions extends StorageValidationOptions {
  fetchImpl?: FetchImpl;
  execFileImpl?: ExecFileImpl;
}

export interface StorageDeliveryContext {
  home: string;
  sourcePath: string;
  deliveryName: string;
  receipt: DownloadReceipt;
  target: DestinationConfig;
  signal: AbortSignal;
  allowed: () => boolean;
  allowLoopback?: boolean;
  env: Record<string, string | undefined>;
  allowedExecutables?: readonly string[];
  fetchImpl?: FetchImpl;
  execFileImpl?: ExecFileImpl;
}

export interface StorageAdapter {
  readonly family: StorageAdapterFamily;
  readonly providers: readonly string[];
  readonly verification: "local" | "remote";
  readonly description: string;
  validate(target: DestinationConfig, options?: StorageValidationOptions): DestinationConfig;
  deliver(ctx: StorageDeliveryContext): Promise<DeliveryResult>;
}

/**
 * Reject raw credential or secret keys in destination config objects before Zod strips them.
 */
export function assertNoForbiddenSecretFields(raw: unknown): void {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HansonError("VALIDATION_ERROR", "Destination config must be a JSON object.");
  }
  for (const key of Object.keys(raw as Record<string, unknown>)) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (FORBIDDEN_SECRET_KEYS.has(normalized)) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `Raw credential field "${key}" is forbidden in destinations.json. Use an env-var reference instead.`,
        { reasonCode: "RAW_SECRET_FORBIDDEN" },
      );
    }
  }
}

/**
 * Strictly validate an outbound storage endpoint URL.
 * Enforces HTTPS-only, rejects embedded credentials, and blocks loopback/RFC1918/link-local
 * SSRF targets (permitting loopback only when explicitly opted in via options or env).
 */
export function assertSafeOutboundOrigin(
  rawUrl: string,
  options?: {
    allowLoopback?: boolean;
    env?: Record<string, string | undefined>;
  },
): { origin: string; url: URL } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid storage endpoint URL.", {
      reasonCode: "INVALID_ENDPOINT",
    });
  }

  if (parsed.protocol !== "https:") {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Storage endpoints must use https:// (plain http:// is forbidden).",
      { reasonCode: "HTTPS_REQUIRED" },
    );
  }

  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Embedded credentials in storage endpoint URLs are forbidden.",
      { reasonCode: "URL_CREDENTIALS_FORBIDDEN" },
    );
  }

  if (parsed.search || parsed.hash) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Storage endpoint URLs must not include query strings or fragments.",
      { reasonCode: "INVALID_ENDPOINT" },
    );
  }

  const allowLoopback =
    options?.allowLoopback ?? isLoopbackOriginsAllowed(options?.env ?? process.env);

  if (isSsrfBlockedHostname(parsed.hostname, { allowLoopback })) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "SSRF_BLOCKED: Loopback, link-local, and private network storage endpoints are blocked.",
      { reasonCode: "SSRF_BLOCKED" },
    );
  }

  return { origin: parsed.origin, url: parsed };
}

/**
 * Ensure the staged source file resolves strictly inside `<home>/staging` to prevent symlink escapes.
 */
export function assertSourceInsideStaging(home: string, stagingRelativePath: string): string {
  const stagingRoot = realpathSync(getStagingRootDir(home));
  const candidate = path.resolve(stagingRoot, stagingRelativePath);
  const resolved = realpathSync(candidate);
  const rootPrefix = stagingRoot.endsWith(path.sep) ? stagingRoot : stagingRoot + path.sep;
  if (!resolved.startsWith(rootPrefix)) {
    throw new HansonError("FORBIDDEN", "Staged source path escapes the staging root.", {
      reasonCode: "STAGING_ESCAPE",
    });
  }
  return resolved;
}

/**
 * Adaptive transfer timeout: at least 2 min, scaling up to 20 min for 637 MB–1 GiB+ objects.
 */
export function safeStorageTimeoutMs(bytes: number): number {
  return Math.max(
    120_000,
    Math.min(20 * 60_000, Math.ceil(Math.max(0, bytes) / (256 * 1024)) * 1_000),
  );
}

export function assertTransferAuthorized(ctx: Pick<StorageDeliveryContext, "allowed" | "signal">): void {
  if (!ctx.allowed() || ctx.signal.aborted) {
    throw new HansonError("FEATURE_DISABLED", "Transfer revoked.");
  }
}

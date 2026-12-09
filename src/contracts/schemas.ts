import { z } from "zod";
import type { ScalarDetailValue } from "./types";

/**
 * Canonical error codes shared across policy evaluation, browser enforcement,
 * HTTP API responses, MCP tool errors, and CLI diagnostics.
 */
export type HansonErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "ORIGIN_NOT_ALLOWED"
  | "APPROVAL_REQUIRED"
  | "APPROVAL_INVALID"
  | "TAB_OWNERSHIP_VIOLATION"
  | "PROFILE_NOT_FOUND"
  | "PROFILE_ALREADY_EXISTS"
  | "CLIENT_NOT_FOUND"
  | "POLICY_NOT_FOUND"
  | "BROWSER_UNAVAILABLE"
  | "SESSION_EXPIRED"
  | "VALIDATION_ERROR"
  | "INTERNAL_ERROR";

const ERROR_HTTP_STATUS: Record<HansonErrorCode, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  ORIGIN_NOT_ALLOWED: 403,
  APPROVAL_REQUIRED: 409,
  APPROVAL_INVALID: 403,
  TAB_OWNERSHIP_VIOLATION: 403,
  PROFILE_NOT_FOUND: 404,
  PROFILE_ALREADY_EXISTS: 409,
  CLIENT_NOT_FOUND: 404,
  POLICY_NOT_FOUND: 404,
  BROWSER_UNAVAILABLE: 503,
  SESSION_EXPIRED: 401,
  VALIDATION_ERROR: 400,
  INTERNAL_ERROR: 500,
};

/**
 * Structured domain error safe to serialize across HTTP/MCP boundaries.
 * Callers must never place secrets, tokens, or raw page content into message or details.
 */
export class HansonError extends Error {
  public readonly code: HansonErrorCode;
  public readonly httpStatus: number;
  public readonly details?: Record<string, ScalarDetailValue>;

  constructor(
    code: HansonErrorCode,
    message: string,
    details?: Record<string, ScalarDetailValue>
  ) {
    super(message);
    this.name = "HansonError";
    this.code = code;
    this.httpStatus = ERROR_HTTP_STATUS[code];
    this.details = details;
  }
}

export function isHansonError(value: unknown): value is HansonError {
  return value instanceof HansonError;
}

/**
 * Parse an http/https URL string and return its canonical origin (scheme + host + port).
 * Rejects embedded credentials and non-HTTP schemes to keep origin matching unambiguous.
 */
export function parseCanonicalOrigin(input: string): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid URL or origin format");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Only http:// and https:// origins are permitted"
    );
  }

  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Credentials in URLs are not permitted"
    );
  }

  return parsed.origin;
}

/**
 * Normalize a WebSocket URL (`ws://` or `wss://`) onto its corresponding HTTP(S) origin
 * so WebSocket connections follow the exact same canonical origin allowlist as HTTP requests.
 */
export function parseWebSocketCanonicalOrigin(input: string): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid WebSocket URL format");
  }

  if (parsed.username || parsed.password) {
    throw new HansonError("VALIDATION_ERROR", "Credentials in URLs are not permitted");
  }

  if (parsed.protocol === "ws:") {
    parsed.protocol = "http:";
    return parsed.origin;
  }

  if (parsed.protocol === "wss:") {
    parsed.protocol = "https:";
    return parsed.origin;
  }

  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    return parsed.origin;
  }

  throw new HansonError(
    "VALIDATION_ERROR",
    "Only ws://, wss://, http://, and https:// origins are permitted for WebSocket checks"
  );
}

// Profile IDs map to directories, so they are lowercased to keep case-insensitive
// filesystems (Windows, default macOS) from aliasing two IDs onto one profile dir.
export const SafeIdentifierSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/, "Must be 1-64 alphanumeric, hyphen, or underscore characters");

export const DisplayNameSchema = z.string().trim().min(1).max(80);

export const InteractModeSchema = z.enum(["deny", "approve", "allow"]);

export const InteractActionTypeSchema = z.enum(["click", "fill", "select", "press", "submit"]);

export const OriginInputSchema = z.string().trim().min(1).transform((raw, ctx) => {
  try {
    return parseCanonicalOrigin(raw);
  } catch (err) {
    ctx.addIssue({
      code: "custom",
      message: err instanceof Error ? err.message : "Invalid origin",
    });
    return z.NEVER;
  }
});

export const HttpUrlInputSchema = z.string().trim().min(1).refine((raw) => {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}, "Must be a valid http:// or https:// URL without embedded credentials");

// --- Admin / Dashboard API Input Schemas ---

export const CreateProfileInputSchema = z.object({
  id: SafeIdentifierSchema.optional(),
  name: DisplayNameSchema,
});

export const LaunchProfileInputSchema = z.object({
  headless: z.boolean().optional(),
  initialUrl: HttpUrlInputSchema.optional(),
});

export const CreateClientInputSchema = z.object({
  name: DisplayNameSchema,
});

export const GrantPolicyInputSchema = z.object({
  clientId: z.string().trim().min(1),
  profileId: SafeIdentifierSchema,
  origin: OriginInputSchema,
  readAllowed: z.boolean().default(true),
  interactMode: InteractModeSchema.default("deny"),
  expiresAt: z.string().datetime().nullable().optional(),
});

export const RevokePolicyInputSchema = z.object({
  clientId: z.string().trim().min(1),
  profileId: SafeIdentifierSchema,
  origin: OriginInputSchema,
});

export const TelemetryUpdateInputSchema = z.object({
  telemetryEnabled: z.boolean(),
});

export const ResetGuestDataInputSchema = z.object({
  confirm: z.literal("RESET_LOCAL_DATA"),
});

// --- Lean MCP Tool Input Schemas ---

export const SessionStatusInputSchema = z.object({
  profileId: SafeIdentifierSchema,
  origin: OriginInputSchema.optional(),
});

export const NavigateInputSchema = z.object({
  profileId: SafeIdentifierSchema,
  url: HttpUrlInputSchema,
});

export const ReadPageInputSchema = z.object({
  profileId: SafeIdentifierSchema,
  maxTextChars: z.number().int().min(256).max(65536).optional(),
  maxSnapshotChars: z.number().int().min(256).max(65536).optional(),
  includeSnapshot: z.boolean().optional(),
});

export const ScreenshotInputSchema = z.object({
  profileId: SafeIdentifierSchema,
  format: z.enum(["png", "jpeg"]).optional(),
  quality: z.number().int().min(10).max(100).optional(),
  maxBytes: z.number().int().min(4096).max(4 * 1024 * 1024).optional(),
});

/**
 * Shared Zod field shape for the MCP `interact` tool (accepts ergonomic `"type"` alias for `"fill"`).
 */
export const InteractToolInputShape = {
  profileId: SafeIdentifierSchema,
  type: z.enum(["click", "fill", "type", "select", "press", "submit"]),
  selector: z.string().trim().min(1).max(512),
  value: z.string().max(4096).optional(),
  key: z.string().max(64).optional(),
  approvalId: z.string().trim().min(1).max(128).optional(),
};

export const InteractInputSchema = z.object(InteractToolInputShape);

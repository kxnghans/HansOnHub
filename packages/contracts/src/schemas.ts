import { z } from "zod";
import {
  classifySsrfHostname,
  isSsrfBlockedHostname,
  type SsrfHostClassification,
} from "./ssrf-pure";

export { classifySsrfHostname, isSsrfBlockedHostname, type SsrfHostClassification };
import { parsePolicyOrigin } from "./origin-scope";
import type { ScalarDetailValue } from "./types";

/**
 * Runtime-agnostic error codes and Zod schemas shared across daemon, relay, and Portal.
 */
export type HansonErrorCode =
  | "OFFLINE_EMULATED" | "BROWSER_NAV_ERROR"
  | "REQUEST_ABORTED" | "UNKNOWN_OUTCOME" | "STALE_REF" | "FEATURE_DISABLED" | "PROFILE_PAUSED" | "HUMAN_ACTIVE"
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
  | "BLOCKED_BY_OVERLAY"
  | "ELEMENT_NOT_INTERACTABLE"
  | "SELECTOR_AMBIGUOUS"
  | "VALIDATION_ERROR"
  | "INTERNAL_ERROR";

const ERROR_HTTP_STATUS: Record<HansonErrorCode, number> = {
  OFFLINE_EMULATED: 409, BROWSER_NAV_ERROR: 502,
  REQUEST_ABORTED: 499, UNKNOWN_OUTCOME: 409, STALE_REF: 409, FEATURE_DISABLED: 403, PROFILE_PAUSED: 409, HUMAN_ACTIVE: 409,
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
  BLOCKED_BY_OVERLAY: 422,
  ELEMENT_NOT_INTERACTABLE: 422,
  SELECTOR_AMBIGUOUS: 422,
  VALIDATION_ERROR: 400,
  INTERNAL_ERROR: 500,
};

/**
 * Structured domain error safe to serialize across HTTP/MCP boundaries.
 * Callers must never place secrets, tokens, or raw page content into message or details.
 */
export type ErrorDetailValue =
  | ScalarDetailValue
  | ReadonlyArray<{ readonly [key: string]: ScalarDetailValue | undefined }>;

export class HansonError extends Error {
  public readonly code: HansonErrorCode;
  public readonly httpStatus: number;
  public readonly details?: Record<string, ErrorDetailValue>;

  constructor(
    code: HansonErrorCode,
    message: string,
    details?: Record<string, ErrorDetailValue>,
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

/** Return true only when explicit local dev/E2E loopback opt-in is set in `env`. */
export function isLoopbackOriginsAllowed(env: Record<string, string | undefined> = {}): boolean {
  return env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS?.trim() === "1";
}

/**
 * Runtime-free absolute filesystem path check supporting POSIX (`/foo`),
 * Windows drive (`C:\foo`, `C:/foo`), and UNC (`\\server\share`) paths.
 */
export function isAbsoluteFilesystemPath(value: string): boolean {
  if (value.length === 0 || value.includes("\0")) {
    return false;
  }
  return (
    value.startsWith("/") ||
    /^[a-zA-Z]:[\\/]/.test(value) ||
    value.startsWith("\\\\")
  );
}

/**
 * Parse an http/https URL string and return its canonical origin (scheme + host + port).
 * Rejects embedded credentials, non-HTTP schemes, and SSRF loopback/private/link-local hosts
 * (allowing loopback only when `options.allowLoopback` is explicitly true).
 */
export function parseCanonicalOrigin(
  input: string,
  options?: { allowLoopback?: boolean },
): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid URL or origin format");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Only http:// and https:// origins are permitted",
    );
  }

  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Credentials in URLs are not permitted",
    );
  }

  if (isSsrfBlockedHostname(parsed.hostname, options)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "SSRF_BLOCKED: Loopback, link-local, and private network origins are blocked",
      { reasonCode: "SSRF_BLOCKED" },
    );
  }

  return parsed.origin;
}

/**
 * Normalize a WebSocket URL (`ws://` or `wss://`) onto its corresponding HTTP(S) origin
 * so WebSocket connections follow the exact same canonical origin allowlist and SSRF checks.
 */
export function parseWebSocketCanonicalOrigin(
  input: string,
  options?: { allowLoopback?: boolean },
): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid WebSocket URL format");
  }

  if (parsed.username || parsed.password) {
    throw new HansonError("VALIDATION_ERROR", "Credentials in URLs are not permitted");
  }

  if (isSsrfBlockedHostname(parsed.hostname, options)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "SSRF_BLOCKED: Loopback, link-local, and private network origins are blocked",
      { reasonCode: "SSRF_BLOCKED" },
    );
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
    "Only ws://, wss://, http://, and https:// origins are permitted for WebSocket checks",
  );
}

/**
 * Validate a local Chromium CDP endpoint URL for unmanaged external profile attachment.
 * Restricts CDP connections strictly to loopback hosts without embedded credentials.
 */
export function parseLoopbackCdpUrl(input: string): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid CDP URL format");
  }

  if (
    parsed.protocol !== "http:" &&
    parsed.protocol !== "https:" &&
    parsed.protocol !== "ws:" &&
    parsed.protocol !== "wss:"
  ) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "CDP URL must use http://, https://, ws://, or wss://",
    );
  }

  if (parsed.username || parsed.password) {
    throw new HansonError("VALIDATION_ERROR", "Credentials in CDP URLs are not permitted");
  }

  if (classifySsrfHostname(parsed.hostname) !== "loopback") {
    throw new HansonError(
      "VALIDATION_ERROR",
      "External CDP attachment is restricted strictly to loopback hosts (127.0.0.1, localhost, [::1])",
    );
  }

  return parsed.toString().replace(/\/+$/, "");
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

export const ProfileBrowseModeSchema = z.enum(["locked", "open_browsing"]);

export const ClientScopeModeSchema = z.enum(["none", "some", "all_non_protected"]);

/** Wire and proposal fields only accept canonical tiers. Action rules also accept legacy aliases. */
export const CanonicalPermissionTierSchema = z.enum(["auto", "ask", "block"]);
export const PermissionTierSchema = z.preprocess((value) => {
  if (typeof value === "string") {
    const v = value.trim().toLowerCase();
    if (v === "allow") return "auto";
    if (v === "approve") return "ask";
    if (v === "deny") return "block";
  }
  return value;
}, CanonicalPermissionTierSchema);
export type PermissionTier = z.infer<typeof PermissionTierSchema>;

export const ApprovalDecisionSchema = z.enum(["approved", "denied"]);
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;

export const ProposalStatusSchema = z.enum(["pending", ...ApprovalDecisionSchema.options, "expired"]);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

export const ApprovalStatusSchema = z.enum(["pending", ...ApprovalDecisionSchema.options, "consumed", "expired"]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const VaultHealthStateSchema = z.enum(["not_installed", "needs_setup", "locked", "ready"]);
export type VaultHealthState = z.infer<typeof VaultHealthStateSchema>;

export const ActionCategorySchema = z.enum([
  "read",
  "scroll",
  "screenshot",
  "click",
  "fill",
  "select",
  "press",
  "submit",
  "wait",
  "dialog",
  "evaluate",
  "upload",
  "download",
  "password_change",
  "account_delete",
]);

export const ProposableActionCategorySchema = ActionCategorySchema.exclude(["password_change", "account_delete"]);

export const ActionRuleMapSchema = z.partialRecord(ActionCategorySchema, PermissionTierSchema);

export const KeyModifierSchema = z.enum(["Alt", "Control", "Meta", "Shift"]);

export const NavigateActionSchema = z.enum(["goto", "back", "forward", "reload"]);

export const FormFieldInputSchema = z
  .object({
    ref: z.string().regex(/^@e[0-9]+$/).optional(),
    selector: z.string().trim().min(1).max(512).optional(),
    value: z.string().max(16_384).optional(),
    type: z.enum(["fill", "select", "check", "uncheck"]).optional(),
  })
  .strict();

export const COMPLETE_FORM_FIELD_INPUT_TYPES = [
  "text",
  "password",
  "ssn",
  "cvv",
  "tel",
  "date",
  "select",
] as const;
export type CompleteFormFieldInputType = (typeof COMPLETE_FORM_FIELD_INPUT_TYPES)[number];
export const CompleteFormFieldInputTypeSchema = z.enum(COMPLETE_FORM_FIELD_INPUT_TYPES);

const FORM_FIELD_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

export const CompleteFormFieldSpecSchema = z
  .object({
    fieldId: z.string().trim().min(1).max(64).regex(FORM_FIELD_ID_PATTERN),
    ref: z.string().regex(/^@e[0-9]+$/).optional(),
    label: z.string().trim().min(1).max(120),
    inputType: CompleteFormFieldInputTypeSchema,
    mask: z.string().max(64).optional(),
    maxLength: z.number().int().min(1).max(4096).optional(),
    required: z.boolean().optional(),
    options: z.array(z.string().max(160)).max(100).optional(),
    sensitive: z.boolean().optional(),
    saveToVaultKey: z.string().trim().min(1).max(128).optional(),
  })
  .strict();
export type CompleteFormFieldSpec = z.infer<typeof CompleteFormFieldSpecSchema>;

export const RequestFormInputFieldSchema = z
  .object({
    ref: z.string().regex(/^@e[0-9]+$/),
    fieldId: z.string().trim().min(1).max(64).regex(FORM_FIELD_ID_PATTERN).optional(),
    label: z.string().trim().min(1).max(120),
    inputType: CompleteFormFieldInputTypeSchema,
    mask: z.string().max(64).optional(),
    maxLength: z.number().int().min(1).max(4096).optional(),
    required: z.boolean().optional(),
    options: z.array(z.string().max(160)).max(100).optional(),
    saveToVaultKey: z.string().trim().min(1).max(128).optional(),
  })
  .strict();
export type RequestFormInputField = z.infer<typeof RequestFormInputFieldSchema>;

/** Tier 2 `interact(type: "request_form_input")` action payload schema. */
export const RequestFormInputActionSchema = z
  .object({
    type: z.literal("request_form_input"),
    fields: z.array(RequestFormInputFieldSchema).min(1).max(20),
    title: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().min(1).max(400).optional(),
    saveToVaultEligible: z.boolean().optional().describe("Offer local vault save for two fields with saveToVaultKey username (text) and password (password)."),
  })
  .strict();
export type RequestFormInputAction = z.infer<typeof RequestFormInputActionSchema>;

export const InteractActionTypeSchema = z.enum([
  "click",
  "double_click",
  "hover",
  "right_click",
  "drag",
  "wheel",
  "copy",
  "paste",
  "print_to_pdf",
  "fill",
  "fill_form",
  "check",
  "uncheck",
  "select",
  "press",
  "submit",
  "wait",
  "scroll",
  "dialog",
  "evaluate",
  "upload_file",
  "capture_download",
  "cleanup_staged_file",
  "request_form_input",
]);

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

/** Accepts exact canonical origins or canonical wildcard base-domain origins (`https://*.example.com`). */
export const PolicyOriginInputSchema = z.string().trim().min(1).transform((raw, ctx) => {
  try {
    return parsePolicyOrigin(raw);
  } catch (err) {
    ctx.addIssue({
      code: "custom",
      message: err instanceof Error ? err.message : "Invalid policy origin",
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
  autoLaunch: z.boolean().optional(),
  isProtected: z.boolean().optional(),
  browseMode: ProfileBrowseModeSchema.optional(),
  stagingEnabled: z.boolean().optional(),
});

export const UpdateProfileInputSchema = z
  .object({
    name: DisplayNameSchema.optional(),
    autoLaunch: z.boolean().optional(),
    isProtected: z.boolean().optional(),
    browseMode: ProfileBrowseModeSchema.optional(),
    stagingEnabled: z.boolean().optional(),
  })
  .refine((val) => Object.keys(val).length > 0, "At least one profile field must be provided");

export const ProfileDirectorySchema = z.string().min(1).max(100)
  .regex(/^[\p{L}\p{N}_-][\p{L}\p{N} _.-]*$/u).refine((value) => !/[. ]$/.test(value));

export const DefaultBrowserSelectorSchema = z.enum([
  "auto",
  "chrome",
  "chrome-beta",
  "chrome-canary",
  "chrome-dev",
  "chromium",
  "edge",
  "brave",
  "vivaldi",
]);

export const AttachProfileInputSchema = z
  .object({
    id: SafeIdentifierSchema.optional(),
    name: DisplayNameSchema,
    cdpUrl: z
      .string()
      .trim()
      .min(1)
      .transform((raw, ctx) => {
        try {
          return parseLoopbackCdpUrl(raw);
        } catch (err) {
          ctx.addIssue({
            code: "custom",
            message: err instanceof Error ? err.message : "Invalid CDP URL",
          });
          return z.NEVER;
        }
      })
      .optional(),
    profileDirectory: ProfileDirectorySchema.optional(),
    userDataDir: z.string().trim().min(1).max(1024).optional(),
    defaultBrowser: DefaultBrowserSelectorSchema.optional(),
    autoLaunch: z.boolean().optional(),
    isProtected: z.boolean().optional(),
    browseMode: ProfileBrowseModeSchema.optional(),
    stagingEnabled: z.boolean().optional(),
  })
  .refine(
    (val) => {
      if (val.defaultBrowser) {
        return !val.userDataDir && !val.cdpUrl && !val.profileDirectory;
      }
      return (
        Boolean(val.userDataDir || val.cdpUrl) &&
        (!val.profileDirectory || (Boolean(val.userDataDir) && !val.cdpUrl))
      );
    },
    "Provide defaultBrowser, cdpUrl, or userDataDir (defaultBrowser cannot be combined with cdpUrl or userDataDir)",
  );

export const ClearCookiesInputSchema = z.object({
  origin: OriginInputSchema,
});

export const LaunchProfileInputSchema = z.object({
  browserPath: z.string().max(2048).refine(isAbsoluteFilesystemPath).optional(),
  headless: z.boolean().optional(),
  initialUrl: HttpUrlInputSchema.optional(),
});

export const CreateClientInputSchema = z.object({
  name: DisplayNameSchema,
  scopeMode: ClientScopeModeSchema.optional(),
});

export const UpdateClientScopeInputSchema = z.object({
  scopeMode: ClientScopeModeSchema,
});

export const PauseNodesInputSchema = z.object({
  paused: z.boolean(),
});

export const GrantPolicyInputSchema = z.object({
  clientId: z.string().trim().min(1),
  profileId: SafeIdentifierSchema,
  origin: PolicyOriginInputSchema,
  readAllowed: z.boolean().default(true),
  interactMode: InteractModeSchema.default("deny"),
  actionRules: ActionRuleMapSchema.optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

export const UpdatePolicyTierInputSchema = z.object({
  clientId: z.string().trim().min(1),
  profileId: SafeIdentifierSchema,
  origin: PolicyOriginInputSchema,
  readAllowed: z.boolean().default(true),
  interactMode: InteractModeSchema,
  actionRules: ActionRuleMapSchema.optional(),
});

export const PatchPolicyByIdInputSchema = z.object({
  readAllowed: z.boolean().optional(),
  interactMode: InteractModeSchema,
  actionRules: ActionRuleMapSchema.optional(),
});

export const ApplyCompanionPresetInputSchema = z.object({
  clientId: z.string().trim().min(1).optional(),
  clientIds: z.array(z.string().trim().min(1)).min(1).max(100).optional(),
  profileId: SafeIdentifierSchema,
  presetId: z.string().trim().min(1).max(64),
  readAllowed: z.boolean().default(true),
  interactMode: InteractModeSchema.optional(),
  companionInteractMode: InteractModeSchema.optional(),
  actionRules: ActionRuleMapSchema.optional(),
}).refine((input) => Boolean(input.clientId) !== Boolean(input.clientIds), {
  message: "Select either one client or a list of clients",
});

export const UpdateDefaultActionRulesInputSchema = z.object({
  defaultActionRules: ActionRuleMapSchema,
});

export const RevokePolicyInputSchema = z.object({
  clientId: z.string().trim().min(1),
  profileId: SafeIdentifierSchema,
  origin: PolicyOriginInputSchema,
});

export const TelemetryUpdateInputSchema = z.object({
  telemetryEnabled: z.boolean(),
});

export const ResetGuestDataInputSchema = z.object({
  confirm: z.literal("RESET_LOCAL_DATA"),
});

// --- Lean MCP Tool Input Schemas ---

export const SessionStatusInputSchema = z.object({
  waitForChallenge: SafeIdentifierSchema.optional(),
  profileId: SafeIdentifierSchema,
  origin: OriginInputSchema.optional(),
  tabId: SafeIdentifierSchema.optional(),
  popupIndex: z.number().int().min(0).max(16).optional(),
});

export const NavigateInputSchema = z.object({
  profileId: SafeIdentifierSchema,
  url: HttpUrlInputSchema.optional(),
  action: NavigateActionSchema.optional(),
  destinationRef: z.string().uuid().optional(),
  tabId: SafeIdentifierSchema.optional(),
});

export const ManageTabsInputSchema = z.object({
  profileId: SafeIdentifierSchema,
  action: z.enum(["list", "open", "switch", "close"]),
  taskId: z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/).describe("Optional opaque run label. Use the same label to list or close exact owned tabs. No URLs or personal information.").optional(),
  url: z.string().trim().url().max(2048).optional(),
  tabId: z.string().trim().min(1).max(128).optional(),
  confirmUnowned: z.boolean().optional(),
  activate: z.boolean().optional(),
  focus: z.boolean().describe("On action='switch', optionally bring the tab to the front in a visible browser when the operator is not active in another tab.").optional(),
  expectedOrigin: z
    .string()
    .trim()
    .url()
    .max(320)
    .refine(
      (value) => {
        try {
          const protocol = new URL(value).protocol;
          return protocol === "http:" || protocol === "https:";
        } catch {
          return false;
        }
      },
      { message: "expectedOrigin must use http:// or https://" },
    )
    .describe("Optional origin guard on action='close' to prevent closing a tab that navigated elsewhere.")
    .optional(),
});

export const ReadPageInputSchema = z.object({
  profileId: SafeIdentifierSchema,
  tabId: SafeIdentifierSchema.optional(),
  maxTextChars: z.number().int().min(256).max(65536).optional(),
  maxSnapshotChars: z.number().int().min(256).max(65536).optional(),
  includeSnapshot: z.boolean().optional(),
  popupIndex: z.number().int().min(0).max(16).optional(),
  query: z.string().trim().min(1).max(200).optional(),
  selector: z.string().trim().min(1).max(512).optional(),
});

export const InspectPageInputSchema = z.object({
  profileId: SafeIdentifierSchema,
  tabId: SafeIdentifierSchema.optional(),
  popupIndex: z.number().int().min(0).max(16).optional(),
  includeConsole: z.boolean().optional(),
  includeNetwork: z.boolean().optional(),
  consoleLevels: z.array(z.enum(["error", "warning", "info", "log", "debug"])).min(1).max(5).optional(),
  onlyFailedNetwork: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  clear: z.boolean().optional(),
  selector: z.string().trim().min(1).max(512).optional(),
  ref: z.string().regex(/^@e[0-9]+$/).optional(),
});

export const ScreenshotInputSchema = z.object({
  profileId: SafeIdentifierSchema,
  tabId: SafeIdentifierSchema.optional(),
  format: z.enum(["png", "jpeg"]).optional(),
  quality: z.number().int().min(10).max(100).optional(),
  maxBytes: z.number().int().min(4096).max(5 * 1024 * 1024 * 1024).optional(),
  popupIndex: z.number().int().min(0).max(16).optional(),
  fullPage: z.boolean().optional(),
  ref: z.string().regex(/^@e[0-9]+$/).optional(),
  selector: z.string().trim().min(1).max(512).optional(),
  saveToStaging: z.boolean().optional(),
  evidenceMode: z.boolean().optional(),
  destination: SafeIdentifierSchema.optional(),
});

/**
 * Shared Zod field shape for the MCP `interact` tool (accepts ergonomic `"type"` alias for `"fill"`
 * alongside pointer/fallback controls, atomic `fill_form`, `check`/`uncheck`, target-based `drag`,
 * rich `wait`, `dialog`, governed `evaluate`, `upload_file`, `capture_download`, and `print_to_pdf`).
 */
export const InteractToolInputShape = {
  destination: SafeIdentifierSchema.optional(),
  async: z.boolean().optional(),
  profileId: SafeIdentifierSchema,
  tabId: SafeIdentifierSchema.optional(),
  type: z.enum([
    "click",
    "double_click",
    "hover",
    "right_click",
    "drag",
    "wheel",
    "copy",
    "paste",
    "print_to_pdf",
    "fill",
    "fill_form",
    "check",
    "uncheck",
    "type",
    "select",
    "press",
    "submit",
    "wait",
    "scroll",
    "dialog",
    "evaluate",
    "upload_file",
    "capture_download",
    "cleanup_staged_file",
    "request_form_input",
  ]),
  ref: z.string().regex(/^@e[0-9]+$/).optional(),
  selector: z.string().trim().max(512).optional(),
  x: z.number().finite().min(0).max(10_000).optional(),
  y: z.number().finite().min(0).max(10_000).optional(),
  toX: z.number().finite().min(0).max(10_000).optional(),
  toY: z.number().finite().min(0).max(10_000).optional(),
  toRef: z.string().regex(/^@e[0-9]+$/).optional(),
  toSelector: z.string().trim().min(1).max(512).optional(),
  toText: z.string().trim().min(1).max(240).optional(),
  text: z.string().trim().max(240).optional(),
  textGone: z.string().trim().min(1).max(240).optional(),
  url: z.string().trim().min(1).max(512).optional(),
  timeMs: z.number().int().min(50).max(15_000).optional(),
  waitState: z.enum(["visible", "hidden", "attached", "detached"]).optional(),
  fields: z.array(FormFieldInputSchema).min(1).max(25).optional(),
  formFields: z.array(RequestFormInputFieldSchema).min(1).max(20).optional(),
  replaceChallengeId: z.string().trim().min(1).max(128).optional()
    .describe("Optional pending request_form_input challengeId to replace with only the remaining formFields."),
  clearChallengeId: z.string().trim().min(1).max(128).optional()
    .describe("Optional pending request_form_input challengeId to clear once all requested non-sensitive fields were answered in chat."),
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().min(1).max(400).optional(),
  saveToVaultEligible: z.boolean().optional().describe("Offer local vault save for two fields with saveToVaultKey username (text) and password (password)."),
  modifiers: z.array(KeyModifierSchema).max(4).optional(),
  promptText: z.string().max(1_024).optional(),
  expression: z.string().trim().min(1).max(4_096).optional(),
  button: z.enum(["left", "right", "middle"]).optional(),
  steps: z.number().int().min(1).max(50).optional(),
  value: z.string().max(16_384).optional(),
  key: z.string().max(64).optional(),
  approvalId: z.string().trim().min(1).max(128).optional(),
  timeoutMs: z.number().int().min(100).max(30_000).optional(),
  waitUntil: z.enum(["load", "domcontentloaded", "networkidle"]).optional(),
  dialogAction: z.enum(["accept", "dismiss"]).optional(),
  stagingPath: z.string().trim().min(1).max(512).optional(),
  stagingPaths: z.array(z.string().trim().min(1).max(512)).min(1).max(20).optional(),
  maxBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  popupIndex: z.number().int().min(0).max(16).optional(),
  containerRef: z.string().regex(/^@e[0-9]+$/).optional()
    .describe("Visible container ref for scroll or wheel. Use instead of containerSelector."),
  containerSelector: z.string().trim().min(1).max(512).optional()
    .describe("Unique visible container selector for scroll or wheel. Use instead of containerRef."),
  direction: z.enum(["down", "up", "top", "bottom"]).optional(),
  deltaY: z.number().int().min(-20_000).max(20_000).optional(),
  deltaX: z.number().int().min(-20_000).max(20_000).optional(),
  redact: z.boolean().optional(),
  settleMs: z.number().int().min(0).max(10_000).optional(),
  returnSnapshot: z.boolean().optional(),
};

export const InteractInputSchema = z.object(InteractToolInputShape);

export const DAEMON_LOG_SCOPES = ["live", "audit", "recovery", "watchdog"] as const;
export type DaemonLogScope = (typeof DAEMON_LOG_SCOPES)[number];
export const DaemonLogScopeSchema = z.enum(DAEMON_LOG_SCOPES);

export const DAEMON_LOG_MAX_LIMIT = 200;
export const DAEMON_LOG_MAX_SINCE_MINUTES = 43_200;

/** Bounded query filters for `read_daemon_logs` (SQLite diagnostic & audit scopes). */
export const ReadDaemonLogsInputSchema = z.object({
  lines: z.number().int().min(1).max(DAEMON_LOG_MAX_LIMIT).optional(),
  scope: DaemonLogScopeSchema.optional(),
  profileId: SafeIdentifierSchema.optional(),
  reasonCode: z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/).optional(),
  sinceMinutes: z.number().int().min(1).max(DAEMON_LOG_MAX_SINCE_MINUTES).optional(),
  limit: z.number().int().min(1).max(DAEMON_LOG_MAX_LIMIT).optional(),
});
export type ReadDaemonLogsInput = z.infer<typeof ReadDaemonLogsInputSchema>;

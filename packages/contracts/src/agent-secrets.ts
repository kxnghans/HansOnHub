import { z } from "zod";
import type { TriStateControlMode } from "./controls";
import { SafeIdentifierSchema } from "./schemas";

/** Built-in viewport presets for `set_viewport` MCP tool (always allowed, no permission toggle). */
export const VIEWPORT_PRESETS = ["mobile", "tablet", "desktop", "reset"] as const;
export type ViewportPreset = (typeof VIEWPORT_PRESETS)[number];

export const COLOR_SCHEMES = ["light", "dark", "no-preference"] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

export const REDUCED_MOTION_MODES = ["reduce", "no-preference"] as const;
export type ReducedMotionMode = (typeof REDUCED_MOTION_MODES)[number];

export const VIEWPORT_MIN_WIDTH = 240;
export const VIEWPORT_MAX_WIDTH = 3840;
export const VIEWPORT_MIN_HEIGHT = 240;
export const VIEWPORT_MAX_HEIGHT = 2160;
export const DEFAULT_VIEWPORT_WIDTH = 1280;
export const DEFAULT_VIEWPORT_HEIGHT = 800;

export const VIEWPORT_PRESET_SPECS: Readonly<
  Record<
    ViewportPreset,
    { width: number; height: number; isMobile: boolean; deviceScaleFactor: number; reset: boolean }
  >
> = {
  mobile: { width: 390, height: 844, isMobile: true, deviceScaleFactor: 2, reset: false },
  tablet: { width: 768, height: 1024, isMobile: true, deviceScaleFactor: 2, reset: false },
  desktop: { width: 1440, height: 900, isMobile: false, deviceScaleFactor: 1, reset: false },
  reset: {
    width: DEFAULT_VIEWPORT_WIDTH,
    height: DEFAULT_VIEWPORT_HEIGHT,
    isMobile: false,
    deviceScaleFactor: 1,
    reset: true,
  },
};

export interface SetViewportOptions {
  tabId?: string;
  width?: number;
  height?: number;
  preset?: ViewportPreset;
  is_mobile?: boolean;
  device_scale_factor?: number;
  popupIndex?: number;
  color_scheme?: ColorScheme;
  reducedMotion?: ReducedMotionMode;
  offline?: boolean;
  timezoneId?: string;
  locale?: string;
}

export interface ResolvedViewportSpec {
  width: number;
  height: number;
  preset: ViewportPreset | null;
  is_mobile: boolean;
  device_scale_factor: number;
  reset: boolean;
  popupIndex?: number;
  color_scheme?: ColorScheme;
  reducedMotion?: ReducedMotionMode;
  offline?: boolean;
  timezoneId?: string;
  locale?: string;
}

export interface SetViewportResult extends ResolvedViewportSpec {
  profile: string;
  tabId?: string;
  requestedViewport: {
    width: number;
    height: number;
    deviceScaleFactor: number;
    isMobile: boolean;
  } | null;
  effectiveViewport: ObservedViewport | null;
  applied: boolean;
  unsupported: boolean;
  unsupportedOptions: Array<"deviceMetrics" | "color_scheme" | "reducedMotion" | "offline" | "timezoneId" | "locale">;
}

export interface ObservedViewport {
  width: number;
  height: number;
  visualWidth: number;
  visualHeight: number;
  visualScale: number;
  devicePixelRatio: number;
  scrollableWidth: number;
  scrollableHeight: number;
}

const TIMEZONE_ID_PATTERN = /^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+){0,3}$/;
const LOCALE_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;

export const SetViewportInputSchema = z.object({
  profile: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/, "Must start with alphanumeric and contain only letters, digits, _ or -")
    .optional(),
  profileId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/, "Must start with alphanumeric and contain only letters, digits, _ or -")
    .optional(),
  tabId: SafeIdentifierSchema.optional(),
  width: z.number().int().min(VIEWPORT_MIN_WIDTH).max(VIEWPORT_MAX_WIDTH).optional(),
  height: z.number().int().min(VIEWPORT_MIN_HEIGHT).max(VIEWPORT_MAX_HEIGHT).optional(),
  preset: z.enum(VIEWPORT_PRESETS).optional(),
  is_mobile: z.boolean().optional(),
  device_scale_factor: z.number().min(0.5).max(4).optional(),
  popupIndex: z.number().int().min(0).max(16).optional(),
  color_scheme: z.enum(COLOR_SCHEMES).optional(),
  reducedMotion: z.enum(REDUCED_MOTION_MODES).optional(),
  offline: z.boolean().optional(),
  timezoneId: z.string().trim().min(1).max(64).regex(TIMEZONE_ID_PATTERN, "Invalid IANA timezoneId").optional(),
  locale: z.string().trim().min(2).max(35).regex(LOCALE_PATTERN, "Invalid BCP-47 locale").optional(),
});

export const ListVaultAccountsInputSchema = z.object({
  profile: SafeIdentifierSchema.optional(),
  profileId: SafeIdentifierSchema.optional(),
  origin: z.string().trim().min(1).max(320),
  includeFolderKeys: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).max(1000).optional(),
});
export type ListVaultAccountsInput = z.infer<typeof ListVaultAccountsInputSchema>;

/** Non-secret vault item descriptor returned by `list_vault_accounts`. Never contains passwords, TOTP seeds, or secret values. */
export interface VaultAccountDescriptor {
  account_handle: string;
  vault: string;
  label: string;
  username: string | null;
  origin: string;
  kind: "login" | "secret";
  /** Distinguishes explicit origin bindings from IdP-mapped or scoped vault-folder descriptors. */
  scope?: "origin_bound" | "idp_bound" | "vault_folder";
  /** True when the operator must confirm the destination in 1 tap before filling (even under Allow). */
  requires_confirmation?: boolean;
}

export const AGENT_AUTH_BLOCKER_STATUSES = [
  "signed_in",
  "verification_required",
  "secret_inserted",
  "otp_required",
  "multi_account",
  "secret_selection_required",
  "consent_required",
  "push_approval_required",
  "qr_required",
  "captcha_required",
  "passkey_required",
  "vault_locked",
  "blocked",
] as const;

export type AgentAuthBlockerStatus = (typeof AGENT_AUTH_BLOCKER_STATUSES)[number];

export type QrKind = "url" | "opaque";
export type QrTrustLevel = "vetted" | "unvetted";

export interface QrChallengeMetadata {
  qr_kind: QrKind;
  qr_payload_url: string | null;
  qr_trust: QrTrustLevel;
  destination_host: string | null;
}

/** Operator-only metadata. Never copy page text, codes or vault keys into these fields. */
export interface VerificationGuidance {
  method: "authenticator" | "sms" | "email" | "push" | "unknown";
  source: string;
  action: string;
  hint?: string;
  account?: string;
  returnHost?: string;
}

export type VisibleAuthOption = "try_another_way" | "try_signing_in_another_way" | "use_password" | "email_code" | "send_sms";

export type VaultReadErrorCode =
  | "VAULT_SECRET_NOT_FOUND"
  | "VAULT_TIMEOUT"
  | "VAULT_EXECUTABLE_MISSING"
  | "VAULT_PROVIDER_ERROR";

/**
 * Structured blocker / outcome payload for origin-bound `sign_in`, `insert_secret`, and `submit_otp`.
 * Unvetted QR links are NEVER blocked — they are labeled `qr_trust: 'unvetted'` with `destination_host` visible.
 */
export interface AgentAuthBlockerPayload {
  status: AgentAuthBlockerStatus;
  challenge_id: string | null;
  origin: string;
  summary: string;
  next_action: string;
  takeover_url: string;
  takeoverUrl?: string;
  takeoverHandoffId?: string;
  tabId?: string;
  /** Fixed, non-secret diagnostic code when local vault retrieval fails. */
  error_code?: VaultReadErrorCode;
  field_detection?: "combined" | "shadow" | "iframe" | "late-render" | "no-match" | "ambiguous";
  identity_observation?: "match" | "mismatch" | "unknown";
  qr_kind?: QrKind;
  qr_payload_url?: string | null;
  qr_trust?: QrTrustLevel;
  destination_host?: string | null;
  accounts?: VaultAccountDescriptor[];
  /** Per-account outcomes when multiple accounts are approved and executed in fan-out mode. */
  results?: Array<{
    account_handle: string;
    status: AgentAuthBlockerStatus;
    summary: string;
  }>;
  /** Detected federated SSO options on the login wall (e.g. "Continue with Google"). */
  sso_options?: string[];
  /** True when a Passkey/WebAuthn prompt also offers a visible "Try another way" / password fallback. */
  passkey_fallback_available?: boolean;
  /** Advisory, fixed categories for visible controls; never includes raw page text. */
  available_auth_options?: VisibleAuthOption[];
  /** True when the IdP rejected automated sign-in due to headless browser detection. */
  headless_rejected?: boolean;
  /** Number-matching prompt code when push approval requires tapping a number on a trusted device. */
  challenge_number?: string | null;
}

export interface AgentSecretsPolicyDecision {
  mode: TriStateControlMode;
  allowed: boolean;
  requiresApproval: boolean;
  reasonCode: string;
  origin: string | null;
}

/** Lazy on-demand screenshot captured ONLY when the operator taps `Review` on a pending `Ask` approval. */
export interface ApprovalReviewScreenshotResult {
  approvalId: string;
  origin: string;
  mimeType: "image/png" | "image/jpeg";
  base64: string;
  byteLength: number;
  width: number;
  height: number;
  capturedAt: string;
}

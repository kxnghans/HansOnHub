import { z } from "zod";
import type { TriStateControlMode } from "./controls";
import {
  COMPLETE_FORM_FIELD_INPUT_TYPES,
  CompleteFormFieldInputTypeSchema,
  CompleteFormFieldSpecSchema,
  RequestFormInputActionSchema,
  RequestFormInputFieldSchema,
  SafeIdentifierSchema,
  type CompleteFormFieldInputType,
  type CompleteFormFieldSpec,
  type RequestFormInputAction,
  type RequestFormInputField,
} from "./schemas";

export {
  COMPLETE_FORM_FIELD_INPUT_TYPES,
  CompleteFormFieldInputTypeSchema,
  CompleteFormFieldSpecSchema,
  RequestFormInputActionSchema,
  RequestFormInputFieldSchema,
  type CompleteFormFieldInputType,
  type CompleteFormFieldSpec,
  type RequestFormInputAction,
  type RequestFormInputField,
};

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

// --- Beta.3 3-Tier Escalation Ladder & Dual-Surface Challenge Contracts ---

export const VERIFICATION_CHALLENGE_KINDS = ["otp", "phone_push", "qr_link", "qr_opaque"] as const;
export type VerificationChallengeKind = (typeof VERIFICATION_CHALLENGE_KINDS)[number];
export const VerificationChallengeKindSchema = z.enum(VERIFICATION_CHALLENGE_KINDS);

export const PORTAL_CHALLENGE_KINDS = [
  "otp",
  "phone_push",
  "qr_link",
  "qr_opaque",
  "account_select",
  "secret_insert",
  "secret_select",
  "payment_fill",
  "complete_form",
  "auto_launch",
  "takeover_handoff",
] as const;
export type PortalChallengeKind = (typeof PORTAL_CHALLENGE_KINDS)[number];
export const PortalChallengeKindSchema = z.enum(PORTAL_CHALLENGE_KINDS);

export const CHALLENGE_DELIVERY_SURFACES = ["dual", "portal_only"] as const;
export type ChallengeDeliverySurface = (typeof CHALLENGE_DELIVERY_SURFACES)[number];
export const ChallengeDeliverySurfaceSchema = z.enum(CHALLENGE_DELIVERY_SURFACES);

export const CHALLENGE_RESOLVED_SURFACES = ["portal", "chat"] as const;
export type ChallengeResolvedSurface = (typeof CHALLENGE_RESOLVED_SURFACES)[number];
export const ChallengeResolvedSurfaceSchema = z.enum(CHALLENGE_RESOLVED_SURFACES);

/** Sensitive challenge kinds MUST always route strictly through Control Portal (`portal_only`). */
export const PORTAL_ONLY_CHALLENGE_KINDS = [
  "otp",
  "secret_insert",
  "payment_fill",
  "complete_form",
] as const;
const PORTAL_ONLY_CHALLENGE_KIND_SET: ReadonlySet<string> = new Set(PORTAL_ONLY_CHALLENGE_KINDS);

/** Return true when a challenge kind carries sensitive input and must stay `portal_only`. */
export function isPortalOnlyChallengeKind(kind: string): boolean {
  return PORTAL_ONLY_CHALLENGE_KIND_SET.has(kind);
}

/** Resolve effective delivery surface, enforcing `portal_only` for all sensitive challenge kinds. */
export function resolveChallengeDeliverySurface(
  kind: string,
  requested?: ChallengeDeliverySurface,
): ChallengeDeliverySurface {
  if (isPortalOnlyChallengeKind(kind)) return "portal_only";
  return requested ?? "dual";
}

/** Tier 1 standalone `request_verification` input schema (2FA / push / QR). */
export const RequestVerificationInputSchema = z
  .object({
    profileId: SafeIdentifierSchema,
    tabId: SafeIdentifierSchema.optional(),
    kind: VerificationChallengeKindSchema,
    origin: z.string().trim().min(1).max(320).optional(),
    destinationHint: z.string().trim().min(1).max(160).optional(),
    digitCount: z.number().int().min(4).max(10).optional(),
    expiresInSeconds: z.number().int().min(30).max(900).optional(),
    prompt: z.string().trim().min(1).max(500).optional(),
    qrData: z.string().min(1).max(4096).optional(),
    qrUrl: z.string().trim().url().max(2048).optional(),
    challengeNumber: z.string().trim().min(1).max(16).optional(),
    surface: ChallengeDeliverySurfaceSchema.optional(),
  })
  .strict();
export type RequestVerificationInput = z.infer<typeof RequestVerificationInputSchema>;

export interface RequestVerificationResult {
  challengeId: string;
  kind: VerificationChallengeKind;
  status: "otp_required" | "push_approval_required" | "qr_required";
  deliverySurface: ChallengeDeliverySurface;
  portalUrl?: string;
  expiresAt: string;
}

/** Compact 5-part JWE serialization for E2EE `complete_form` responses. */
export const CompactJweSchema = z
  .string()
  .max(65_536)
  .regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){4}$/);

export const ChallengePublicJwkSchema = z
  .object({
    kty: z.string().min(1).max(32),
    crv: z.string().min(1).max(32).optional(),
    x: z.string().min(1).max(1024).optional(),
    y: z.string().min(1).max(1024).optional(),
    n: z.string().min(1).max(4096).optional(),
    e: z.string().min(1).max(64).optional(),
    alg: z.string().min(1).max(64).optional(),
    use: z.string().min(1).max(32).optional(),
    key_ops: z.array(z.string().min(1).max(32)).max(8).optional(),
    ext: z.boolean().optional(),
    kid: z.string().min(1).max(128).optional(),
  })
  .passthrough();

/** Local vaults that can receive an operator-approved "Save to vault" handoff. */
export const SAVE_TO_VAULT_PROVIDERS = ["bitwarden", "1password", "infisical", "keepassxc", "cli", "mcp"] as const;
export type SaveToVaultProviderId = (typeof SAVE_TO_VAULT_PROVIDERS)[number];

export type SaveToVaultStatus = "saved" | "failed" | "unknown";

/** Non-secret descriptor binding a save action to an exact configured vault destination. */
export interface SaveTargetDescriptor {
  provider: SaveToVaultProviderId;
  targetId: string;
  destinationLabel: string;
  configDigest: string;
}

export const CompleteFormPayloadSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().min(1).max(400).optional(),
    fields: z.array(CompleteFormFieldSpecSchema).min(1).max(20),
    saveToVaultEligible: z.boolean().optional(),
    saveProvider: z.enum(SAVE_TO_VAULT_PROVIDERS).optional(),
    saveTargetId: z.string().min(1).max(256).optional(),
    saveDestinationLabel: z.string().min(1).max(160).optional(),
    saveConfigDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    e2eePublicKey: ChallengePublicJwkSchema.optional(),
    nonce: z.string().min(16).max(256).optional(),
    expiresAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export interface CompleteFormPayload {
  title?: string;
  description?: string;
  fields: CompleteFormFieldSpec[];
  saveToVaultEligible?: boolean;
  saveProvider?: SaveToVaultProviderId;
  saveTargetId?: string;
  saveDestinationLabel?: string;
  saveConfigDigest?: string;
  e2eePublicKey?: JsonWebKey;
  nonce?: string;
  expiresAt?: string;
}

/** Optional dual-surface and Tier 2 E2EE metadata attached to challenge records. */
export interface ChallengeSurfaceMetadata {
  deliverySurface?: ChallengeDeliverySurface;
  resolvedBySurface?: ChallengeResolvedSurface;
  completeForm?: CompleteFormPayload;
}

/** Challenge response payload supporting compact JWE `complete_form` submission and first-answer-wins surface tracking. */
export const ChallengeResponsePayloadSchema = z
  .object({
    challengeId: z.string().trim().min(1).max(128),
    decision: z.enum(["approve", "deny", "submit"]).optional(),
    sealedFormValues: CompactJweSchema.optional(),
    saveToVault: z.boolean().optional(),
    resolvedBySurface: ChallengeResolvedSurfaceSchema.optional(),
  })
  .strict();
export type ChallengeResponsePayload = z.infer<typeof ChallengeResponsePayloadSchema>;

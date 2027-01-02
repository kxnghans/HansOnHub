import type {
  ChallengeDeliverySurface,
  ChallengeResolvedSurface,
  CompleteFormPayload,
  VerificationGuidance,
} from "@hansonhub/contracts/agent-secrets";
import type { VaultAccountDescriptor } from "../../../contracts";

export type AuthChallengeKind =
  | "sign_in"
  | "insert_secret"
  | "payment_fill"
  | "complete_form"
  | "otp"
  | "qr_link"
  | "qr_opaque"
  | "phone_push"
  | "auto_launch";

export type PortalChallengeKind =
  | "otp"
  | "account_select"
  | "secret_insert"
  | "secret_select"
  | "payment_fill"
  | "complete_form"
  | "qr_link"
  | "qr_opaque"
  | "phone_push"
  | "auto_launch";

export type AuthChallengeState =
  | "pending"
  | "approved"
  | "consumed"
  | "canceled"
  | "revoked"
  | "expired";

export interface AuthChallengeRecord {
  challengeId: string;
  clientId: string;
  profileId: string;
  origin: string;
  /** Original requesting app origin when challenge targets an IdP or multi-origin binding set. */
  requestedOrigin?: string;
  /** Process-local Page identifier binding live challenges strictly to their originating tab/popup. */
  pageId?: string;
  /** Exact URL where the challenge was observed so even same-origin navigation retires stale prompts. */
  pageUrl?: string;
  kind: AuthChallengeKind;
  portalKind: PortalChallengeKind;
  deliverySurface: ChallengeDeliverySurface;
  resolvedBySurface?: ChallengeResolvedSurface;
  resolvedAt?: number;
  completeForm?: CompleteFormPayload;
  nonce?: string;
  accountHandle: string | null;
  bindingFingerprint?: string | null;
  bindingFingerprints?: Record<string, string>;
  selectedHandle: string | null;
  selectedHandles?: string[];
  rememberAccount?: true;
  accounts?: VaultAccountDescriptor[];
  secretLabel?: string | null;
  vaultName?: string | null;
  paymentProvider?: string | null;
  paymentBrand?: string | null;
  paymentLast4?: string | null;
  paymentExpMonth?: string | null;
  paymentExpYear?: string | null;
  amountHint?: string | null;
  merchantHint?: string | null;
  digitCount?: number;
  qrUrl?: string | null;
  qrHost?: string | null;
  qrVetted?: boolean;
  qrDataUrl?: string | null;
  promptText?: string | null;
  challengeNumber?: string | null;
  hint?: string | null;
  guidance?: VerificationGuidance;
  status: AuthChallengeState;
  createdAt: number;
  expiresAt: number;
}

export interface CreateAuthChallengeParams {
  clientId: string;
  profileId: string;
  origin: string;
  requestedOrigin?: string;
  pageId?: string;
  pageUrl?: string;
  kind: AuthChallengeKind;
  portalKind?: PortalChallengeKind;
  deliverySurface?: ChallengeDeliverySurface;
  completeForm?: CompleteFormPayload;
  nonce?: string;
  accountHandle?: string | null;
  bindingFingerprint?: string | null;
  bindingFingerprints?: Record<string, string>;
  accounts?: VaultAccountDescriptor[];
  secretLabel?: string | null;
  vaultName?: string | null;
  paymentProvider?: string | null;
  paymentBrand?: string | null;
  paymentLast4?: string | null;
  paymentExpMonth?: string | null;
  paymentExpYear?: string | null;
  amountHint?: string | null;
  merchantHint?: string | null;
  digitCount?: number;
  qrUrl?: string | null;
  qrHost?: string | null;
  qrVetted?: boolean;
  qrDataUrl?: string | null;
  promptText?: string | null;
  challengeNumber?: string | null;
  hint?: string | null;
  guidance?: VerificationGuidance;
  ttlMs?: number;
}

export type TerminalChallengeState = "canceled" | "revoked" | "consumed" | "expired";

export interface ChallengeResolutionMeta {
  state: TerminalChallengeState | "approved";
  deliverySurface: ChallengeDeliverySurface;
  kind: AuthChallengeKind;
  clientId?: string;
  resolvedBySurface?: ChallengeResolvedSurface;
  resolvedAt: number;
}

export interface DualSurfaceResolutionResult {
  ok: boolean;
  alreadyResolved: boolean;
  status: "approved" | "dismissed" | "already_resolved" | "portal_only_required" | "not_found" | "expired";
  resolvedBySurface?: ChallengeResolvedSurface;
}

export interface ConsumeChallengeExpected {
  clientId: string;
  profileId?: string;
  origin?: string;
  pageId?: string;
  kind: AuthChallengeKind;
  expectedHandle?: string | null;
  expectedFingerprint?: string | null;
  expectedNonce?: string | null;
  resolvedBySurface?: ChallengeResolvedSurface;
}

export type ConsumeChallengeResult =
  | { ok: true; record: AuthChallengeRecord }
  | { ok: false; reason: string };

export const DEFAULT_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const AUTO_LAUNCH_CHALLENGE_TTL_MS = 10 * 60 * 1000;
export const MAX_TOMBSTONE_IDS = 2048;

export function defaultPortalKindFor(kind: AuthChallengeKind): PortalChallengeKind {
  switch (kind) {
    case "sign_in":
      return "account_select";
    case "insert_secret":
      return "secret_insert";
    default:
      return kind;
  }
}

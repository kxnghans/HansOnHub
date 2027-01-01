import {
  resolveChallengeDeliverySurface,
  type ChallengeDeliverySurface,
  type ChallengeResolvedSurface,
  type CompleteFormPayload,
  type VerificationGuidance,
} from "@hansonhub/contracts/agent-secrets";
import crypto from "node:crypto";
import type { VaultAccountDescriptor } from "../../contracts";

const SIGN_IN_ATTEMPT_TTL_MS = 5 * 60 * 1000;
// Factual attempt counter retained for diagnostics; only explicit rate_limited hard-stops retries.

interface SignInAttemptEntry {
  generation: number;
  attempts: number;
  inFlight: boolean;
  lastAttemptAt: number;
  rejected?: "invalid_credentials" | "rate_limited";
  pageId?: string;
  watching?: boolean;
}

/**
 * Agent-driven sign-in attempt guard per `(profileId, origin)`.
 * Serializes fills and respects explicit provider rate limits. Counts are advisory.
 */
export class SignInCircuitBreaker {
  private readonly entries = new Map<string, SignInAttemptEntry>();
  private nextGeneration = 1;

  private key(profileId: string, origin: string): string {
    return `${profileId}::${origin}`;
  }

  private pruneExpired(now = Date.now()): void {
    for (const [k, entry] of this.entries.entries()) {
      if (!entry.inFlight && now - entry.lastAttemptAt > SIGN_IN_ATTEMPT_TTL_MS) {
        this.entries.delete(k);
      }
    }
  }

  private getLiveEntry(profileId: string, origin: string, now = Date.now()): SignInAttemptEntry | undefined {
    const k = this.key(profileId, origin);
    const entry = this.entries.get(k);
    if (!entry) return undefined;
    if (!entry.inFlight && now - entry.lastAttemptAt > SIGN_IN_ATTEMPT_TTL_MS) {
      this.entries.delete(k);
      return undefined;
    }
    return entry;
  }

  public isTripped(profileId: string, origin: string): boolean {
    const entry = this.getLiveEntry(profileId, origin);
    if (!entry) return false;
    return entry.inFlight || entry.rejected === "rate_limited";
  }

  public getRejectionReason(profileId: string, origin: string): "invalid_credentials" | "rate_limited" | null {
    return this.getLiveEntry(profileId, origin)?.rejected ?? null;
  }

  public getAttemptCount(profileId: string, origin: string): number {
    return this.getLiveEntry(profileId, origin)?.attempts ?? 0;
  }

  /** Atomically reserve an in-flight sign-in attempt for `(profileId, origin)`. */
  public tryReserve(profileId: string, origin: string, pageId?: string): boolean {
    const now = Date.now();
    this.pruneExpired(now);
    const k = this.key(profileId, origin);
    const existing = this.entries.get(k);
    if (existing) {
      if (existing.inFlight || existing.rejected === "rate_limited") {
        return false;
      }
      this.entries.set(k, {
        generation: this.nextGeneration++,
        attempts: existing.attempts + 1,
        inFlight: true,
        lastAttemptAt: now,
        ...(pageId ? { pageId } : {}),
      });
      return true;
    }
    this.entries.set(k, {
      generation: this.nextGeneration++,
      attempts: 1,
      inFlight: true,
      lastAttemptAt: now,
      ...(pageId ? { pageId } : {}),
    });
    return true;
  }

  /** Release the in-flight concurrency lock after an attempt finishes (optionally refunding an unsubmitted attempt). */
  public releaseInFlight(profileId: string, origin: string, options?: { refundAttempt?: boolean }): void {
    const k = this.key(profileId, origin);
    const entry = this.entries.get(k);
    if (!entry) return;
    entry.inFlight = false;
    if (options?.refundAttempt) {
      entry.attempts = Math.max(0, entry.attempts - 1);
      if (entry.attempts === 0 && !entry.rejected) {
        this.entries.delete(k);
      }
    }
  }

  /** Record an explicit IdP credential or rate-limit rejection (hard-blocks further retries until reset). */
  public recordFailure(
    profileId: string,
    origin: string,
    reason: "invalid_credentials" | "rate_limited" = "invalid_credentials",
  ): void {
    const now = Date.now();
    const k = this.key(profileId, origin);
    const existing = this.entries.get(k);
    this.entries.set(k, {
      generation: this.nextGeneration++,
      attempts: Math.max(1, existing?.attempts ?? 1),
      inFlight: false,
      lastAttemptAt: now,
      rejected: reason,
    });
  }

  /** Verification can appear after the initial sign-in response. Only the page and
   * reservation generation that own this attempt can retire it when idle. */
  public watchVerification(profileId: string, origin: string, pageId: string, onClose: (release: () => void) => void): void {
    const key = this.key(profileId, origin);
    const attempt = this.entries.get(key);
    if (!attempt || attempt.rejected || attempt.pageId !== pageId || attempt.watching) return;
    attempt.watching = true;
    const expectedGeneration = attempt.generation;
    onClose(() => {
      const current = this.entries.get(key);
      if (current === attempt && current.generation === expectedGeneration && !current.inFlight) {
        this.entries.delete(key);
      }
    });
  }

  public reset(profileId: string, origin?: string): boolean {
    if (origin) return this.entries.delete(this.key(profileId, origin));
    const before = this.entries.size;
    const prefix = `${profileId}::`;
    for (const k of this.entries.keys()) {
      if (k.startsWith(prefix)) {
        this.entries.delete(k);
      }
    }
    return this.entries.size < before;
  }
}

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

const DEFAULT_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const AUTO_LAUNCH_CHALLENGE_TTL_MS = 10 * 60 * 1000;
const MAX_TOMBSTONE_IDS = 2048;

function defaultPortalKindFor(kind: AuthChallengeKind): PortalChallengeKind {
  switch (kind) {
    case "sign_in":
      return "account_select";
    case "insert_secret":
      return "secret_insert";
    default:
      return kind;
  }
}

/**
 * In-memory registry of live auth/secret challenges with hard-termination on cancel/revoke
 * and bounded tombstoning so terminal records never accumulate metadata in memory.
 */
export class SignInChallengeRegistry {
  private readonly waits = new Map<string, { count: number; wake?: (result: "check" | "stopped") => void }>();

  // One budget per live challenge, shared across repeated observations and MCP sessions.
  constructor(private readonly delays: readonly [number, number, number] = [5000, 10000, 15000]) {}

  public nextVerificationWait(clientId: string, profileId: string, id: string): number | undefined {
    const challenge = this.get(id);
    if (!challenge || challenge.status !== "pending" || challenge.clientId !== clientId ||
        challenge.profileId !== profileId || !["otp", "phone_push", "qr_link", "qr_opaque"].includes(challenge.kind)) return;
    const wait = this.waits.get(id);
    if (!wait?.wake) return this.delays[wait?.count ?? 0];
  }

  public async waitForVerification(clientId: string, profileId: string, id: string, signal: AbortSignal): Promise<"check" | "stopped"> {
    const delay = this.nextVerificationWait(clientId, profileId, id);
    const challenge = this.challenges.get(id);
    if (signal.aborted || delay === undefined || !challenge) return "stopped";
    const wait = this.waits.get(id) ?? { count: 0 };
    this.waits.set(id, wait);
    wait.count++;
    return new Promise(resolve => {
      const finish = (result: "check" | "stopped") => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        delete wait.wake;
        resolve(result);
      };
      const abort = () => finish("stopped");
      const timer = setTimeout(() => {
        if (Date.now() >= challenge.expiresAt) this.retire(id, "expired");
        else finish("check");
      }, Math.min(delay, challenge.expiresAt - Date.now()));
      wait.wake = finish;
      signal.addEventListener("abort", abort, { once: true });
    });
  }

  private readonly challenges = new Map<string, AuthChallengeRecord>();
  private readonly tombstones = new Map<string, "canceled" | "revoked" | "consumed" | "expired">();
  private readonly resolvedMeta = new Map<
    string,
    {
      state: "canceled" | "revoked" | "consumed" | "expired";
      deliverySurface: ChallengeDeliverySurface;
      kind: AuthChallengeKind;
      resolvedBySurface?: ChallengeResolvedSurface;
      resolvedAt: number;
    }
  >();

  private retire(
    challengeId: string,
    state: "canceled" | "revoked" | "consumed" | "expired",
    resolvedBySurface?: ChallengeResolvedSurface,
  ): void {
    const existing = this.challenges.get(challengeId);
    if (existing) {
      this.resolvedMeta.set(challengeId, {
        state,
        deliverySurface: existing.deliverySurface,
        kind: existing.kind,
        resolvedBySurface: resolvedBySurface ?? existing.resolvedBySurface,
        resolvedAt: Date.now(),
      });
      if (this.resolvedMeta.size > MAX_TOMBSTONE_IDS) {
        const oldestMeta = this.resolvedMeta.keys().next().value;
        if (oldestMeta) this.resolvedMeta.delete(oldestMeta);
      }
    }
    this.waits.get(challengeId)?.wake?.(state === "consumed" ? "check" : "stopped");
    this.waits.delete(challengeId);
    this.challenges.delete(challengeId);
    this.tombstones.set(challengeId, state);
    if (this.tombstones.size > MAX_TOMBSTONE_IDS) {
      const oldest = this.tombstones.keys().next().value;
      if (oldest) this.tombstones.delete(oldest);
    }
  }

  public getResolution(challengeId: string): {
    state: "canceled" | "revoked" | "consumed" | "expired" | "approved";
    deliverySurface: ChallengeDeliverySurface;
    kind: AuthChallengeKind;
    resolvedBySurface?: ChallengeResolvedSurface;
    resolvedAt: number;
  } | null {
    const live = this.challenges.get(challengeId);
    if (live && live.status === "approved") {
      return {
        state: "approved",
        deliverySurface: live.deliverySurface,
        kind: live.kind,
        resolvedBySurface: live.resolvedBySurface,
        resolvedAt: live.resolvedAt ?? live.createdAt,
      };
    }
    return this.resolvedMeta.get(challengeId) ?? null;
  }

  private pruneExpired(now = Date.now()): void {
    for (const [id, rec] of this.challenges.entries()) {
      if (rec.expiresAt <= now) {
        this.retire(id, "expired");
      }
    }
  }

  public create(params: {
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
    qrUrl?: string | null;
    qrHost?: string | null;
    qrVetted?: boolean;
    qrDataUrl?: string | null;
    promptText?: string | null;
    challengeNumber?: string | null;
    hint?: string | null;
    guidance?: VerificationGuidance;
    ttlMs?: number;
  }): AuthChallengeRecord {
    const now = Date.now();
    this.pruneExpired(now);
    const defaultTtlMs =
      params.kind === "auto_launch" ? AUTO_LAUNCH_CHALLENGE_TTL_MS : DEFAULT_CHALLENGE_TTL_MS;
    const dedupable =
      params.kind === "otp" ||
      params.kind === "phone_push" ||
      params.kind === "qr_link" ||
      params.kind === "qr_opaque" ||
      params.kind === "auto_launch";
    if (dedupable) {
      for (const existing of this.challenges.values()) {
        if (
          existing.status === "pending" &&
          existing.expiresAt > now &&
          existing.clientId === params.clientId &&
          existing.profileId === params.profileId &&
          existing.origin === params.origin &&
          existing.kind === params.kind &&
          existing.pageId === params.pageId &&
          (params.kind !== "auto_launch" || existing.accountHandle === (params.accountHandle ?? null))
        ) {
          // Polling must not extend a pending request indefinitely or overwrite a chosen account.
          if (params.guidance && (!existing.accountHandle || params.accountHandle)) {
            existing.guidance = params.guidance;
            existing.accountHandle = params.accountHandle ?? null;
          }
          if (params.requestedOrigin !== undefined) existing.requestedOrigin = params.requestedOrigin;
          if (params.pageUrl !== undefined) existing.pageUrl = params.pageUrl;
          if (params.qrUrl !== undefined) existing.qrUrl = params.qrUrl;
          if (params.qrHost !== undefined) existing.qrHost = params.qrHost;
          if (params.qrVetted !== undefined) existing.qrVetted = params.qrVetted;
          if (params.qrDataUrl !== undefined) existing.qrDataUrl = params.qrDataUrl;
          if (params.promptText !== undefined) existing.promptText = params.promptText;
          if (params.challengeNumber !== undefined) existing.challengeNumber = params.challengeNumber;
          if (params.hint !== undefined) existing.hint = params.hint;
          return { ...existing };
        }
      }
    }
    const portalKind = params.portalKind ?? defaultPortalKindFor(params.kind);
    const deliverySurface = resolveChallengeDeliverySurface(portalKind, params.deliverySurface);
    const record: AuthChallengeRecord = {
      challengeId: `chg_${crypto.randomBytes(12).toString("hex")}`,
      clientId: params.clientId,
      profileId: params.profileId,
      origin: params.origin,
      ...(params.requestedOrigin ? { requestedOrigin: params.requestedOrigin } : {}),
      ...(params.pageId ? { pageId: params.pageId } : {}),
      ...(params.pageUrl ? { pageUrl: params.pageUrl } : {}),
      kind: params.kind,
      portalKind,
      deliverySurface,
      ...(params.completeForm ? { completeForm: params.completeForm } : {}),
      ...(params.nonce ? { nonce: params.nonce } : {}),
      accountHandle: params.accountHandle ?? null,
      ...(params.bindingFingerprint !== undefined ? { bindingFingerprint: params.bindingFingerprint } : {}),
      ...(params.bindingFingerprints ? { bindingFingerprints: params.bindingFingerprints } : {}),
      selectedHandle: null,
      ...(params.accounts ? { accounts: params.accounts } : {}),
      ...(params.secretLabel !== undefined ? { secretLabel: params.secretLabel } : {}),
      ...(params.vaultName !== undefined ? { vaultName: params.vaultName } : {}),
      ...(params.paymentProvider !== undefined ? { paymentProvider: params.paymentProvider } : {}),
      ...(params.paymentBrand !== undefined ? { paymentBrand: params.paymentBrand } : {}),
      ...(params.paymentLast4 !== undefined ? { paymentLast4: params.paymentLast4 } : {}),
      ...(params.paymentExpMonth !== undefined ? { paymentExpMonth: params.paymentExpMonth } : {}),
      ...(params.paymentExpYear !== undefined ? { paymentExpYear: params.paymentExpYear } : {}),
      ...(params.amountHint !== undefined ? { amountHint: params.amountHint } : {}),
      ...(params.merchantHint !== undefined ? { merchantHint: params.merchantHint } : {}),
      ...(params.qrUrl !== undefined ? { qrUrl: params.qrUrl } : {}),
      ...(params.qrHost !== undefined ? { qrHost: params.qrHost } : {}),
      ...(params.qrVetted !== undefined ? { qrVetted: params.qrVetted } : {}),
      ...(params.qrDataUrl !== undefined ? { qrDataUrl: params.qrDataUrl } : {}),
      ...(params.promptText !== undefined ? { promptText: params.promptText } : {}),
      ...(params.challengeNumber !== undefined ? { challengeNumber: params.challengeNumber } : {}),
      ...(params.guidance ? { guidance: params.guidance } : {}),
      ...(params.hint !== undefined ? { hint: params.hint } : {}),
      status: "pending",
      createdAt: now,
      expiresAt: now + (params.ttlMs ?? defaultTtlMs),
    };
    this.challenges.set(record.challengeId, record);
    return { ...record };
  }

  public get(challengeId: string): AuthChallengeRecord | null {
    const rec = this.challenges.get(challengeId);
    if (!rec) return null;
    if (Date.now() >= rec.expiresAt) {
      this.retire(challengeId, "expired");
      return null;
    }
    return { ...rec };
  }

  public approve(
    challengeId: string,
    selection?: {
      selectedHandle?: string | null;
      selectedHandles?: string[];
      rememberAccount?: boolean;
      resolvedBySurface?: ChallengeResolvedSurface;
    },
  ): AuthChallengeRecord | null {
    const rec = this.challenges.get(challengeId);
    if (!rec) return null;
    if (Date.now() >= rec.expiresAt) {
      this.retire(challengeId, "expired");
      return null;
    }
    // Hard-terminated (canceled/revoked/consumed/expired) challenges cannot be approved.
    if (rec.status !== "pending") return null;
    // Sensitive portal_only challenges can NEVER be resolved from chat.
    if (selection?.resolvedBySurface === "chat" && rec.deliverySurface === "portal_only") {
      return null;
    }

    const singular = selection?.selectedHandle?.trim() || "";
    const plural = Array.isArray(selection?.selectedHandles)
      ? selection.selectedHandles.map((h) => h.trim()).filter(Boolean)
      : null;

    // Reject conflicting singular and plural selections immediately (e.g. A + [B, A]).
    if (singular && plural && (plural.length !== 1 || plural[0] !== singular)) {
      return null;
    }
    const requestedHandles = plural ? [...new Set(plural)] : singular ? [singular] : [];

    // Bind approval strictly to original choices; reject any unknown or conflicting handle.
    if (rec.accounts && rec.accounts.length > 0) {
      const allowed = new Set(rec.accounts.map((a) => a.account_handle));
      if (requestedHandles.length > 0) {
        if (requestedHandles.some((h) => !allowed.has(h))) return null;
        if (rec.accountHandle && (requestedHandles.length !== 1 || requestedHandles[0] !== rec.accountHandle)) {
          return null;
        }
        rec.selectedHandles = requestedHandles;
        rec.selectedHandle = requestedHandles[0] ?? null;
      } else if (rec.accountHandle) {
        rec.selectedHandle = rec.accountHandle;
        rec.selectedHandles = [rec.accountHandle];
      } else if (rec.accounts.length > 1) {
        // Multi-choice picker requires an explicit operator selection.
        return null;
      } else {
        rec.selectedHandle = rec.accounts[0]!.account_handle;
        rec.selectedHandles = [rec.accounts[0]!.account_handle];
      }
    } else if (requestedHandles.length > 0) {
      if (rec.accountHandle && (requestedHandles.length !== 1 || requestedHandles[0] !== rec.accountHandle)) {
        return null;
      }
      if (!rec.accountHandle && requestedHandles.length !== 1) return null;
      rec.selectedHandles = requestedHandles;
      rec.selectedHandle = requestedHandles[0] ?? null;
    } else if (rec.accountHandle) {
      rec.selectedHandle = rec.accountHandle;
      rec.selectedHandles = [rec.accountHandle];
    }

    if (rec.selectedHandle && rec.bindingFingerprints?.[rec.selectedHandle]) {
      rec.bindingFingerprint = rec.bindingFingerprints[rec.selectedHandle];
    }

    if (
      selection?.rememberAccount === true && rec.kind === "sign_in" &&
      rec.portalKind === "account_select" && requestedHandles.length === 1 &&
      rec.selectedHandles?.length === 1 && rec.bindingFingerprint &&
      rec.accounts?.some((account) =>
        account.kind === "login" && account.account_handle === rec.selectedHandle && Boolean(account.username) &&
        account.origin === (rec.requestedOrigin ?? rec.origin))
    ) rec.rememberAccount = true;

    rec.status = "approved";
    rec.resolvedBySurface = selection?.resolvedBySurface ?? "portal";
    rec.resolvedAt = Date.now();
    return { ...rec };
  }

  /**
   * Dual-surface first-answer-wins resolver for non-sensitive challenges (`account_select`,
   * `phone_push`, `qr_link`, `qr_opaque`, `auto_launch`). Fails closed on `portal_only` kinds.
   */
  public resolveDualSurface(
    challengeId: string,
    surface: ChallengeResolvedSurface,
    decision: "approve" | "dismiss" = "approve",
  ): {
    ok: boolean;
    alreadyResolved: boolean;
    status: "approved" | "dismissed" | "already_resolved" | "portal_only_required" | "not_found" | "expired";
    resolvedBySurface?: ChallengeResolvedSurface;
  } {
    const rec = this.challenges.get(challengeId);
    if (!rec) {
      const prior = this.resolvedMeta.get(challengeId);
      if (prior && prior.deliverySurface === "dual") {
        return {
          ok: true,
          alreadyResolved: true,
          status: "already_resolved",
          ...(prior.resolvedBySurface ? { resolvedBySurface: prior.resolvedBySurface } : {}),
        };
      }
      if (prior && prior.state === "expired") return { ok: false, alreadyResolved: false, status: "expired" };
      return { ok: false, alreadyResolved: false, status: "not_found" };
    }
    if (Date.now() >= rec.expiresAt) {
      this.retire(challengeId, "expired");
      return { ok: false, alreadyResolved: false, status: "expired" };
    }
    if (surface === "chat" && rec.deliverySurface === "portal_only") {
      return { ok: false, alreadyResolved: false, status: "portal_only_required" };
    }
    if (rec.status !== "pending") {
      return {
        ok: true,
        alreadyResolved: true,
        status: "already_resolved",
        ...(rec.resolvedBySurface ? { resolvedBySurface: rec.resolvedBySurface } : {}),
      };
    }
    const now = Date.now();
    if (decision === "dismiss") {
      this.retire(challengeId, "canceled", surface);
      return { ok: true, alreadyResolved: false, status: "dismissed", resolvedBySurface: surface };
    }
    if (rec.kind === "phone_push" || rec.kind === "qr_link" || rec.kind === "qr_opaque") {
      this.retire(challengeId, "consumed", surface);
      return { ok: true, alreadyResolved: false, status: "approved", resolvedBySurface: surface };
    }
    rec.status = "approved";
    rec.resolvedBySurface = surface;
    rec.resolvedAt = now;
    return { ok: true, alreadyResolved: false, status: "approved", resolvedBySurface: surface };
  }

  /**
   * Hard-terminate a challenge permanently so it can never be approved, resumed, or submitted.
   */
  public listPending(): AuthChallengeRecord[] {
    const now = Date.now();
    this.pruneExpired(now);
    const active: AuthChallengeRecord[] = [];
    for (const rec of this.challenges.values()) {
      if (rec.status === "pending" && rec.expiresAt > now) {
        active.push({ ...rec });
      }
    }
    return active;
  }

  /**
   * Clear active QR / push challenges for a profile+origin once authentication succeeds.
   * When `pageId` is supplied, only retires challenges bound to that exact page (or legacy unbound ones)
   * so other tabs on the same origin keep their active prompts. Returns any distinct `requestedOrigin`
   * values retired so callers can also reset redirected sign-in circuit breakers.
   */
  public clearPassiveByOrigin(profileId: string, origin: string, pageId?: string): string[] {
    const requestedOrigins = new Set<string>();
    for (const [id, rec] of [...this.challenges.entries()]) {
      if (
        rec.profileId === profileId &&
        rec.origin === origin &&
        (rec.kind === "qr_link" || rec.kind === "qr_opaque" || rec.kind === "phone_push") &&
        (!pageId || !rec.pageId || rec.pageId === pageId)
      ) {
        if (rec.requestedOrigin) requestedOrigins.add(rec.requestedOrigin);
        this.retire(id, "consumed");
      }
    }
    return [...requestedOrigins];
  }

  public findApproved(expected: {
    clientId: string;
    profileId: string;
    kind: AuthChallengeKind;
    origin?: string;
    expectedHandle?: string | null;
  }): AuthChallengeRecord | null {
    this.pruneExpired();
    for (const rec of this.challenges.values()) {
      const boundHandle = rec.selectedHandle ?? rec.accountHandle;
      if (
        rec.status === "approved" &&
        rec.clientId === expected.clientId &&
        rec.profileId === expected.profileId &&
        rec.kind === expected.kind &&
        (!expected.origin || rec.origin === expected.origin) &&
        (expected.expectedHandle === undefined || boundHandle === expected.expectedHandle)
      ) {
        return { ...rec };
      }
    }
    return null;
  }

  public cancel(challengeId: string): boolean {
    const tomb = this.tombstones.get(challengeId);
    if (tomb === "canceled" || tomb === "revoked") return true;
    if (!this.get(challengeId)) return false;
    this.retire(challengeId, "canceled");
    return true;
  }

  public revokeByClient(clientId: string): number {
    let count = 0;
    for (const [id, rec] of [...this.challenges.entries()]) {
      if (rec.clientId === clientId) {
        this.retire(id, "revoked");
        count += 1;
      }
    }
    return count;
  }

  public revokeByProfile(profileId: string): number {
    let count = 0;
    for (const [id, rec] of [...this.challenges.entries()]) {
      if (rec.profileId === profileId) {
        this.retire(id, "revoked");
        count += 1;
      }
    }
    return count;
  }

  /**
   * Invalidate live page-bound challenges when their owning tab closes or navigates
   * to a different URL (including same-origin post-auth redirects).
   */
  public invalidateByPage(
    pageId: string,
    currentUrl?: string | null,
    onRetired?: (rec: AuthChallengeRecord) => void,
  ): number {
    let count = 0;
    for (const [id, rec] of [...this.challenges.entries()]) {
      if (rec.pageId !== pageId) continue;
      if (
        rec.kind !== "otp" &&
        rec.kind !== "phone_push" &&
        rec.kind !== "qr_link" &&
        rec.kind !== "qr_opaque" &&
        rec.kind !== "complete_form"
      ) {
        continue;
      }
      if (currentUrl && rec.pageUrl && rec.pageUrl === currentUrl) continue;
      onRetired?.({ ...rec });
      this.retire(id, "canceled");
      count += 1;
    }
    return count;
  }

  /**
   * Consume a live challenge atomically.
   * - `sign_in` / `insert_secret` / `auto_launch` require `status === "approved"`.
   * - `otp` accepts `status === "pending"` or `"approved"`.
   * Rejects any canceled, revoked, consumed, expired, or mismatched client/origin/handle challenge.
   */
  public consume(
    challengeId: string,
    expected: {
      clientId: string;
      profileId?: string;
      origin?: string;
      pageId?: string;
      kind: AuthChallengeKind;
      expectedHandle?: string | null;
      expectedFingerprint?: string | null;
      expectedNonce?: string | null;
      resolvedBySurface?: ChallengeResolvedSurface;
    },
  ): { ok: true; record: AuthChallengeRecord } | { ok: false; reason: string } {
    const tomb = this.tombstones.get(challengeId);
    if (tomb === "canceled" || tomb === "revoked") {
      return { ok: false, reason: "CHALLENGE_TERMINATED" };
    }
    if (tomb === "consumed") {
      return { ok: false, reason: "CHALLENGE_ALREADY_USED" };
    }
    if (tomb === "expired") {
      return { ok: false, reason: "CHALLENGE_EXPIRED" };
    }
    const rec = this.challenges.get(challengeId);
    if (!rec) return { ok: false, reason: "CHALLENGE_NOT_FOUND" };
    if (Date.now() >= rec.expiresAt) {
      this.retire(challengeId, "expired");
      return { ok: false, reason: "CHALLENGE_EXPIRED" };
    }
    if (rec.clientId !== expected.clientId) {
      return { ok: false, reason: "CHALLENGE_CLIENT_MISMATCH" };
    }
    if (expected.profileId && rec.profileId !== expected.profileId) {
      return { ok: false, reason: "CHALLENGE_PROFILE_MISMATCH" };
    }
    if (expected.origin && rec.origin !== expected.origin) {
      return { ok: false, reason: "CHALLENGE_ORIGIN_MISMATCH" };
    }
    if (expected.kind === "otp") {
      if (!rec.pageId || !expected.pageId || rec.pageId !== expected.pageId) {
        return { ok: false, reason: "CHALLENGE_TAB_MISMATCH" };
      }
    } else if (expected.pageId !== undefined && (!rec.pageId || rec.pageId !== expected.pageId)) {
      return { ok: false, reason: "CHALLENGE_TAB_MISMATCH" };
    }
    if (rec.kind !== expected.kind) {
      return { ok: false, reason: "CHALLENGE_KIND_MISMATCH" };
    }
    if (expected.resolvedBySurface === "chat" && rec.deliverySurface === "portal_only") {
      return { ok: false, reason: "PORTAL_ONLY_SURFACE_REQUIRED" };
    }
    if (expected.kind === "complete_form") {
      if (!rec.nonce || expected.expectedNonce !== rec.nonce) {
        return { ok: false, reason: "CHALLENGE_NONCE_MISMATCH" };
      }
    }
    if (expected.kind !== "otp" && expected.kind !== "complete_form" && rec.status !== "approved") {
      return { ok: false, reason: "CHALLENGE_NOT_APPROVED" };
    }
    const boundHandle = rec.selectedHandle ?? rec.accountHandle;
    if (expected.expectedHandle) {
      if (expected.kind === "auto_launch") {
        if (!boundHandle || boundHandle !== expected.expectedHandle) {
          return { ok: false, reason: "CHALLENGE_HANDLE_MISMATCH" };
        }
      } else {
        const allowedHandles = rec.selectedHandles?.length
          ? rec.selectedHandles
          : boundHandle
            ? [boundHandle]
            : [];
        if (allowedHandles.length > 0 && !allowedHandles.includes(expected.expectedHandle)) {
          return { ok: false, reason: "CHALLENGE_HANDLE_MISMATCH" };
        }
      }
    }
    if (rec.bindingFingerprint && expected.expectedFingerprint !== rec.bindingFingerprint) {
      return { ok: false, reason: "CHALLENGE_BINDING_CHANGED" };
    }
    if (
      expected.expectedHandle &&
      rec.bindingFingerprints?.[expected.expectedHandle] &&
      expected.expectedFingerprint !== rec.bindingFingerprints[expected.expectedHandle]
    ) {
      return { ok: false, reason: "CHALLENGE_BINDING_CHANGED" };
    }
    const surface = expected.resolvedBySurface ?? rec.resolvedBySurface ?? "portal";
    const snapshot = { ...rec, status: "consumed" as const, resolvedBySurface: surface, resolvedAt: Date.now() };
    this.retire(challengeId, "consumed", surface);
    return { ok: true, record: snapshot };
  }
}


import type { ChallengeResolvedSurface } from "@hansonhub/contracts/agent-secrets";
import { SignInCircuitBreaker } from "./challenges/circuit-breaker";
import {
  applyChallengeApproval,
  buildChallengeRecord,
  isDedupableChallengeKind,
  refreshDedupedChallenge,
  validateChallengeConsumption,
} from "./challenges/lifecycle";
import {
  MAX_TOMBSTONE_IDS,
  type AuthChallengeKind,
  type AuthChallengeRecord,
  type AuthChallengeState,
  type ChallengeResolutionMeta,
  type ConsumeChallengeExpected,
  type ConsumeChallengeResult,
  type CreateAuthChallengeParams,
  type DualSurfaceResolutionResult,
  type PortalChallengeKind,
  type TerminalChallengeState,
} from "./challenges/types";

export { SignInCircuitBreaker };
export type {
  AuthChallengeKind,
  AuthChallengeRecord,
  AuthChallengeState,
  PortalChallengeKind,
};

/**
 * In-memory registry of live auth/secret challenges with hard-termination on cancel/revoke
 * and bounded tombstoning so terminal records never accumulate metadata in memory.
 */
export class SignInChallengeRegistry {
  private readonly waits = new Map<string, { count: number; wake?: (result: "check" | "stopped") => void }>();
  private readonly challenges = new Map<string, AuthChallengeRecord>();
  private readonly tombstones = new Map<string, TerminalChallengeState>();
  private readonly resolvedMeta = new Map<string, ChallengeResolutionMeta>();

  // One budget per live challenge, shared across repeated observations and MCP sessions.
  constructor(private readonly delays: readonly [number, number, number] = [5000, 10000, 15000]) {}

  public nextVerificationWait(clientId: string, profileId: string, id: string): number | undefined {
    const challenge = this.get(id);
    if (
      !challenge ||
      challenge.status !== "pending" ||
      challenge.clientId !== clientId ||
      challenge.profileId !== profileId ||
      !["otp", "phone_push", "qr_link", "qr_opaque"].includes(challenge.kind)
    ) {
      return;
    }
    const wait = this.waits.get(id);
    if (!wait?.wake) return this.delays[wait?.count ?? 0];
  }

  public async waitForVerification(
    clientId: string,
    profileId: string,
    id: string,
    signal: AbortSignal,
  ): Promise<"check" | "stopped"> {
    const delay = this.nextVerificationWait(clientId, profileId, id);
    const challenge = this.challenges.get(id);
    if (signal.aborted || delay === undefined || !challenge) return "stopped";
    const wait = this.waits.get(id) ?? { count: 0 };
    this.waits.set(id, wait);
    wait.count++;
    return new Promise((resolve) => {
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

  private retire(
    challengeId: string,
    state: TerminalChallengeState,
    resolvedBySurface?: ChallengeResolvedSurface,
  ): void {
    const existing = this.challenges.get(challengeId);
    if (existing) {
      this.resolvedMeta.set(challengeId, {
        state,
        deliverySurface: existing.deliverySurface,
        kind: existing.kind,
        clientId: existing.clientId,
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

  public getResolution(challengeId: string): ChallengeResolutionMeta | null {
    const live = this.challenges.get(challengeId);
    if (live && live.status === "approved") {
      return {
        state: "approved",
        deliverySurface: live.deliverySurface,
        kind: live.kind,
        clientId: live.clientId,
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

  public create(params: CreateAuthChallengeParams): AuthChallengeRecord {
    const now = Date.now();
    this.pruneExpired(now);
    if (isDedupableChallengeKind(params.kind)) {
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
          return refreshDedupedChallenge(existing, params);
        }
      }
    }
    const record = buildChallengeRecord(params, now);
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
    if (!applyChallengeApproval(rec, selection)) return null;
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
  ): DualSurfaceResolutionResult {
    const rec = this.challenges.get(challengeId);
    if (!rec) {
      const prior = this.resolvedMeta.get(challengeId);
      if (prior?.state === "expired") return { ok: false, alreadyResolved: false, status: "expired" };
      if (prior?.state === "revoked") return { ok: false, alreadyResolved: false, status: "not_found" };
      if (prior && prior.deliverySurface === "dual") {
        return {
          ok: true,
          alreadyResolved: true,
          status: "already_resolved",
          ...(prior.resolvedBySurface ? { resolvedBySurface: prior.resolvedBySurface } : {}),
        };
      }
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
   * so other tabs on the same origin keep their active prompts.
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
   */
  public consume(challengeId: string, expected: ConsumeChallengeExpected): ConsumeChallengeResult {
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
    const failureReason = validateChallengeConsumption(rec, expected);
    if (failureReason) return { ok: false, reason: failureReason };

    const surface = expected.resolvedBySurface ?? rec.resolvedBySurface ?? "portal";
    const snapshot: AuthChallengeRecord = {
      ...rec,
      status: "consumed",
      resolvedBySurface: surface,
      resolvedAt: Date.now(),
    };
    this.retire(challengeId, "consumed", surface);
    return { ok: true, record: snapshot };
  }
}

import { ProfileRuntimeStateSchema } from "@hansonhub/contracts/profile-runtime-state";
import { pendingRecoveryDetails, type PendingRecoveryDetails } from "@hansonhub/contracts/relay-protocol";
import { providerActions, providerLabels, vaultIds, vaultStates, type LiveVault, type ProviderIssue } from "@hansonhub/contracts/provider-issues";
import { createClient, type Session, type SupabaseClient, type SupportedStorage } from "@supabase/supabase-js";
import { RELAY_MAX } from "../data/catalog";

const PAYMENT_PROVIDER_IDS = new Set(["bitwarden", "1password", "stripe_link", "custom"]);
const VAULT_HEALTH_STATES = new Set(["not_installed", "needs_setup", "locked", "ready"]);
const PAYMENT_VERIFICATIONS = new Set(["verified", "locked", "disconnected", "unverified"]);
const PAYMENT_ALLOWED_KEYS = new Set(["id", "state", "configured", "cardCount", "verification"]);

function parseDetectedPaymentHealthSummary(entry: unknown): {
  id: "bitwarden" | "1password" | "stripe_link" | "custom";
  state: "not_installed" | "needs_setup" | "locked" | "ready";
  configured: boolean;
  cardCount?: number;
  verification?: "verified" | "locked" | "disconnected" | "unverified";
} | null {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const rec = entry as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (!PAYMENT_ALLOWED_KEYS.has(key)) return null;
  }
  if (
    typeof rec.id !== "string" ||
    !PAYMENT_PROVIDER_IDS.has(rec.id) ||
    typeof rec.state !== "string" ||
    !VAULT_HEALTH_STATES.has(rec.state) ||
    typeof rec.configured !== "boolean"
  ) {
    return null;
  }
  if (
    rec.cardCount !== undefined &&
    (typeof rec.cardCount !== "number" || !Number.isInteger(rec.cardCount) || rec.cardCount < 0 || rec.cardCount > 10_000)
  ) {
    return null;
  }
  if (
    rec.verification !== undefined &&
    (typeof rec.verification !== "string" || !PAYMENT_VERIFICATIONS.has(rec.verification))
  ) {
    return null;
  }
  return {
    id: rec.id as "bitwarden" | "1password" | "stripe_link" | "custom",
    state: rec.state as "not_installed" | "needs_setup" | "locked" | "ready",
    configured: rec.configured,
    ...(rec.cardCount !== undefined ? { cardCount: rec.cardCount } : {}),
    ...(rec.verification !== undefined
      ? { verification: rec.verification as "verified" | "locked" | "disconnected" | "unverified" }
      : {}),
  };
}
import { isDevicePairLocation, savePendingAuthReturn } from "../utils/auth-handoff";
import { bytesToBase64Url } from "../utils/challenge-e2ee";
import { sanitizeControlsForDaemon } from "../utils/controls-compat";
import {
  getFallbackRuntimeConfig,
  isProductionHostname,
  loadRuntimeConfig,
  resolveInitialEnvKey,
  type RuntimeCloudConfig,
} from "../utils/runtime-config";
import type {
  CloudEnvKey,
  DevicePairingDecisionResult,
  DevicePairingDetails,
  DomainAuthState,
  OAuthAuthorizeInput,
  PermissionTier,
  PortalAdapter,
  ApprovalReviewScreenshot,
  ChallengeResponsePayload,
  PortalAuditCounts,
  PortalAuditEvent,
  PortalAuditFilter,
  PortalAuditPageOptions,
  PortalAuditPageResult,
  PortalHubControls,
  PortalLiveChallenge,
  PortalVaultPluginProposal,
  PortalSettingKey,
  PortalProfile,
  PortalSnapshot,
  PortalSubscriptionInfo,
  PortalUsageAnalytics,
  PresetSelection,
} from "../types";

declare const __HANSONHUB_VERSION__: string | undefined;

// A fresh sync alone does not mean the relay is connected.
export function nodePresence(status: unknown, seen: unknown, paused: boolean, now: number) {
  if (status === "revoked") return "revoked";
  if (paused || status === "paused") return "paused";
  const age = typeof seen === "string" ? now - Date.parse(seen) : NaN;
  return status === "online" && age >= -45_000 && age <= 45_000 ? "online" : "offline";
}

const ENV_KEY = "hansonhub.portal.env";
const SESSION_PREFIX = "hansonhub.portal.session.";
const ACCOUNTS_KEY = "hansonhub.portal.accounts";
const WAITLIST_CACHE_KEY = "hansonhub.portal.waitlist";

function readCachedWaitlist(email: string | null): Array<{ planTier: string; createdAt: string }> {
  if (!email) return [];
  try {
    const raw = window.localStorage.getItem(WAITLIST_CACHE_KEY);
    if (!raw) return [];
    const map = JSON.parse(raw) as Record<string, Array<{ planTier: string; createdAt: string }>>;
    const rows = map[email.toLowerCase()];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function writeCachedWaitlist(
  email: string | null,
  planTier: string,
  action: "join" | "leave"
): void {
  if (!email) return;
  try {
    const raw = window.localStorage.getItem(WAITLIST_CACHE_KEY);
    const map = raw
      ? (JSON.parse(raw) as Record<string, Array<{ planTier: string; createdAt: string }>>)
      : {};
    const key = email.toLowerCase();
    const existing = Array.isArray(map[key]) ? map[key] : [];
    const filtered = existing.filter((entry) => entry.planTier !== planTier);
    if (action === "join") {
      filtered.push({ planTier, createdAt: new Date().toISOString() });
    }
    map[key] = filtered;
    window.localStorage.setItem(WAITLIST_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage restrictions.
  }
}

interface StoredSession {
  access_token: string;
  refresh_token?: string;
  expires_at?: number;
  expires_in?: number;
  token_type?: string;
  user?: {
    id?: string;
    email?: string;
    created_at?: string;
    app_metadata?: { provider?: string; providers?: string[] };
    user_metadata?: { username?: string; display_name?: string; full_name?: string };
    identities?: Array<{ provider?: string }>;
  };
}

function getEnvKey(): CloudEnvKey {
  let stored: string | null = null;
  try {
    stored = window.sessionStorage.getItem(ENV_KEY);
  } catch {
    // Ignore storage restriction.
  }
  const hostname = typeof window !== "undefined" ? window.location.hostname : "hansonhub.dev";
  const search = typeof window !== "undefined" ? window.location.search : "";
  const resolved = resolveInitialEnvKey({ hostname, search, storedEnv: stored });
  if (!isProductionHostname(hostname)) {
    try {
      window.sessionStorage.setItem(ENV_KEY, resolved);
    } catch {
      // Ignore storage restriction.
    }
  }
  return resolved;
}

function createSessionStorageAdapter(): SupportedStorage {
  return {
    getItem: (key: string) => {
      try {
        return typeof window !== "undefined" ? window.sessionStorage.getItem(key) : null;
      } catch {
        return null;
      }
    },
    setItem: (key: string, value: string) => {
      try {
        window?.sessionStorage?.setItem(key, value);
      } catch {
        // Ignore storage restriction.
      }
    },
    removeItem: (key: string) => {
      try {
        window?.sessionStorage?.removeItem(key);
      } catch {
        // Ignore storage restriction.
      }
    },
  };
}

function toStoredSession(session: Session | null): StoredSession | null {
  if (!session?.access_token) return null;
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token || undefined,
    ...(typeof session.expires_at === "number" ? { expires_at: session.expires_at } : {}),
    ...(typeof session.expires_in === "number" ? { expires_in: session.expires_in } : {}),
    ...(typeof session.token_type === "string" ? { token_type: session.token_type } : {}),
    user: session.user
      ? {
          id: session.user.id,
          email: session.user.email,
          created_at: session.user.created_at,
          app_metadata: session.user.app_metadata as StoredSession["user"] extends infer U
            ? U extends { app_metadata?: infer M }
              ? M
              : never
            : never,
          user_metadata: session.user.user_metadata as StoredSession["user"] extends infer U
            ? U extends { user_metadata?: infer M }
              ? M
              : never
            : never,
          identities: session.user.identities?.map((i) => ({ provider: i.provider })),
        }
      : undefined,
  };
}

function loadStoredSession(env: CloudEnvKey): StoredSession | null {
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_PREFIX}${env}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    return parsed?.access_token ? parsed : null;
  } catch {
    return null;
  }
}

function saveStoredSession(env: CloudEnvKey, session: StoredSession | null): void {
  try {
    if (!session) {
      window.sessionStorage.removeItem(`${SESSION_PREFIX}${env}`);
    } else {
      window.sessionStorage.setItem(`${SESSION_PREFIX}${env}`, JSON.stringify(session));
    }
  } catch {
    // Ignore storage restriction.
  }
}

/* Keep the lightweight non-secret account directory synced for the hansonhub.dev merged navbar picker. */
function rememberAccountDirectory(email: string, username: string, label: string): void {
  if (!email) return;
  try {
    const raw = window.localStorage.getItem(ACCOUNTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Array<{ email: string; username?: string; label?: string }>) : [];
    const list = Array.isArray(parsed) ? parsed : [];
    const key = email.trim().toLowerCase();
    const next = list.filter((entry) => entry?.email?.toLowerCase() !== key);
    next.unshift({ email: email.trim(), username: username.trim(), label: label.trim() });
    window.localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(next.slice(0, 6)));
  } catch {
    // Ignore storage restrictions.
  }
}

type PortalTelemetryEvent =
  | "portal_signed_in"
  | "portal_tab_viewed"
  | "portal_policy_saved"
  | "portal_approval_decided"
  | "portal_proposal_decided"
  | "portal_pause_toggled"
  | "portal_privacy_exported"
  | "portal_privacy_purged"
  | "portal_billing_started"
  | "site_waitlist_submitted";

export class StaleSessionError extends Error {
  public readonly isStaleSession = true;

  public constructor(message = "Session changed before request completed.") {
    super(message);
    this.name = "StaleSessionError";
  }
}

function safeJsonParse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function mergeUniqueById(
  primary: Array<Record<string, unknown>>,
  secondary: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  const out: Array<Record<string, unknown>> = [];
  for (const row of [...primary, ...secondary]) {
    const id = String(row.id ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(row);
  }
  return out;
}

function emitPortalEvent(
  event: PortalTelemetryEvent,
  properties: Record<string, string | boolean>,
  accountTelemetryEnabled: boolean | null
): void {
  if (accountTelemetryEnabled !== true) return;
  const host = window.location.hostname.toLowerCase();
  if (host === "127.0.0.1" || host === "localhost" || host === "::1") return;
  try {
    if (window.localStorage.getItem("hansonhub.telemetry.opt_out") === "1") return;
  } catch {
    return;
  }
  void fetch("/api/t", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, surface: "portal", properties }),
    keepalive: true,
  }).catch(() => undefined);
}

/* Shared audit outcome classifier so fallback analytics and interactive slicers always agree. */
export function classifyAuditEventOutcome(
  row: Pick<PortalAuditEvent, "decision" | "action">,
): "reads" | "actions" | "blocked" | null {
  const decision = (row.decision || "").toLowerCase();
  if (decision === "pending_approval" || decision === "pending") return null;
  if (decision === "deny" || decision === "denied" || decision === "blocked" || decision === "block") {
    return "blocked";
  }
  const action = (row.action || "").replace(/^mcp\./, "").toLowerCase();
  const isReadAction =
    decision === "allow_auto" ||
    action === "navigate" ||
    action === "read_page" ||
    action === "screenshot" ||
    action === "list_profiles" ||
    action === "session_status" ||
    action.includes("read") ||
    action.includes("list") ||
    action.includes("get_") ||
    action.includes("status") ||
    action.includes("snapshot") ||
    action.includes("screenshot");
  if (decision === "allow" || decision === "allow_auto" || decision === "approved") {
    return isReadAction ? "reads" : "actions";
  }
  return "blocked";
}

/* Build fallback metadata-only analytics directly from audit rows if migration 0014 RPC is not yet live. */
export function mapCloudAuditRow(e: Record<string, unknown>): PortalAuditEvent {
  return {
    id: String(e.id),
    ts: String(e.ts),
    nodeId: typeof e.node_id === "string" ? e.node_id : undefined,
    profileId: typeof e.profile_id === "string" ? e.profile_id : null,
    action: String(e.action),
    origin: typeof e.origin === "string" ? e.origin : null,
    // Pre-0022 daemons encoded pending requests as denials with a distinct reason.
    decision:
      e.decision === "deny" &&
      ["APPROVAL_REQUIRED", "POLICY_PROPOSAL_CREATED"].includes(String(e.reason_code))
        ? "pending_approval"
        : String(e.decision),
    reasonCode: String(e.reason_code),
    clientId: typeof e.client_id === "string" ? e.client_id : null,
  };
}

/**
 * Build a PostgREST keyset-paginated query against `public.audit_events`.
 * Uses `ts=lte.<cursorTs>` as a top-level conjunctive range anchor so Postgres
 * seeks directly on `(owner_id, ts DESC[, id DESC])` with zero OFFSET scanning
 * and zero `count=exact` overhead (`limit = pageSize + 1`).
 */
export function buildCloudAuditPagePath(options: PortalAuditPageOptions = {}): {
  path: string;
  limit: number;
} {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 50)));
  const parts: string[] = [
    "select=id,node_id,profile_id,ts,action,origin,decision,reason_code,client_id",
    "order=ts.desc,id.desc",
    `limit=${safeLimit + 1}`,
  ];

  let keysetOrInner: string | null = null;
  if (options.cursor?.ts) {
    const encTs = encodeURIComponent(options.cursor.ts);
    const idRaw = options.cursor.id?.trim() ?? "";
    if (/^\d+$/.test(idRaw)) {
      // Conjunctive range anchor guarantees an O(log N) B-tree seek even on (owner_id, ts DESC).
      parts.push(`ts=lte.${encTs}`);
      keysetOrInner = `ts.lt.${encTs},and(ts.eq.${encTs},id.lt.${idRaw})`;
    } else {
      parts.push(`ts=lt.${encTs}`);
    }
  }

  let filterOrInner: string | null = null;
  if (options.filter === "allowed") {
    parts.push("decision=eq.allow");
  } else if (options.filter === "pending") {
    filterOrInner =
      "decision.eq.pending_approval,and(decision.eq.deny,reason_code.in.(APPROVAL_REQUIRED,POLICY_PROPOSAL_CREATED))";
  } else if (options.filter === "blocked") {
    filterOrInner =
      "decision.eq.error,and(decision.eq.deny,reason_code.not.in.(APPROVAL_REQUIRED,POLICY_PROPOSAL_CREATED))";
  }

  if (keysetOrInner && filterOrInner) {
    parts.push(`and=(or(${filterOrInner}),or(${keysetOrInner}))`);
  } else if (keysetOrInner) {
    parts.push(`or=(${keysetOrInner})`);
  } else if (filterOrInner) {
    parts.push(`or=(${filterOrInner})`);
  }

  return {
    path: `/rest/v1/audit_events?${parts.join("&")}`,
    limit: safeLimit,
  };
}

export function buildAnalyticsFromAudit(audit: PortalAuditEvent[], days = 14): PortalUsageAnalytics {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dayMs = 86_400_000;
  const currStart = todayUtc - (days - 1) * dayMs;
  const prevStart = currStart - days * dayMs;

  const currCounts = new Array<number>(days).fill(0);
  const prevCounts = new Array<number>(days).fill(0);
  let autoReads = 0;
  let approvedWrites = 0;
  let blocked = 0;
  const clientMap = new Map<string, number>();
  const originMap = new Map<string, number>();

  for (const row of audit) {
    const tsMs = Date.parse(row.ts);
    if (!Number.isFinite(tsMs)) continue;
    if (tsMs >= currStart) {
      const idx = Math.min(days - 1, Math.max(0, Math.floor((tsMs - currStart) / dayMs)));
      currCounts[idx] = (currCounts[idx] ?? 0) + 1;
      const outcome = classifyAuditEventOutcome(row);
      if (outcome === "reads") autoReads += 1;
      else if (outcome === "actions") approvedWrites += 1;
      else if (outcome === "blocked") blocked += 1;
      if (row.clientId) {
        clientMap.set(row.clientId, (clientMap.get(row.clientId) ?? 0) + 1);
      }
      if (row.origin) {
        originMap.set(row.origin, (originMap.get(row.origin) ?? 0) + 1);
      }
    } else if (tsMs >= prevStart) {
      const idx = Math.min(days - 1, Math.max(0, Math.floor((tsMs - prevStart) / dayMs)));
      prevCounts[idx] = (prevCounts[idx] ?? 0) + 1;
    }
  }

  const toIsoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const daily = Array.from({ length: days }, (_, idx) => ({
    dayIndex: idx + 1,
    date: toIsoDay(currStart + idx * dayMs),
    prevDate: toIsoDay(prevStart + idx * dayMs),
    currentCalls: currCounts[idx] ?? 0,
    prevCalls: prevCounts[idx] ?? 0,
  }));

  return {
    days,
    daily,
    decisions: { autoReads, approvedWrites, blocked },
    topClients: Array.from(clientMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([clientId, calls]) => ({ clientId, calls })),
    topOrigins: Array.from(originMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([origin, calls]) => ({ origin, calls })),
  };
}

function emptySubscription(): PortalSubscriptionInfo {
  return {
    active: false,
    status: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    pauseResumesAt: null,
  };
}

function parseActionRules(raw: unknown): Record<string, PermissionTier> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, PermissionTier> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === "auto" || v === "ask" || v === "block") {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

interface TakeoverE2eeMeta {
  jwk?: JsonWebKey & { kid?: string };
  pem?: string;
  lockId?: string;
}

function isRsaJwk(value: unknown): value is JsonWebKey & { kid?: string } {
  if (!value || typeof value !== "object") return false;
  const jwk = value as JsonWebKey;
  return jwk.kty === "RSA" && typeof jwk.n === "string" && typeof jwk.e === "string";
}

function extractTakeoverE2eeMeta(root: unknown): TakeoverE2eeMeta {
  const candidates: Array<Record<string, unknown>> = [];
  const pushObj = (v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      candidates.push(v as Record<string, unknown>);
    }
  };
  pushObj(root);
  for (let i = 0; i < candidates.length && candidates.length < 6; i += 1) {
    const obj = candidates[i]!;
    if (obj.frame) pushObj(obj.frame);
    if (obj.data) pushObj(obj.data);
  }
  const meta: TakeoverE2eeMeta = {};
  for (const obj of candidates) {
    if (!meta.jwk && isRsaJwk(obj.e2eePublicKey)) {
      meta.jwk = obj.e2eePublicKey;
    }
    const pemCandidate =
      typeof obj.publicKeyPem === "string"
        ? obj.publicKeyPem
        : typeof obj.encryptionPublicKeyPem === "string"
          ? obj.encryptionPublicKeyPem
          : undefined;
    if (!meta.pem && pemCandidate && pemCandidate.includes("BEGIN PUBLIC KEY")) {
      meta.pem = pemCandidate;
    }
    if (!meta.lockId && typeof obj.lockId === "string" && obj.lockId.trim()) {
      meta.lockId = obj.lockId.trim();
    }
  }
  return meta;
}

function spkiPemToArrayBuffer(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, "")
    .replace(/-----END PUBLIC KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function sealTakeoverText(
  plaintext: string,
  profileId: string,
  meta: TakeoverE2eeMeta | undefined,
  eventType: "type" | "paste" = "type",
): Promise<string | null> {
  if (!meta) return null;
  if (plaintext.length === 0) return null;
  const maxChars = eventType === "paste" ? 16_384 : 1_024;
  if (plaintext.length > maxChars) return null;
  const encoded = new TextEncoder().encode(plaintext);
  if (eventType === "type" && encoded.length > 1_024) return null;
  const envelopePayload =
    eventType === "paste" ? JSON.stringify({ type: "paste", text: plaintext }) : plaintext;
  if (meta.jwk) {
    try {
      const { CompactEncrypt, importJWK } = await import("jose");
      const key = await importJWK(meta.jwk, "RSA-OAEP-256");
      const envelope = JSON.stringify({
        payload: envelopePayload,
        profileId,
        ...(meta.lockId ? { sessionId: meta.lockId } : {}),
        exp: Date.now() + 60_000,
      });
      return await new CompactEncrypt(new TextEncoder().encode(envelope))
        .setProtectedHeader({
          alg: "RSA-OAEP-256",
          enc: "A256GCM",
          typ: "hansonhub-takeover-input-v1",
          ...(meta.jwk.kid ? { kid: meta.jwk.kid } : {}),
        })
        .encrypt(key);
    } catch {
      return null;
    }
  }
  if (meta.pem) {
    if (
      eventType === "type" &&
      typeof globalThis.crypto?.subtle?.importKey === "function" &&
      encoded.length <= 190
    ) {
      try {
        const key = await globalThis.crypto.subtle.importKey(
          "spki",
          spkiPemToArrayBuffer(meta.pem),
          { name: "RSA-OAEP", hash: "SHA-256" },
          false,
          ["encrypt"],
        );
        const encrypted = await globalThis.crypto.subtle.encrypt({ name: "RSA-OAEP" }, key, encoded);
        return bytesToBase64Url(new Uint8Array(encrypted));
      } catch {
        return null;
      }
    }
    try {
      const { CompactEncrypt, importSPKI } = await import("jose");
      const key = await importSPKI(meta.pem, "RSA-OAEP-256");
      const envelope = JSON.stringify({
        payload: envelopePayload,
        profileId,
        ...(meta.lockId ? { sessionId: meta.lockId } : {}),
        exp: Date.now() + 60_000,
      });
      return await new CompactEncrypt(new TextEncoder().encode(envelope))
        .setProtectedHeader({
          alg: "RSA-OAEP-256",
          enc: "A256GCM",
          typ: "hansonhub-takeover-input-v1",
        })
        .encrypt(key);
    } catch {
      return null;
    }
  }
  return null;
}

export class CloudSupabaseAdapter implements PortalAdapter {
  private readonly nodeVersions = new Map<string, string>();
  private readonly takeoverE2eeKeys = new Map<string, TakeoverE2eeMeta>();
  private accountHubColumnsUnsupported = false;
  private profileStreamColumnsUnsupported = false;
  private nodePriorityColumnUnsupported = false;
  private nodeExpiryColumnUnsupported = false;
  private ownedPairingsRpcUnsupported = false;
  private snapshotRpcUnsupported = false;
  private billingUnavailableUntil = 0;

  private async supaFallback<T>(
    paths: readonly string[],
    onUnsupported?: { match: RegExp; mark: () => void },
    fallback?: () => T
  ): Promise<T> {
    let lastErr: unknown;
    for (let i = 0; i < paths.length; i += 1) {
      try {
        return await this.supa<T>(paths[i]!);
      } catch (err) {
        lastErr = err;
        if (i === 0 && onUnsupported && onUnsupported.match.test(String(err))) {
          onUnsupported.mark();
        }
      }
    }
    if (fallback) return fallback();
    throw lastErr;
  }

  async readControls(node: string) {
    return (await this.readControlsBatch([node])).get(node) ?? null;
  }

  async readControlsBatch(nodes: string[]) {
    type State = import("../types").ControlState;
    type Row = { id: string; desired_controls: State["controls"] | null;
      controls_applied: number; controls_revision: number; daemon_version?: string | null };
    const result = new Map<string, State>();
    const ids = [...new Set(nodes)];
    // Bound PostgREST URLs, quote each ID, and keep owner RLS in effect.
    for (let offset = 0; offset < ids.length; offset += 32) {
      const values = ids.slice(offset, offset + 32).map(id => encodeURIComponent(JSON.stringify(id)));
      const rows = await this.supa<Row[]>("/rest/v1/nodes?select=id,desired_controls,controls_revision,controls_applied,daemon_version&id=in.(" + values.join(",") + ")");
      for (const row of rows) {
        if (typeof row.daemon_version === "string") this.nodeVersions.set(row.id, row.daemon_version);
        result.set(row.id, {
          controls: row.desired_controls ?? { hub: {}, node: {}, profiles: {}, advanced: [], grants: [] },
          revision: row.controls_revision, applied: row.controls_applied,
        });
      }
    }
    return result;
  }

  async saveControls(node:string,state:import("../types").ControlState) {
    let daemonVersion = this.nodeVersions.get(node);
    if (daemonVersion === undefined) {
      try {
        const [row] = await this.supa<Array<{ daemon_version?: string | null }>>(
          "/rest/v1/nodes?select=daemon_version&id=eq." + encodeURIComponent(node),
        );
        daemonVersion = typeof row?.daemon_version === "string" ? row.daemon_version : "";
        this.nodeVersions.set(node, daemonVersion);
      } catch {
        // Conservatively treat unknown daemon versions as <= beta.15 so older daemons never drop desired state.
        daemonVersion = "";
      }
    }
    const safeControls = sanitizeControlsForDaemon(state.controls, daemonVersion);
    const result = await this.supa("/rest/v1/rpc/save_node_controls",{method:"POST",body:JSON.stringify({
      p_node:node,p_revision:state.revision,p_controls:safeControls
    })});
    this.historyCache = null;
    this.snapshotRpcCache = null;
    return result;
  }
  async saveHubControls(
    hub: import("../types").ControlState["controls"]["hub"],
    expectedRevision?: number | null,
  ) {
    try {
      const res = await this.supa<{ hub_revision?: number; updated_nodes?: number }>(
        "/rest/v1/rpc/save_hub_controls",
        {
          method: "POST",
          body: JSON.stringify({
            p_hub: hub,
            ...(typeof expectedRevision === "number" && Number.isFinite(expectedRevision)
              ? { p_expected_revision: expectedRevision }
              : {}),
          }),
        },
      );
      this.historyCache = null;
      this.snapshotRpcCache = null;
      return {
        ...(typeof res?.hub_revision === "number" ? { hubRevision: res.hub_revision } : {}),
        ...(typeof res?.updated_nodes === "number" ? { updatedNodes: res.updated_nodes } : {}),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Graceful fallback when remote Postgres predates migration 0030.
      if (/\b404\b|PGRST202|could not find the function .*save_hub_controls/i.test(msg)) {
        return null;
      }
      throw err;
    }
  }
  async triggerNodeUpdate(nodeId?: string): Promise<import("../types").PortalNodeUpdateResult> {
    const token = this.session?.access_token;
    if (!token) throw new Error("Sign in before updating a device.");
    if (!nodeId) throw new Error("Choose a paired device to update.");
    const res = await fetch(`${this.cfg().relayUrl}/nodes/${encodeURIComponent(nodeId)}/takeover`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      cache: "no-store",
      body: JSON.stringify({ profileId: "daemon-update", action: "daemon_update" }),
    });
    const parsed = (await res.json().catch(() => null)) as
      | { ok?: boolean; data?: import("../types").PortalNodeUpdateResult; error?: { code?: string; message?: string } }
      | null;
    if (res.ok && parsed?.data && typeof parsed.data.status === "string") {
      return parsed.data;
    }
    if (res.status === 400 || res.status === 404 || res.status === 501) {
      return {
        ok: false,
        status: "unsupported",
        updateCommand: "hansonhub update",
        message: "This daemon version updates from terminal. Run hansonhub update on the device.",
      };
    }
    return {
      ok: false,
      status: "error",
      updateCommand: "hansonhub update",
      message: parsed?.error?.message || "Could not reach the device to update.",
    };
  }

  async sendVaultSetupEnvelope(nodeId: string, sealed: string): Promise<Record<string, unknown>> {
    const token = this.session?.access_token;
    if (!token) throw new Error("Sign in before setting up a device vault.");
    const res = await fetch(`${this.cfg().relayUrl}/nodes/${encodeURIComponent(nodeId)}/vault-setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      cache: "no-store",
      body: JSON.stringify({ sealed }),
    });
    if (!res.ok) throw new Error("The paired device did not accept the setup code.");
    return await res.json() as Record<string, unknown>;
  }

  resolveTakeoverStreamUrl(streamPath: string, streamTicket: string): string | null {
    if (!streamPath || !streamTicket) return null;
    try {
      const relayBase = this.cfg().relayUrl;
      const url = new URL(streamPath, relayBase);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("ticket", streamTicket);
      return url.toString();
    } catch {
      return null;
    }
  }

  async takeover(
    id: string,
    action: import("../types").TakeoverAction,
    input: import("../types").TakeoverCallInput & {
      ifNoneMatch?: string;
      publicKeyPem?: string;
      encryptionPublicKeyPem?: string;
      e2eePublicKey?: JsonWebKey & { kid?: string };
      lockId?: string;
    } = {},
  ): Promise<import("../types").TakeoverCallResult> {
    const token = this.session?.access_token;
    if (!token) throw new Error("Sign in to use remote interactive takeover.");
    if (!input.nodeId) throw new Error("Select a paired device to use remote interactive takeover.");
    const sessionKey = `${input.nodeId}::${id}`;
    const effectiveLockId = input.lockId ?? this.takeoverE2eeKeys.get(sessionKey)?.lockId;
    let payload: Record<string, unknown> | undefined;
    if (action === "close_session" || action === "ack_fence") {
      payload = { targetId: input.targetId };
    } else if (action === "start") {
      payload = {
        remote: input.remote ?? true,
        confirm: input.confirm ?? true,
        ...(input.mode ? { mode: input.mode } : {}),
        ...(input.bandwidthProfile ? { bandwidthProfile: input.bandwidthProfile } : {}),
        ...(input.origin ? { origin: input.origin } : {}),
        ...(input.handoffId ? { handoffId: input.handoffId } : {}),
        ...(input.viewport ? { viewport: input.viewport } : {}),
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        ...(input.force ? { force: true } : {}),
      };
    } else if (action === "frame") {
      if (typeof input.ifNoneMatch === "string" && input.ifNoneMatch.length > 0) {
        payload = { ifNoneMatch: input.ifNoneMatch };
      }
      if (input.lockId && input.sessionId) {
        payload = { ...payload, ...(input.renewStream ? { renewStream: true } : {}), lockId: input.lockId, sessionId: input.sessionId };
      }
    } else if (action === "set_mode" || action === "take_control" || action === "release_control") {
      const nextMode =
        action === "take_control"
          ? "control"
          : action === "release_control"
            ? "watch"
            : (input.mode ?? "control");
      payload = {
        mode: nextMode,
        ...(input.force ? { force: true } : {}),
        ...(effectiveLockId ? { lockId: effectiveLockId } : {}),
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        ...(input.viewport ? { viewport: input.viewport } : {}),
      };
    } else if (action === "set_bandwidth") {
      payload = {
        bandwidthProfile: input.bandwidthProfile ?? "balanced",
        ...(effectiveLockId ? { lockId: effectiveLockId } : {}),
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      };
    } else if (action === "stop") {
      payload = {
        ...(effectiveLockId ? { lockId: effectiveLockId } : {}),
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        ...(input.force ? { force: true } : {}),
      };
    } else if (action === "input") {
      const rawEvent = input.event as (Record<string, unknown> | undefined);
      if (rawEvent && (rawEvent.type === "type" || rawEvent.type === "paste")) {
        // HH-54: Never transmit plaintext typed or pasted secrets through the Relay.
        const plaintext = typeof rawEvent.text === "string" ? rawEvent.text : "";
        const cached = this.takeoverE2eeKeys.get(sessionKey);
        const inlineMeta = extractTakeoverE2eeMeta(input);
        const effectiveMeta: TakeoverE2eeMeta = {
          jwk: inlineMeta.jwk ?? cached?.jwk,
          pem: inlineMeta.pem ?? cached?.pem,
          lockId: inlineMeta.lockId ?? cached?.lockId,
        };
        const sealedCiphertext = await sealTakeoverText(
          plaintext,
          id,
          effectiveMeta,
          rawEvent.type === "paste" ? "paste" : "type",
        );
        if (!sealedCiphertext) {
          const err = new Error(
            "End-to-end encryption key unavailable for this takeover session. Use Autofill or reopen Take Over after updating the device.",
          ) as Error & { status?: number; code?: string };
          err.status = 409;
          err.code = "E2EE_UNAVAILABLE";
          throw err;
        }
        payload = {
          type: "sealed_input",
          sealedCiphertext,
          ...(effectiveLockId ? { lockId: effectiveLockId } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        };
      } else {
        payload = rawEvent
          ? {
              ...rawEvent,
              ...(effectiveLockId ? { lockId: effectiveLockId } : {}),
              ...(input.sessionId ? { sessionId: input.sessionId } : {}),
            }
          : undefined;
      }
    } else if (action === "autofill" || action === "list_vault_accounts" || action === "reveal_vault_secret") {
      payload = {
        origin: input.origin, sessionId: input.sessionId, lockId: input.lockId,
        accountId: input.accountId, fillMode: input.fillMode, publicKeyJwk: input.publicKeyJwk,
        ...(input.query !== undefined ? { query: input.query } : {}),
        ...(input.scope ? { scope: input.scope } : {}),
      };
    } else if (action === "resume") {
      payload = {
        pending: input.pending ?? null,
        lockId: effectiveLockId,
        sessionId: input.sessionId,
        ...(input.origin ? { origin: input.origin } : {}),
        ...(input.force ? { force: true } : {}),
      };
    }
    const res = await fetch(
      `${this.cfg().relayUrl}/nodes/${encodeURIComponent(input.nodeId)}/takeover`,
      {
        method: "POST",
        keepalive: action === "stop",
        signal: input.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          profileId: id,
          action,
          ...(payload ? { payload } : {}),
        }),
      },
    );
    const text = await res.text();
    let data: Record<string, unknown> = {};
    if (text) {
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        // Preserve HTTP status on non-JSON relay/gateway error pages (e.g. 502 HTML).
        if (!res.ok) {
          const err = new Error(`Remote takeover request failed (${res.status})`) as Error & {
            status?: number;
          };
          err.status = res.status;
          throw err;
        }
      }
    }
    if (!res.ok) {
      const errObj = data?.error as { message?: string; code?: string; details?: unknown } | string | undefined;
      const msg =
        typeof errObj === "string"
          ? errObj
          : typeof errObj?.message === "string"
            ? errObj.message
            : `Remote takeover request failed (${res.status})`;
      const err = new Error(msg) as Error & { status?: number; code?: string; details?: PendingRecoveryDetails };
      err.status = res.status;
      if (errObj && typeof errObj === "object" && typeof errObj.code === "string") {
        err.code = errObj.code;
        err.details = pendingRecoveryDetails(err.code, errObj.details);
      }
      throw err;
    }
    if (action === "stop" || action === "resume") {
      this.takeoverE2eeKeys.delete(sessionKey);
    } else {
      const nextMeta = extractTakeoverE2eeMeta(data);
      if (nextMeta.jwk || nextMeta.pem || nextMeta.lockId) {
        const prev = this.takeoverE2eeKeys.get(sessionKey);
        this.takeoverE2eeKeys.set(sessionKey, {
          jwk: nextMeta.jwk ?? prev?.jwk,
          pem: nextMeta.pem ?? prev?.pem,
          lockId: nextMeta.lockId ?? prev?.lockId,
        });
      }
    }
    return data as import("../types").TakeoverCallResult;
  }
  public async getApprovalReviewScreenshot(
    approvalId: string,
    nodeId?: string,
  ): Promise<ApprovalReviewScreenshot | null> {
    const token = this.session?.access_token;
    if (!token || !nodeId) return null;
    const res = await fetch(
      `${this.cfg().relayUrl}/nodes/${encodeURIComponent(nodeId)}/approvals/${encodeURIComponent(approvalId)}/review-screenshot`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Could not load review screenshot (${res.status})`);
    }
    const data = safeJsonParse(await res.text()) as
      | ApprovalReviewScreenshot
      | { screenshot?: ApprovalReviewScreenshot | null; data?: ApprovalReviewScreenshot | null }
      | null;
    if (data && "base64" in data && typeof data.base64 === "string" && data.base64.length > 0) {
      return data;
    }
    if (data && "screenshot" in data && data.screenshot?.base64) return data.screenshot;
    if (data && "data" in data && data.data?.base64) return data.data;
    return null;
  }

  public async decideVaultPluginProposal(id: string, decision: "approve" | "deny", nodeId?: string) {
    const token = this.session?.access_token;
    if (!token || !nodeId) throw new Error("Select the paired device for this request.");
    const res = await fetch(`${this.cfg().relayUrl}/nodes/${encodeURIComponent(nodeId)}/vault-plugin-decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ id, decision }),
    });
    if (!res.ok || (await res.json()).complete !== true) throw new Error("Device did not confirm the decision.");
  }

  public async respondChallenge(
    challengeId: string,
    payload: ChallengeResponsePayload,
    nodeId?: string,
  ): Promise<void | "stale"> {
    const token = this.session?.access_token;
    if (!token || !nodeId) {
      throw new Error("Select a paired device to respond to this challenge.");
    }
    const action = payload.decision === "cancel" || payload.decision === "deny" ? "cancel" : "respond";
    const res = await fetch(
      `${this.cfg().relayUrl}/nodes/${encodeURIComponent(nodeId)}/challenges/${encodeURIComponent(challengeId)}/${action}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      },
    );
    if (res.status === 404) return "stale";
    if (!res.ok) {
      throw new Error(`Challenge response failed (${res.status})`);
    }
    if (action === "cancel" && (await res.json().catch(() => null))?.canceled === false) return "stale";
  }

  public readonly mode = "cloud" as const;
  private env: CloudEnvKey = getEnvKey();
  private explicitEnvOverride = false;
  private runtimeConfig: RuntimeCloudConfig = getFallbackRuntimeConfig(this.env);
  private runtimeConfigLoaded = false;
  private supabaseClients = new Map<string, SupabaseClient>();
  private session: StoredSession | null = loadStoredSession(this.env);
  private sessionGeneration = 0;
  private refreshPromises = new Map<number, Promise<StoredSession | null>>();
  private accountTelemetryEnabled: boolean | null = null;
  private prefillEmail: string | null = null;
  private lastKnownNodeIds: string[] = [];
  private lastKnownProfiles: Array<{ nodeId: string; profileId: string }> = [];
  // Cache slow-changing endpoints across background polls (invalidated on force refresh or session change) (HH-49).
  private slowCache: {
    gen: number;
    fetchedAt: number;
    providers: { googleEnabled: boolean; githubEnabled: boolean };
    waitlistRaw: Array<{ plan_tier?: string; created_at?: string }>;
    analyticsRaw: {
      days?: number;
      daily?: Array<{
        day_index?: number;
        date?: string;
        prev_date?: string;
        current_calls?: number;
        prev_calls?: number;
      }>;
      decisions?: { auto_reads?: number; approved_writes?: number; blocked?: number };
      top_clients?: Array<{ client_id?: string; calls?: number }>;
      top_origins?: Array<{ origin?: string; calls?: number }>;
    } | null;
    subRaw: PortalSubscriptionInfo | null;
    authUser?: StoredSession["user"];
  } | null = null;
  // Cache raw DB rows by conditional RPC hash so unchanged polls transfer ~55 bytes while still running live relay/presence checks.
  private snapshotRpcCache: {
    gen: number;
    coreHash?: string;
    fullHash?: string;
    raw: {
      accounts: Array<Record<string, unknown>>;
      nodes: Array<Record<string, unknown>>;
      profiles: Array<Record<string, unknown>>;
      clients: Array<Record<string, unknown>>;
      policies: Array<Record<string, unknown>>;
      pending_approvals: Array<Record<string, unknown>>;
      pending_proposals: Array<Record<string, unknown>>;
      pending_setting_proposals: Array<Record<string, unknown>>;
      owned_device_pairings: Array<Record<string, unknown>>;
    };
  } | null = null;
  // Cache non-pending history and observed profile domains across fast background polls (30s TTL; bypassed on force refresh).
  private historyCache: {
    gen: number;
    fetchedAt: number;
    profileDomainsRaw: Array<Record<string, unknown>>;
    reviewedApprovalsRaw: Array<Record<string, unknown>>;
    reviewedProposalsRaw: Array<Record<string, unknown>>;
    reviewedSettingProposalsRaw: Array<Record<string, unknown>>;
    blockedOriginsRaw: Array<Record<string, unknown>>;
    auditRaw: Array<Record<string, unknown>>;
    auditTotal?: number | null;
  } | null = null;
  private auditFilterCountCache = new Map<string, { gen: number; fetchedAt: number; count: number | null }>();

  public constructor() {
    this.consumeAccountSwitchParams();
  }

  public getPrefillEmail(): string | null {
    return this.prefillEmail;
  }

  private getSupabaseClient(env: CloudEnvKey = this.env): SupabaseClient {
    const cfg = this.cfg(env);
    const cacheKey = `${env}:${cfg.url}`;
    const existing = this.supabaseClients.get(cacheKey);
    if (existing) return existing;

    const pathname = typeof window !== "undefined" ? window.location.pathname : "";
    const search = typeof window !== "undefined" ? window.location.search : "";
    const shouldDetectUrl = !isDevicePairLocation(pathname, search);

    const client = createClient(cfg.url, cfg.publishableKey, {
      auth: {
        flowType: "pkce",
        persistSession: true,
        // CloudSupabaseAdapter owns single-flight token refresh with sessionGeneration fencing;
        // disabling GoTrue's background ticker avoids refresh-token races and stale storage removal.
        autoRefreshToken: false,
        detectSessionInUrl: shouldDetectUrl,
        storageKey: `${SESSION_PREFIX}${env}`,
        storage: createSessionStorageAdapter(),
      },
      global: {
        fetch: ((input: RequestInfo | URL, init?: RequestInit) =>
          globalThis.fetch(input, init)) as typeof fetch,
      },
    });
    this.supabaseClients.set(cacheKey, client);
    return client;
  }

  private async ensureRuntimeConfig(): Promise<void> {
    if (this.runtimeConfigLoaded) return;
    const hostname = typeof window !== "undefined" ? window.location.hostname : "hansonhub.dev";
    const loaded = await loadRuntimeConfig({ hostname });
    this.runtimeConfigLoaded = true;
    if (loaded.source === "runtime") {
      // Runtime /config.json is authoritative unless local dev explicitly switched environments.
      if (loaded.env !== this.env && isProductionHostname(hostname)) {
        this.env = loaded.env;
        this.session = loadStoredSession(this.env);
      } else if (!this.explicitEnvOverride && (loaded.env === this.env || !isProductionHostname(hostname))) {
        this.env = loaded.env;
        this.session = loadStoredSession(this.env);
      }
      this.runtimeConfig = loaded;
    } else {
      this.runtimeConfig = getFallbackRuntimeConfig(this.env);
    }
  }

  private cfg(env: CloudEnvKey = this.env) {
    const devSameOriginProxy =
      this.runtimeConfig.source === "runtime" &&
      typeof window !== "undefined" &&
      this.runtimeConfig.relayUrl === window.location.origin;
    const base =
      env === this.runtimeConfig.env ? this.runtimeConfig : getFallbackRuntimeConfig(env);
    return {
      url: base.supabaseUrl,
      publishableKey: base.supabasePublishableKey,
      relayUrl: devSameOriginProxy
        ? `${window.location.origin}/_dev-relay/${env === "prod" ? "prod" : "beta"}`
        : base.relayUrl,
    };
  }

  public async createOAuthAuthorizationCode(
    input: OAuthAuthorizeInput
  ): Promise<{ code: string; mcpClientId?: string; expiresAt?: string }> {
    const operation = input.previousToken
      ? "reconnect_oauth_client"
      : "create_oauth_authorization_code";
    const data = await this.supa<{
      code?: string;
      mcp_client_id?: string;
      expires_at?: string;
    }>(`/rest/v1/rpc/${operation}`, {
      method: "POST",
      body: JSON.stringify({
        p_node_id: input.nodeId,
        ...(input.previousToken ? { p_previous_token: input.previousToken } : {}),
        p_oauth_client_id: input.oauthClientId,
        p_client_name: input.clientName,
        p_redirect_uri: input.redirectUri,
        p_code_challenge: input.codeChallenge,
        p_scope: input.scope,
      }),
    });
    if (!data?.code || typeof data.code !== "string") {
      throw new Error("Authorization server did not return an authorization code.");
    }
    return {
      code: data.code,
      mcpClientId: typeof data.mcp_client_id === "string" ? data.mcp_client_id : undefined,
      expiresAt: typeof data.expires_at === "string" ? data.expires_at : undefined,
    };
  }

  public async lookupDevicePair(userCode: string): Promise<DevicePairingDetails> {
    const token = this.session?.access_token;
    if (!token) throw new Error("Sign in to verify this device pairing code.");
    const res = await fetch(
      `/api/device-auth/lookup?user_code=${encodeURIComponent(userCode.trim().toUpperCase())}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        cache: "no-store",
      }
    );
    const data = (await res.json().catch(() => null)) as
      | (DevicePairingDetails & { error?: string; message?: string; ok?: boolean })
      | null;
    if (!res.ok || !data || data.ok === false || !data.user_code) {
      throw new Error(data?.message || data?.error || "Device pairing code not found or expired.");
    }
    return data;
  }

  public async approveDevicePair(userCode: string): Promise<DevicePairingDecisionResult> {
    const token = this.session?.access_token;
    if (!token) throw new Error("Sign in to approve this device.");
    const res = await fetch("/api/device-auth/approve", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ user_code: userCode.trim().toUpperCase() }),
    });
    const data = (await res.json().catch(() => null)) as
      | (DevicePairingDecisionResult & { error?: string; message?: string; ok?: boolean })
      | null;
    if (!res.ok || !data || data.ok === false) {
      throw new Error(data?.message || data?.error || "Unable to approve device pairing code.");
    }
    return data;
  }

  public async denyDevicePair(userCode: string): Promise<DevicePairingDecisionResult> {
    const token = this.session?.access_token;
    if (!token) throw new Error("Sign in to deny this device.");
    const res = await fetch("/api/device-auth/deny", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ user_code: userCode.trim().toUpperCase() }),
    });
    const data = (await res.json().catch(() => null)) as
      | (DevicePairingDecisionResult & { error?: string; message?: string; ok?: boolean })
      | null;
    if (!res.ok || !data || data.ok === false) {
      throw new Error(data?.message || data?.error || "Unable to deny device pairing code.");
    }
    return data;
  }

  public async denyOwnedDevicePairing(pairingId: string): Promise<{ status: string }> {
    if (!this.session?.access_token) throw new Error("Sign in to deny this device pairing request.");
    const res = await this.supa<{ status?: string }>("/rest/v1/rpc/deny_owned_device_pairing_request", {
      method: "POST",
      body: JSON.stringify({ p_pairing_id: pairingId }),
    });
    this.snapshotRpcCache = null;
    return { status: typeof res?.status === "string" ? res.status : "denied" };
  }

  private emitEvent(
    event: PortalTelemetryEvent,
    properties: Record<string, string | boolean>
  ): void {
    emitPortalEvent(event, properties, this.accountTelemetryEnabled);
  }

  /* Honor ?switch=1 and ?account=<email> links from the marketing site account picker. */
  private consumeAccountSwitchParams(): void {
    const search = window.location?.search;
    if (!search) return;
    const params = new URLSearchParams(search);
    const hasSwitch = params.get("switch") === "1" || params.get("switch") === "true";
    const requestedAccount = params.get("account")?.trim() || null;
    if (!hasSwitch && !requestedAccount) return;

    if (hasSwitch) {
      this.sessionGeneration += 1;
      this.refreshPromises.clear();
      this.slowCache = null;
      this.historyCache = null;
      this.snapshotRpcCache = null;
      this.accountTelemetryEnabled = null;
      this.session = null;
      saveStoredSession(this.env, null);
      this.prefillEmail = requestedAccount;
    } else if (requestedAccount) {
      const currentEmail = this.session?.user?.email?.trim().toLowerCase() ?? null;
      if (this.session && currentEmail !== requestedAccount.toLowerCase()) {
        this.sessionGeneration += 1;
        this.refreshPromises.clear();
        this.slowCache = null;
        this.historyCache = null;
        this.accountTelemetryEnabled = null;
        this.session = null;
        saveStoredSession(this.env, null);
      }
      if (!this.session) {
        this.prefillEmail = requestedAccount;
      }
    }

    params.delete("switch");
    params.delete("account");
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash || ""}`;
    try {
      window.history?.replaceState?.(null, "", nextUrl);
    } catch {
      // Ignore history restrictions.
    }
  }

  private async hydratePkceSessionIfPresent(): Promise<void> {
    if (typeof window === "undefined") return;
    const pathname = window.location.pathname;
    const search = window.location.search;
    if (isDevicePairLocation(pathname, search)) {
      return;
    }
    const params = new URLSearchParams(search);
    if (!params.has("code") && !params.has("error_description")) {
      return;
    }
    const env = this.env;
    const gen = this.sessionGeneration;
    const client = this.getSupabaseClient(env);
    const { data, error } = await client.auth.getSession();
    if (this.sessionGeneration !== gen) return;
    if (!error && data.session?.access_token) {
      this.sessionGeneration += 1;
      this.refreshPromises.clear();
      this.accountTelemetryEnabled = null;
      this.prefillEmail = null;
      const stored = toStoredSession(data.session);
      this.session = stored;
      saveStoredSession(env, stored);
      const nextUrl = `${window.location.pathname}${window.location.hash || ""}`;
      try {
        window.history.replaceState(null, "", nextUrl);
      } catch {
        // Ignore history restrictions.
      }
    }
  }

  /* Single-flight refresh via @supabase/supabase-js per session generation so concurrent 401s rotate once and retired envs never clobber active state. */
  private refreshSessionOnce(
    env: CloudEnvKey,
    gen: number,
    refreshToken: string
  ): Promise<StoredSession | null> {
    const existing = this.refreshPromises.get(gen);
    if (existing) {
      return existing;
    }

    const client = this.getSupabaseClient(env);
    const runRefresh = async (): Promise<StoredSession | null> => {
      try {
        const { data, error } = await client.auth.refreshSession({
          refresh_token: refreshToken,
        });
        if (error || !data.session?.access_token) {
          // Only clear stored session on definitive auth rejection (400/401/403 or invalid_grant),
          // never on transient network drops / wake-from-sleep fetch failures.
          const errStatus = typeof (error as { status?: unknown } | null)?.status === "number"
            ? (error as { status: number }).status
            : null;
          const errName = typeof (error as { name?: unknown } | null)?.name === "string"
            ? (error as { name: string }).name
            : "";
          const errMsg = typeof error?.message === "string" ? error.message : "";
          const isTransientNetworkError =
            errName === "AuthRetryableFetchError" ||
            errStatus === 0 ||
            (errStatus !== null && errStatus >= 500) ||
            /failed to fetch|load failed|network|timed? ?out|abort/i.test(errMsg);
          if (
            !isTransientNetworkError &&
            this.sessionGeneration === gen &&
            this.session?.refresh_token === refreshToken
          ) {
            this.session = null;
            this.accountTelemetryEnabled = null;
            saveStoredSession(env, null);
          }
          return null;
        }
        if (this.sessionGeneration !== gen) {
          return null;
        }
        const refreshed = toStoredSession(data.session);
        if (!refreshed?.access_token) return null;
        const merged: StoredSession = {
          access_token: refreshed.access_token,
          refresh_token: refreshed.refresh_token ?? refreshToken,
          ...(typeof refreshed.expires_at === "number" ? { expires_at: refreshed.expires_at } : {}),
          ...(typeof refreshed.expires_in === "number" ? { expires_in: refreshed.expires_in } : {}),
          ...(typeof refreshed.token_type === "string" ? { token_type: refreshed.token_type } : {}),
          user: refreshed.user ?? this.session?.user,
        };
        this.session = merged;
        saveStoredSession(env, merged);
        return merged;
      } catch {
        return null;
      }
    };

    const promise = runRefresh().finally(() => {
      if (this.refreshPromises.get(gen) === promise) {
        this.refreshPromises.delete(gen);
      }
    });

    this.refreshPromises.set(gen, promise);
    return promise;
  }

  private async supa<T>(
    path: string,
    init?: RequestInit,
    hasRetried = false,
    overrideSession?: StoredSession
  ): Promise<T> {
    const env = this.env;
    const gen = this.sessionGeneration;
    let session = overrideSession ?? this.session;
    if (!session?.access_token) {
      throw new Error("Sign in required.");
    }
    if (
      !hasRetried &&
      typeof session.expires_at === "number" &&
      session.expires_at * 1000 - Date.now() < 30_000 &&
      session.refresh_token
    ) {
      const refreshed = await this.refreshSessionOnce(env, gen, session.refresh_token);
      if (this.sessionGeneration !== gen) {
        throw new StaleSessionError();
      }
      if (refreshed?.access_token) {
        session = refreshed;
      }
    }
    const cfg = this.cfg(env);
    const reqMethod = (init?.method ?? "GET").toUpperCase();
    const fetchOnce = () =>
      fetch(`${cfg.url}${path}`, {
        signal: AbortSignal.timeout(10_000),
        ...init,
        headers: {
          apikey: cfg.publishableKey,
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
          ...(init?.headers ?? {}),
        },
      });
    let res: Response;
    try {
      res = await fetchOnce();
    } catch (firstErr) {
      // On mobile/desktop wake-from-sleep, an idle HTTP/2 socket often drops the first GET with
      // TypeError ("Load failed" / "Failed to fetch") or AbortError. Retry safe idempotent GETs once
      // before surfacing an outage banner; never retry mutations or when offline.
      const online = typeof navigator === "undefined" || navigator.onLine !== false;
      if (init?.signal?.aborted || reqMethod !== "GET" || !online || this.sessionGeneration !== gen) {
        throw firstErr;
      }
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (this.sessionGeneration !== gen) {
        throw new StaleSessionError();
      }
      res = await fetchOnce();
    }
    if (this.sessionGeneration !== gen) {
      throw new StaleSessionError();
    }
    const text = await res.text();
    if (this.sessionGeneration !== gen) {
      throw new StaleSessionError();
    }
    const data = safeJsonParse(text);
    if (!res.ok) {
      if (res.status === 401) {
        if (!hasRetried) {
          // If a peer request already rotated the access token for this generation, retry directly without reusing the old refresh_token.
          if (
            this.sessionGeneration === gen &&
            this.session?.access_token &&
            this.session.access_token !== session.access_token
          ) {
            return this.supa<T>(path, init, true, this.session);
          }
          if (session.refresh_token) {
            const refreshed = await this.refreshSessionOnce(env, gen, session.refresh_token);
            if (this.sessionGeneration !== gen) {
              throw new StaleSessionError();
            }
            if (refreshed?.access_token) {
              return this.supa<T>(path, init, true, refreshed);
            }
          } else if (
            this.sessionGeneration === gen &&
            this.session?.access_token === session.access_token
          ) {
            this.session = null;
            this.accountTelemetryEnabled = null;
            saveStoredSession(env, null);
          }
        } else if (
          this.sessionGeneration === gen &&
          this.session?.access_token === session.access_token
        ) {
          this.session = null;
          this.accountTelemetryEnabled = null;
          saveStoredSession(env, null);
        }
      }
      const msg =
        data && typeof data === "object" && "message" in data
          ? String((data as { message: unknown }).message)
          : `Control plane request failed (${res.status})`;
      throw new Error(msg);
    }
    return data as T;
  }

  private async detectAuthProviders(
    env: CloudEnvKey = this.env
  ): Promise<{ googleEnabled: boolean; githubEnabled: boolean }> {
    try {
      const cfg = this.cfg(env);
      const res = await fetch(`${cfg.url}/auth/v1/settings`, {
        signal: AbortSignal.timeout(8_000),
        headers: { apikey: cfg.publishableKey },
      });
      if (!res.ok) return { googleEnabled: false, githubEnabled: false };
      const settings = (await res.json()) as { external?: { google?: boolean; github?: boolean } };
      return {
        googleEnabled: settings.external?.google === true,
        githubEnabled: settings.external?.github === true,
      };
    } catch {
      return { googleEnabled: false, githubEnabled: false };
    }
  }

  public switchEnv(env: CloudEnvKey): void {
    this.sessionGeneration += 1;
    this.refreshPromises.clear();
    this.takeoverE2eeKeys.clear();
    this.slowCache = null;
    this.historyCache = null;
    this.snapshotRpcCache = null;
    this.accountTelemetryEnabled = null;
    this.explicitEnvOverride = true;
    this.env = env;
    this.runtimeConfig = getFallbackRuntimeConfig(env);
    this.runtimeConfigLoaded = false;
    try {
      window.sessionStorage.setItem(ENV_KEY, env);
    } catch {
      // Ignore.
    }
    this.session = loadStoredSession(env);
  }

  public async signInWithPassword(email: string, password: string): Promise<void> {
    await this.ensureRuntimeConfig();
    const env = this.env;
    const gen = this.sessionGeneration;
    const client = this.getSupabaseClient(env);
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (this.sessionGeneration !== gen) {
      throw new StaleSessionError();
    }
    const stored = toStoredSession(data.session);
    if (error || !stored?.access_token) {
      throw new Error(error?.message || "Sign-in failed.");
    }
    this.sessionGeneration += 1;
    this.refreshPromises.clear();
    this.accountTelemetryEnabled = null;
    this.prefillEmail = null;
    this.session = stored;
    saveStoredSession(env, stored);
  }

  public startOAuth(provider: "google" | "github"): void {
    const hostname = window.location.hostname.toLowerCase();
    const returnPath = `${window.location.pathname}${window.location.search}`;
    if (returnPath.includes("/oauth") || returnPath.includes("/pair") || new URLSearchParams(window.location.search).has("focus")) {
      savePendingAuthReturn(returnPath);
    }
    const isProd = isProductionHostname(hostname);
    const basePath = window.location.pathname.startsWith("/portal") ? "/portal/" : "/";
    const redirectUrl = new URL(`${window.location.origin}${basePath}`);
    if (!isProd && this.env !== "prod") {
      redirectUrl.searchParams.set("env", this.env);
    }
    const focus = new URLSearchParams(window.location.search).get("focus");
    if (focus) redirectUrl.searchParams.set("focus", focus);

    const client = this.getSupabaseClient(this.env);
    void client.auth
      .signInWithOAuth({
        provider,
        options: {
          redirectTo: redirectUrl.toString(),
          skipBrowserRedirect: true,
        },
      })
      .then(({ data, error }) => {
        if (!error && data?.url) {
          window.location.assign(data.url);
        }
      });
  }

  public async signOut(): Promise<void> {
    const env = this.env;
    this.sessionGeneration += 1;
    this.refreshPromises.clear();
    this.takeoverE2eeKeys.clear();
    this.accountTelemetryEnabled = null;
    this.prefillEmail = null;
    this.slowCache = null;
    this.historyCache = null;
    this.snapshotRpcCache = null;
    this.session = null;
    saveStoredSession(env, null);
    try {
      const client = this.getSupabaseClient(env);
      await client.auth.signOut({ scope: "local" });
    } catch {
      // Local sign-out already cleared stored state.
    }
  }

  private signedOutSnapshot(
    env: CloudEnvKey,
    providers: { googleEnabled: boolean; githubEnabled: boolean }
  ): PortalSnapshot {
    return {
      status: {
        connected: false,
        mode: "cloud",
        version: typeof __HANSONHUB_VERSION__ === "string" ? __HANSONHUB_VERSION__ : "0.1.0",
        endpoint: `${this.cfg(env).relayUrl}/mcp`,
        paused: false,
        telemetryEnabled: true,
      },
      hubControls: {
        autoLaunch: false,
        headlessMode: true,
        fileStaging: false,
        keepAwake: false,
        agentAutoApprove: false,
        agentAutoApproveExpiresAt: null,
      },
      auth: {
        requiresSignIn: true,
        email: null,
        prefillEmail: this.prefillEmail,
        env,
        googleEnabled: providers.googleEnabled,
        githubEnabled: providers.githubEnabled,
      },
      account: {
        id: null,
        email: null,
        displayName: "",
        username: "",
        providers: [],
        hasPassword: false,
        createdAt: null,
      },
      subscription: emptySubscription(),
      waitlist: [],
      usageAnalytics: buildAnalyticsFromAudit([], 14),
      nodes: [],
      profiles: [],
      profileDomains: [],
      clients: [],
      policies: [],
      approvals: [],
      proposals: [],
      settingProposals: [],
      blockedOrigins: [],
      audit: [],
    };
  }

  public async loadSnapshot(options?: { force?: boolean }): Promise<PortalSnapshot> {
    await this.ensureRuntimeConfig();
    await this.hydratePkceSessionIfPresent();
    const env = this.env;
    const gen = this.sessionGeneration;
    const nowMs = Date.now();
    const reuseSlow =
      options?.force !== true &&
      this.slowCache !== null &&
      this.slowCache.gen === gen &&
      nowMs - this.slowCache.fetchedAt < 60_000;
    const reuseHistory =
      options?.force !== true &&
      this.historyCache !== null &&
      this.historyCache.gen === gen &&
      nowMs - this.historyCache.fetchedAt < 30_000;

    const providers = reuseSlow
      ? this.slowCache!.providers
      : await this.detectAuthProviders(env);
    if (this.sessionGeneration !== gen) {
      throw new StaleSessionError();
    }

    if (!this.session?.access_token) {
      return this.signedOutSnapshot(env, providers);
    }

    // Run retention sweep on forced loads or every 60s instead of every background poll (HH-49).
    if (!reuseSlow) {
      await this.supa("/rest/v1/rpc/sweep_expired_requests", {
        method: "POST",
        body: JSON.stringify({ p_retention_days: 14 }),
      }).catch(() => undefined);
    }

    if (this.sessionGeneration !== gen) {
      throw new StaleSessionError();
    }
    if (!this.session?.access_token) {
      return this.signedOutSnapshot(env, providers);
    }

    const nowIsoEncoded = encodeURIComponent(new Date().toISOString());

    // Resolve parallel reads before checking session generation. Only a successful
    // empty inventory can clear previously verified pairings in the query cache.
    let inventoryUnavailable = false;
    const failedInventory = (): Array<Record<string, unknown>> => {
      inventoryUnavailable = true;
      return [];
    };
    const failedNotificationSources: string[] = [];
    const recordNotificationFailure = (label: string) => {
      if (!failedNotificationSources.includes(label)) {
        failedNotificationSources.push(label);
      }
    };

    const includeHistory = !reuseHistory;
    const canReuseRpcRows =
      options?.force !== true &&
      this.snapshotRpcCache !== null &&
      this.snapshotRpcCache.gen === gen &&
      (!includeHistory || this.historyCache !== null && this.historyCache.gen === gen);
    const sinceHash = canReuseRpcRows
      ? includeHistory
        ? this.snapshotRpcCache!.fullHash ?? null
        : this.snapshotRpcCache!.coreHash ?? null
      : null;

    type BundledPortalSnapshotRpc = {
      unchanged?: boolean;
      version_hash?: string;
      accounts?: Array<Record<string, unknown>>;
      nodes?: Array<Record<string, unknown>>;
      profiles?: Array<Record<string, unknown>>;
      clients?: Array<Record<string, unknown>>;
      policies?: Array<Record<string, unknown>>;
      pending_approvals?: Array<Record<string, unknown>>;
      pending_proposals?: Array<Record<string, unknown>>;
      pending_setting_proposals?: Array<Record<string, unknown>>;
      owned_device_pairings?: Array<Record<string, unknown>>;
      profile_domains?: Array<Record<string, unknown>>;
      reviewed_approvals?: Array<Record<string, unknown>>;
      reviewed_proposals?: Array<Record<string, unknown>>;
      reviewed_setting_proposals?: Array<Record<string, unknown>>;
      blocked_origins?: Array<Record<string, unknown>>;
      audit?: Array<Record<string, unknown>>;
    };

    let bundledRpc: BundledPortalSnapshotRpc | null = null;
    let bundledRpcUnchanged = false;
    if (!this.snapshotRpcUnsupported) {
      try {
        const res = await this.supa<BundledPortalSnapshotRpc>("/rest/v1/rpc/get_portal_snapshot", {
          method: "POST",
          body: JSON.stringify({
            p_include_history: includeHistory,
            p_since_hash: sinceHash,
          }),
        });
        if (res && typeof res === "object" && typeof res.version_hash === "string") {
          if (res.unchanged === true && canReuseRpcRows) {
            bundledRpcUnchanged = true;
            if (includeHistory && this.historyCache && this.historyCache.gen === gen) {
              this.historyCache.fetchedAt = Date.now();
            }
            bundledRpc = {
              version_hash: res.version_hash,
              ...this.snapshotRpcCache!.raw,
              ...(includeHistory && this.historyCache
                ? {
                    profile_domains: this.historyCache.profileDomainsRaw,
                    reviewed_approvals: this.historyCache.reviewedApprovalsRaw,
                    reviewed_proposals: this.historyCache.reviewedProposalsRaw,
                    reviewed_setting_proposals: this.historyCache.reviewedSettingProposalsRaw,
                    blocked_origins: this.historyCache.blockedOriginsRaw,
                    audit: this.historyCache.auditRaw,
                  }
                : {}),
            };
          } else if (Array.isArray(res.nodes) && Array.isArray(res.profiles)) {
            bundledRpc = res;
          }
        }
      } catch (err) {
        if (/404|PGRST202|get_portal_snapshot|not found/i.test(String(err))) {
          this.snapshotRpcUnsupported = true;
        }
      }
    }

    if (this.sessionGeneration !== gen) {
      throw new StaleSessionError();
    }
    if (!this.session?.access_token) {
      return this.signedOutSnapshot(env, providers);
    }

    const [
      authUser,
      waitlistRaw,
      analyticsRaw,
    ] = await Promise.all([
      reuseSlow && this.slowCache!.authUser !== undefined
        ? Promise.resolve(this.slowCache!.authUser)
        : this.supa<StoredSession["user"]>("/auth/v1/user").catch(() => this.session?.user),
      reuseSlow
        ? Promise.resolve(this.slowCache!.waitlistRaw)
        : this.supa<Array<{ plan_tier?: string; created_at?: string }>>(
            "/rest/v1/rpc/get_my_waitlist_status",
            { method: "POST", body: JSON.stringify({}) }
          ).catch(() => []),
      reuseSlow
        ? Promise.resolve(this.slowCache!.analyticsRaw)
        : this.supa<{
            days?: number;
            daily?: Array<{
              day_index?: number;
              date?: string;
              prev_date?: string;
              current_calls?: number;
              prev_calls?: number;
            }>;
            decisions?: { auto_reads?: number; approved_writes?: number; blocked?: number };
            top_clients?: Array<{ client_id?: string; calls?: number }>;
            top_origins?: Array<{ origin?: string; calls?: number }>;
          }>("/rest/v1/rpc/get_usage_analytics", {
            method: "POST",
            body: JSON.stringify({ p_days: 14 }),
          }).catch(() => null),
    ]);

    let accounts: Array<Record<string, unknown>>;
    let nodes: Array<Record<string, unknown>>;
    let profiles: Array<Record<string, unknown>>;
    let profileDomains: Array<Record<string, unknown>>;
    let clients: Array<Record<string, unknown>>;
    let policies: Array<Record<string, unknown>>;
    let pendingApprovalsRaw: Array<Record<string, unknown>>;
    let reviewedApprovalsRaw: Array<Record<string, unknown>>;
    let pendingProposalsRaw: Array<Record<string, unknown>>;
    let reviewedProposalsRaw: Array<Record<string, unknown>>;
    let pendingSettingProposalsRaw: Array<Record<string, unknown>>;
    let reviewedSettingProposalsRaw: Array<Record<string, unknown>>;
    let blocked: Array<Record<string, unknown>>;
    let audit: Array<Record<string, unknown>>;
    let ownedPairingsRaw: Array<Record<string, unknown>>;

    if (bundledRpc) {
      accounts = bundledRpc.accounts ?? [];
      nodes = bundledRpc.nodes ?? [];
      profiles = bundledRpc.profiles ?? [];
      clients = bundledRpc.clients ?? [];
      policies = bundledRpc.policies ?? [];
      pendingApprovalsRaw = bundledRpc.pending_approvals ?? [];
      pendingProposalsRaw = bundledRpc.pending_proposals ?? [];
      pendingSettingProposalsRaw = bundledRpc.pending_setting_proposals ?? [];
      ownedPairingsRaw = bundledRpc.owned_device_pairings ?? [];
      profileDomains = includeHistory ? (bundledRpc.profile_domains ?? []) : this.historyCache!.profileDomainsRaw;
      reviewedApprovalsRaw = includeHistory ? (bundledRpc.reviewed_approvals ?? []) : this.historyCache!.reviewedApprovalsRaw;
      reviewedProposalsRaw = includeHistory ? (bundledRpc.reviewed_proposals ?? []) : this.historyCache!.reviewedProposalsRaw;
      reviewedSettingProposalsRaw = includeHistory
        ? (bundledRpc.reviewed_setting_proposals ?? [])
        : this.historyCache!.reviewedSettingProposalsRaw;
      blocked = includeHistory ? (bundledRpc.blocked_origins ?? []) : this.historyCache!.blockedOriginsRaw;
      audit = includeHistory ? (bundledRpc.audit ?? []) : this.historyCache!.auditRaw;
    } else {
      const accountPaths = [
        "/rest/v1/operator_accounts?select=id,display_name,username,plan_tier,max_active_nodes,max_profiles_per_node,monthly_relay_call_cap,monthly_relay_calls_used,relay_usage_period_start,nodes_paused,telemetry_enabled,hub_auto_launch,hub_file_staging,hub_keep_awake,hub_headless_mode,hub_agent_auto_approve,hub_agent_auto_approve_expires_at,hub_controls,hub_controls_revision,stripe_subscription_status,created_at&limit=1",
        "/rest/v1/operator_accounts?select=id,display_name,username,plan_tier,max_active_nodes,max_profiles_per_node,monthly_relay_call_cap,monthly_relay_calls_used,relay_usage_period_start,nodes_paused,telemetry_enabled,hub_auto_launch,hub_file_staging,hub_keep_awake,hub_headless_mode,hub_agent_auto_approve,hub_agent_auto_approve_expires_at,stripe_subscription_status,created_at&limit=1",
        "/rest/v1/operator_accounts?select=id,display_name,username,plan_tier,max_active_nodes,max_profiles_per_node,monthly_relay_call_cap,monthly_relay_calls_used,relay_usage_period_start,nodes_paused,telemetry_enabled,hub_auto_launch,hub_file_staging,hub_keep_awake,hub_agent_auto_approve,hub_agent_auto_approve_expires_at,stripe_subscription_status,created_at&limit=1",
        "/rest/v1/operator_accounts?select=id,display_name,username,plan_tier,max_active_nodes,max_profiles_per_node,monthly_relay_call_cap,monthly_relay_calls_used,relay_usage_period_start,nodes_paused,telemetry_enabled,stripe_subscription_status,created_at&limit=1",
        "/rest/v1/operator_accounts?select=id,display_name,plan_tier,max_active_nodes,max_profiles_per_node,monthly_relay_call_cap,monthly_relay_calls_used,relay_usage_period_start,nodes_paused,telemetry_enabled,stripe_subscription_status,created_at&limit=1",
      ];
      const nodePaths = [
        "/rest/v1/nodes?select=transport,id,name,platform,daemon_version,status,last_seen_at,keep_awake,vault_health,pairing_token_expires_at,priority&order=priority.asc,created_at.desc",
        "/rest/v1/nodes?select=transport,id,name,platform,daemon_version,status,last_seen_at,keep_awake,vault_health,pairing_token_expires_at&order=created_at.desc",
        "/rest/v1/nodes?select=transport,id,name,platform,daemon_version,status,last_seen_at,keep_awake,vault_health&order=created_at.desc",
        "/rest/v1/nodes?select=transport,id,name,platform,daemon_version,status,last_seen_at,keep_awake&order=created_at.desc",
        "/rest/v1/nodes?select=id,name,platform,daemon_version,status,last_seen_at,keep_awake&order=created_at.desc",
        "/rest/v1/nodes?select=id,name,platform,daemon_version,status,last_seen_at&order=created_at.desc",
      ];
      const profilePaths = [
        "/rest/v1/node_profiles?select=is_protected,node_id,profile_id,display_name,health_status,browser_running,browser_kind,stream_mode,runtime_state,auto_launch,staging_enabled,health_changed_at,updated_at&order=updated_at.desc",
        "/rest/v1/node_profiles?select=is_protected,node_id,profile_id,display_name,health_status,browser_running,browser_kind,stream_mode,auto_launch,staging_enabled,health_changed_at,updated_at&order=updated_at.desc",
        "/rest/v1/node_profiles?select=is_protected,node_id,profile_id,display_name,health_status,auto_launch,staging_enabled,health_changed_at,updated_at&order=updated_at.desc",
        "/rest/v1/node_profiles?select=is_protected,node_id,profile_id,display_name,health_status,auto_launch,staging_enabled,updated_at&order=updated_at.desc",
        "/rest/v1/node_profiles?select=is_protected,node_id,profile_id,display_name,health_status,auto_launch,staging_enabled&order=updated_at.desc",
        "/rest/v1/node_profiles?select=node_id,profile_id,display_name,health_status,auto_launch,staging_enabled&order=updated_at.desc",
        "/rest/v1/node_profiles?select=node_id,profile_id,display_name,health_status&order=updated_at.desc",
      ];

      [
        accounts,
        nodes,
        profiles,
        profileDomains,
        clients,
        policies,
        pendingApprovalsRaw,
        reviewedApprovalsRaw,
        pendingProposalsRaw,
        reviewedProposalsRaw,
        pendingSettingProposalsRaw,
        reviewedSettingProposalsRaw,
        blocked,
        audit,
        ownedPairingsRaw,
      ] = await Promise.all([
        this.supaFallback(
          this.accountHubColumnsUnsupported ? accountPaths.slice(1) : accountPaths,
          { match: /400|42703|hub_controls/i, mark: () => { this.accountHubColumnsUnsupported = true; } },
          failedInventory
        ),
        this.supaFallback(
          this.nodePriorityColumnUnsupported
            ? this.nodeExpiryColumnUnsupported
              ? nodePaths.slice(2)
              : nodePaths.slice(1)
            : nodePaths,
          {
            match: /400|403|42501|42703|priority|pairing_token_expires_at/i,
            mark: () => {
              this.nodePriorityColumnUnsupported = true;
            },
          },
          failedInventory
        ),
        this.supaFallback(
          this.profileStreamColumnsUnsupported ? profilePaths.slice(1) : profilePaths,
          { match: /400|42703|browser_running|stream_mode/i, mark: () => { this.profileStreamColumnsUnsupported = true; } },
          failedInventory
        ),
        reuseHistory
          ? Promise.resolve(this.historyCache!.profileDomainsRaw)
          : this.supa<Array<Record<string, unknown>>>(
              "/rest/v1/node_profile_domains?select=node_id,profile_id,origin,auth_state,last_seen_at&order=updated_at.desc&limit=500"
            ).catch(() => []),
        this.supa<Array<Record<string, unknown>>>(
          "/rest/v1/node_clients?select=node_id,client_id,name,scope_mode,revoked_at&order=updated_at.desc"
        ).catch(failedInventory),
        this.supaFallback(
          [
            "/rest/v1/node_policies?select=id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,action_rules,granted_by,expires_at,revoked_at&order=updated_at.desc&limit=500",
            "/rest/v1/node_policies?select=id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,action_rules,expires_at,revoked_at&order=updated_at.desc&limit=500",
            "/rest/v1/node_policies?select=id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,expires_at,revoked_at&order=updated_at.desc&limit=500",
          ],
          undefined,
          failedInventory
        ),
        this.supaFallback(
          [
            `/rest/v1/approval_requests?select=id,node_id,client_id,profile_id,origin,action_type,challenge_kind,target_summary,status,created_at,expires_at&status=eq.pending&expires_at=gt.${nowIsoEncoded}&order=created_at.desc&limit=50`,
            `/rest/v1/approval_requests?select=id,node_id,client_id,profile_id,origin,action_type,target_summary,status,created_at,expires_at&status=eq.pending&expires_at=gt.${nowIsoEncoded}&order=created_at.desc&limit=50`,
          ],
          undefined,
          () => {
            recordNotificationFailure("approvals");
            return [];
          }
        ),
        reuseHistory
          ? Promise.resolve(this.historyCache!.reviewedApprovalsRaw)
          : this.supaFallback(
              [
                "/rest/v1/approval_requests?select=id,node_id,client_id,profile_id,origin,action_type,challenge_kind,target_summary,status,created_at,expires_at&status=neq.pending&order=created_at.desc&limit=50",
                "/rest/v1/approval_requests?select=id,node_id,client_id,profile_id,origin,action_type,target_summary,status,created_at,expires_at&status=neq.pending&order=created_at.desc&limit=50",
              ],
              undefined,
              () => []
            ),
        this.supaFallback(
          [
            `/rest/v1/policy_change_requests?select=id,node_id,client_id,profile_id,origin,action_category,requested_tier,decided_tier,reason,status,created_at,expires_at&status=eq.pending&expires_at=gt.${nowIsoEncoded}&order=created_at.desc&limit=50`,
            `/rest/v1/policy_change_requests?select=id,node_id,client_id,profile_id,origin,action_category,requested_tier,reason,status,created_at,expires_at&status=eq.pending&expires_at=gt.${nowIsoEncoded}&order=created_at.desc&limit=50`,
          ],
          undefined,
          () => {
            recordNotificationFailure("policy requests");
            return [];
          }
        ),
        reuseHistory
          ? Promise.resolve(this.historyCache!.reviewedProposalsRaw)
          : this.supaFallback(
              [
                "/rest/v1/policy_change_requests?select=id,node_id,client_id,profile_id,origin,action_category,requested_tier,decided_tier,reason,status,created_at,expires_at&status=neq.pending&order=created_at.desc&limit=50",
                "/rest/v1/policy_change_requests?select=id,node_id,client_id,profile_id,origin,action_category,requested_tier,reason,status,created_at,expires_at&status=neq.pending&order=created_at.desc&limit=50",
              ],
              undefined,
              () => []
            ),
        this.supa<Array<Record<string, unknown>>>(
          `/rest/v1/setting_change_requests?select=id,node_id,client_id,setting,profile_id,requested_value,reason,status,created_at,expires_at&status=eq.pending&expires_at=gt.${nowIsoEncoded}&order=created_at.desc&limit=50`
        ).catch(() => {
          recordNotificationFailure("setting requests");
          return [];
        }),
        reuseHistory
          ? Promise.resolve(this.historyCache!.reviewedSettingProposalsRaw)
          : this.supa<Array<Record<string, unknown>>>(
              "/rest/v1/setting_change_requests?select=id,node_id,client_id,setting,profile_id,requested_value,reason,status,created_at,expires_at&status=neq.pending&order=created_at.desc&limit=50"
            ).catch(() => []),
        reuseHistory
          ? Promise.resolve(this.historyCache!.blockedOriginsRaw)
          : this.supaFallback(
              [
                "/rest/v1/node_blocked_origins?select=node_id,client_id,profile_id,origin,resource_types,is_tracker,hit_count,last_seen_at&order=last_seen_at.desc&limit=100",
                "/rest/v1/node_blocked_origins?select=node_id,client_id,profile_id,origin,resource_types,hit_count,last_seen_at&order=last_seen_at.desc&limit=50",
                "/rest/v1/node_blocked_origins?select=node_id,client_id,profile_id,origin,hit_count,last_seen_at&order=last_seen_at.desc&limit=50",
              ],
              undefined,
              () => []
            ),
        reuseHistory
          ? Promise.resolve(this.historyCache!.auditRaw)
          : this.supa<Array<Record<string, unknown>>>(
              "/rest/v1/audit_events?select=id,node_id,profile_id,ts,action,origin,decision,reason_code,client_id&order=ts.desc,id.desc&limit=100"
            ).catch(() => []),
        this.ownedPairingsRpcUnsupported
          ? Promise.resolve([])
          : this.supa<Array<Record<string, unknown>>>(
              "/rest/v1/rpc/list_owned_pending_device_pairings",
              { method: "POST", body: JSON.stringify({}) }
            ).catch((err) => {
              if (/404|PGRST202|list_owned_pending_device_pairings|not found/i.test(String(err))) {
                this.ownedPairingsRpcUnsupported = true;
              }
              return [];
            }),
      ]);
    }

    if (this.sessionGeneration !== gen) {
      throw new StaleSessionError();
    }
    if (!this.session?.access_token) {
      return this.signedOutSnapshot(env, providers);
    }

    if (inventoryUnavailable || ![accounts, nodes, profiles, clients, policies].every(Array.isArray)) {
      throw new Error("Could not refresh devices, profiles or clients.");
    }

    // Read the freshest JWT AFTER parallel this.supa() calls so a rotated token is always used.
    const freshToken = this.session.access_token;
    const skipBillingDuringBackoff = Date.now() < this.billingUnavailableUntil;
    const subRaw = reuseSlow
      ? this.slowCache!.subRaw
      : skipBillingDuringBackoff
        ? null
        : await fetch("/api/billing/subscription", {
            signal: AbortSignal.timeout(8_000),
            headers: { Authorization: `Bearer ${freshToken}` },
          })
            .then((r) => {
              if (r.ok) {
                this.billingUnavailableUntil = 0;
                return r.json() as Promise<PortalSubscriptionInfo>;
              }
              if (r.status === 503 || r.status === 404) {
                this.billingUnavailableUntil = Date.now() + 5 * 60_000;
              }
              return null;
            })
            .catch(() => {
              this.billingUnavailableUntil = Date.now() + 60_000;
              return null;
            });

    if (!reuseSlow && this.sessionGeneration === gen) {
      this.slowCache = {
        gen,
        fetchedAt: Date.now(),
        providers,
        waitlistRaw,
        analyticsRaw,
        subRaw,
        authUser,
      };
    }

    let auditTotal: number | null | undefined = reuseHistory
      ? this.historyCache?.auditTotal
      : undefined;
    if (!reuseHistory && audit.length >= 100 && this.sessionGeneration === gen) {
      auditTotal = await this.countAuditFilter("all").catch(() => null);
    }

    if (!reuseHistory && this.sessionGeneration === gen) {
      this.historyCache = {
        gen,
        fetchedAt: Date.now(),
        profileDomainsRaw: profileDomains,
        reviewedApprovalsRaw,
        reviewedProposalsRaw,
        reviewedSettingProposalsRaw,
        blockedOriginsRaw: blocked,
        auditRaw: audit,
        auditTotal,
      };
    }

    if (this.sessionGeneration !== gen) {
      throw new StaleSessionError();
    }
    if (!this.session?.access_token) {
      return this.signedOutSnapshot(env, providers);
    }

    const approvals = mergeUniqueById(pendingApprovalsRaw, reviewedApprovalsRaw);
    const proposals = mergeUniqueById(pendingProposalsRaw, reviewedProposalsRaw);
    const settingProposals = mergeUniqueById(pendingSettingProposalsRaw, reviewedSettingProposalsRaw);

    const accountRow = accounts[0];
    this.accountTelemetryEnabled =
      accountRow && typeof accountRow.telemetry_enabled === "boolean"
        ? accountRow.telemetry_enabled
        : null;
    const account = accountRow ?? {};
    const now = Date.now();
    const pairedNodes = nodes.filter(n => n.status !== "revoked");
    const pairedIds = new Set(pairedNodes.map(n => String(n.id)));
    const revokedIds = new Set(nodes.filter(n => n.status === "revoked").map(n => String(n.id)));
    const keepForActiveNode = (nodeId: unknown): boolean =>
      typeof nodeId !== "string" || !revokedIds.has(nodeId);
    const portalNodes: import("../types").PortalNode[] = pairedNodes
      .map((n) => {
        const nodeId = String(n.id);
        const version = String(n.daemon_version || "");
        this.nodeVersions.set(nodeId, version);
        const priority =
          typeof n.priority === "number" && Number.isFinite(n.priority) ? n.priority : undefined;
        return {
          id: nodeId,
          name: String(n.name || n.id),
          platform: String(n.platform || "unknown"),
          daemonVersion: version,
          status: nodePresence(n.status, n.last_seen_at, account.nodes_paused === true, now),
          transport: typeof n.transport === "string" ? n.transport : "relay",
          lastSeenAt: typeof n.last_seen_at === "string" ? n.last_seen_at : null,
          pairingTokenExpiresAt:
            typeof n.pairing_token_expires_at === "string" ? n.pairing_token_expires_at : null,
          keepAwake: n.keep_awake === true,
          ...(priority !== undefined ? { priority } : {}),
        };
      })
      .sort((a, b) => (a.priority ?? 1000) - (b.priority ?? 1000));
    const email = authUser?.email ?? this.session.user?.email ?? null;
    const identityProviders = Array.from(
      new Set([
        ...(authUser?.app_metadata?.providers ?? []),
        ...(authUser?.identities?.map((i) => i.provider).filter((p): p is string => Boolean(p)) ?? []),
        ...(authUser?.app_metadata?.provider ? [authUser.app_metadata.provider] : []),
      ])
    );

    const displayName = String(
      account.display_name ||
        authUser?.user_metadata?.display_name ||
        authUser?.user_metadata?.full_name ||
        ""
    );
    const fallbackHandle = email ? (email.split("@")[0] ?? "") : "";
    const username = String(account.username || authUser?.user_metadata?.username || fallbackHandle);
    const planTier = String(account.plan_tier ?? "free");
    const paidTierLabel =
      planTier === "relay" || planTier === "pro"
        ? "HansOn Relay"
        : planTier === "cloud"
          ? "HansOn Cloud"
          : planTier === "team" || planTier === "teams"
            ? "HansOn Teams"
            : "Personal Workspace";
    if (email) {
      rememberAccountDirectory(email, username, paidTierLabel);
    }

    const mappedAudit: PortalAuditEvent[] = audit.map(mapCloudAuditRow);

    const usageAnalytics: PortalUsageAnalytics = analyticsRaw?.daily?.length
      ? {
          days: Number(analyticsRaw.days ?? 14),
          daily: analyticsRaw.daily.map((d, idx) => ({
            dayIndex: Number(d.day_index ?? idx + 1),
            date: String(d.date ?? `D${idx + 1}`),
            prevDate: String(d.prev_date ?? `P${idx + 1}`),
            currentCalls: Number(d.current_calls ?? 0),
            prevCalls: Number(d.prev_calls ?? 0),
          })),
          decisions: {
            autoReads: Number(analyticsRaw.decisions?.auto_reads ?? 0),
            approvedWrites: Number(analyticsRaw.decisions?.approved_writes ?? 0),
            blocked: Number(analyticsRaw.decisions?.blocked ?? 0),
          },
          topClients: (analyticsRaw.top_clients ?? []).map((c) => ({
            clientId: String(c.client_id ?? "unknown"),
            calls: Number(c.calls ?? 0),
          })),
          topOrigins: (analyticsRaw.top_origins ?? []).map((o) => ({
            origin: String(o.origin ?? ""),
            calls: Number(o.calls ?? 0),
          })),
        }
      : buildAnalyticsFromAudit(mappedAudit, 14);

    this.lastKnownNodeIds = nodes.map((n) => String(n.id));
    this.lastKnownProfiles = profiles.map((p) => ({
      nodeId: String(p.node_id),
      profileId: String(p.profile_id),
    }));

    const hubControls: PortalHubControls = {
      agentAutoApprove: account.hub_agent_auto_approve === true,
      agentAutoApproveExpiresAt: typeof account.hub_agent_auto_approve_expires_at === "string"
        ? account.hub_agent_auto_approve_expires_at : null,
      autoLaunch:
        typeof account.hub_auto_launch === "boolean"
          ? account.hub_auto_launch
          : profiles.some((p) => p.auto_launch === true),
      headlessMode: account.hub_headless_mode !== false,
      fileStaging:
        typeof account.hub_file_staging === "boolean"
          ? account.hub_file_staging
          : profiles.some((p) => p.staging_enabled === true),
      keepAwake:
        typeof account.hub_keep_awake === "boolean"
          ? account.hub_keep_awake
          : nodes.some((n) => n.keep_awake === true),
    };

    const onlineNodes = portalNodes.filter((node) => node.status === "online");
    const vaultPluginProposals: PortalVaultPluginProposal[] = [];
    type WatchStatus = Pick<PortalProfile, "watchHost" | "headless" | "tabCount">;
    const watchHosts = new Map<string, Map<string, WatchStatus>>();
    const liveChallengesByNode = await Promise.all(
      onlineNodes.map(async (node) => {
        const fetchNodeChallenges = async (token: string) =>
          fetch(`${this.cfg(env).relayUrl}/nodes/${encodeURIComponent(node.id)}/challenges`, {
            signal: AbortSignal.timeout(8_000),
            method: "GET",
            headers: { Authorization: `Bearer ${token}` },
          });
        try {
          let tokenToUse = this.session?.access_token ?? freshToken;
          let res = await fetchNodeChallenges(tokenToUse);
          if (res.status === 401 && this.session?.refresh_token && this.sessionGeneration === gen) {
            const refreshed = await this.refreshSessionOnce(env, gen, this.session.refresh_token);
            if (refreshed?.access_token && this.sessionGeneration === gen) {
              tokenToUse = refreshed.access_token;
              res = await fetchNodeChallenges(tokenToUse);
            }
          }
          if (!res.ok) {
            node.liveStatusUnavailable = true;
            recordNotificationFailure("live challenges");
            return [] as PortalLiveChallenge[];
          }
          const data = safeJsonParse(await res.text()) as {
            vaultStates?: LiveVault[];
            issues?: ProviderIssue[];
            loginService?: import("../types").PortalNode["loginService"];
            watchHosts?: { profileId: string; host?: string; headless?: boolean; tabCount?: number }[];
            challenges?: PortalLiveChallenge[]; vaultPluginProposals?: PortalVaultPluginProposal[];
          } | null;
          if (!Array.isArray(data?.challenges)) {
            node.liveStatusUnavailable = true;
            recordNotificationFailure("live challenges");
          }
          if (Array.isArray(data?.vaultStates)) {
            node.vaultStates = data.vaultStates.flatMap(row =>
              vaultIds.includes(row?.id) && vaultStates.includes(row.state) ? [{ id: row.id, state: row.state }] : []
            ).slice(0, vaultIds.length);
          }
          if (Array.isArray(data?.issues)) {
            node.issues = data.issues.filter(item => typeof item?.id === "string" &&
              Object.hasOwn(providerLabels, item.id) && typeof item.reason === "string" &&
              Object.hasOwn(providerActions, item.reason)).slice(0, 6);
          }
          if (data?.loginService === "installed" || data?.loginService === "missing" || data?.loginService === "opted_out") {
            node.loginService = data.loginService;
          }
          if (Array.isArray(data?.watchHosts)) {
            const hosts = new Map<string, WatchStatus>();
            for (const entry of data.watchHosts) {
              if (typeof entry?.profileId !== "string") continue;
              hosts.set(entry.profileId, {
                watchHost: typeof entry.host === "string" && /^[a-zA-Z0-9.-]{1,253}$/.test(entry.host) ? entry.host : undefined,
                headless: typeof entry.headless === "boolean" ? entry.headless : undefined,
                tabCount: typeof entry.tabCount === "number" && Number.isSafeInteger(entry.tabCount) && entry.tabCount >= 0
                  ? entry.tabCount : undefined,
              });
            }
            watchHosts.set(node.id, hosts);
          }
          if (Array.isArray(data?.vaultPluginProposals)) {
            for (const item of data.vaultPluginProposals.slice(0, 64)) {
              if (item && [item.id, item.adapterId, item.clientId, item.profileId, item.origin, item.expiresAt]
                .every(value => typeof value === "string" && value.length <= 320)) {
                vaultPluginProposals.push({ ...item, nodeId: node.id });
              }
            }
          }
          return Array.isArray(data?.challenges)
            ? data.challenges.map((ch) => ({ ...ch, nodeId: node.id }))
            : [];
        } catch {
          node.liveStatusUnavailable = true;
          recordNotificationFailure("live challenges");
          return [] as PortalLiveChallenge[];
        }
      }),
    );
    if (this.sessionGeneration !== gen) throw new StaleSessionError();
    if (!this.session?.access_token) return this.signedOutSnapshot(env, providers);
    const liveChallenges = liveChallengesByNode.flat();
    const notificationSyncWarning =
      failedNotificationSources.length === 0
        ? null
        : failedNotificationSources.length === 1 && failedNotificationSources[0] === "live challenges"
          ? "Live alerts temporarily unavailable — retrying."
          : "Sync delayed — retrying.";

    // Hydrate non-secret vault & payment readiness badges across ALL paired nodes (`0028`),
    // preferring online nodes and taking the highest readiness state per provider so a secondary
    // device with no vaults configured never masks a ready Bitwarden/Infisical node.
    const healthLabelMap: Record<string, string> = {
      infisical: "Infisical",
      "1password": "1Password",
      bitwarden: "Bitwarden",
      keepassxc: "KeePassXC",
      stripe_link: "Stripe Link",
      custom: "Custom payment bridges",
    };
    const vaultStateRank: Record<"not_installed" | "needs_setup" | "locked" | "ready", number> = {
      not_installed: 0,
      needs_setup: 1,
      locked: 2,
      ready: 3,
    };
    const normalizeHealthState = (raw: unknown): "not_installed" | "needs_setup" | "locked" | "ready" =>
      raw === "not_installed" || raw === "needs_setup" || raw === "locked" || raw === "ready"
        ? raw
        : "needs_setup";

    const nodesWithHealth = pairedNodes
      .map((n, idx) => ({ node: n, device: portalNodes[idx], online: portalNodes[idx]?.status === "online" }))
      .filter(({ node }) => node.vault_health && typeof node.vault_health === "object")
      .sort((a, b) => Number(b.online) - Number(a.online));

    const mergedVaults = new Map<
      string,
      {
        id: string;
        label: string;
        installed: boolean;
        state: "not_installed" | "needs_setup" | "locked" | "ready";
        configured: boolean;
        mappedCount?: number;
        custom?: boolean;
        online: boolean;
      }
    >();
    const mergedPayments = new Map<
      string,
      {
        id: string;
        label: string;
        installed: boolean;
        state: "not_installed" | "needs_setup" | "locked" | "ready";
        configured: boolean;
        cardCount?: number;
        verification?: "verified" | "locked" | "disconnected" | "unverified";
        online: boolean;
      }
    >();

    for (const { node, device, online } of nodesWithHealth) {
      const rawVaultHealth = node.vault_health as Record<string, unknown>;
      if (Array.isArray(rawVaultHealth.detected_vaults)) {
        for (const entry of rawVaultHealth.detected_vaults) {
          if (!entry || typeof entry !== "object" || typeof (entry as Record<string, unknown>).id !== "string") continue;
          const rec = entry as Record<string, unknown>;
          const id = String(rec.id);
          const state = normalizeHealthState(rec.state);
          const configured = rec.configured === true;
          const mappedCount = typeof rec.mappedCount === "number" ? rec.mappedCount : undefined;
          const custom = rec.custom === true || (!Object.hasOwn(healthLabelMap, id) && id !== "stripe_link");
          const label =
            typeof rec.label === "string" && rec.label.trim()
              ? rec.label.trim()
              : (healthLabelMap[id] ?? id);
          // Never use another device's cached success for an offline or locked vault.
          if (!online || !device) continue;
          const issue = device.issues?.find(item => item.id === id);
          const effective: typeof state = issue ? (issue.reason === "locked" ? "locked" : "needs_setup") : state;
          const row = {
            id, label, installed: state !== "not_installed",
            state: effective, configured,
            ...(mappedCount !== undefined ? { mappedCount } : {}),
            ...(custom ? { custom: true } : {}),
          };
          (device.vaults ??= []).push(row);
          const prev = mergedVaults.get(id);
          if (!prev || vaultStateRank[effective] > vaultStateRank[prev.state]) {
            mergedVaults.set(id, { ...row, online });
          }
        }
      }
      if (online && Array.isArray(rawVaultHealth.detected_payments)) {
        for (const entry of rawVaultHealth.detected_payments) {
          const parsed = parseDetectedPaymentHealthSummary(entry);
          if (!parsed) continue;
          const { id, state, configured } = parsed;
          const cardCount = state === "ready" ? parsed.cardCount : undefined;
          // Backward-compatible honesty guard: custom bridges from older nodes without verification stay unverified.
          const verification = id === "custom" ? "unverified" : parsed.verification;
          const prev = mergedPayments.get(id);
          if (!prev) {
            mergedPayments.set(id, {
              id,
              label: healthLabelMap[id] ?? id,
              installed: state !== "not_installed",
              state,
              configured,
              ...(cardCount !== undefined ? { cardCount } : {}),
              ...(verification !== undefined ? { verification } : {}),
              online,
            });
          } else {
            const betterState = online === prev.online
              ? vaultStateRank[state] > vaultStateRank[prev.state]
              : online;
            const best = betterState ? { state, cardCount, verification, online } : prev;
            const comparable = online === prev.online && state === prev.state;
            const nextCards = comparable && cardCount !== undefined
              ? Math.max(prev.cardCount ?? 0, cardCount)
              : best.cardCount;
            mergedPayments.set(id, {
              id,
              label: prev.label,
              installed: best.state !== "not_installed",
              state: best.state,
              configured: prev.configured || configured,
              ...(nextCards !== undefined ? { cardCount: nextCards } : {}),
              ...(best.verification !== undefined ? { verification: best.verification } : {}),
              online: best.online,
            });
          }
        }
      }
    }

    const detectedVaults =
      mergedVaults.size > 0
        ? Array.from(mergedVaults.values()).map((entry) => ({
            id: entry.id,
            label: entry.label,
            installed: entry.installed,
            state: entry.state,
            configured: entry.configured,
            ...(entry.mappedCount !== undefined ? { mappedCount: entry.mappedCount } : {}),
            ...(entry.custom ? { custom: true } : {}),
          }))
        : undefined;
    const detectedPayments =
      mergedPayments.size > 0
        ? Array.from(mergedPayments.values()).map((entry) => ({
            id: entry.id,
            label: entry.label,
            installed: entry.installed,
            state: entry.state,
            configured: entry.configured,
            ...(entry.cardCount !== undefined ? { cardCount: entry.cardCount } : {}),
            ...(entry.verification !== undefined ? { verification: entry.verification } : {}),
          }))
        : undefined;

    const builtSnapshot: PortalSnapshot = {
      status: {
        connected: portalNodes.some((node) => node.status === "online"),
        mode: "cloud",
        version: typeof __HANSONHUB_VERSION__ === "string" ? __HANSONHUB_VERSION__ : "0.1.0",
        endpoint: `${this.cfg(env).relayUrl}/mcp`,
        paused: account.nodes_paused === true,
        telemetryEnabled: account.telemetry_enabled !== false,
        planTier,
        maxActiveNodes: Number(
          account.max_active_nodes ??
            (planTier === "relay" || planTier === "pro"
              ? RELAY_MAX
              : planTier === "cloud" || planTier === "team" || planTier === "teams"
                ? 25
                : 1),
        ),
        maxProfilesPerNode: Number(
          account.max_profiles_per_node ?? (planTier === "free" ? 2 : 20),
        ),
        monthlyCallsUsed: Number(account.monthly_relay_calls_used ?? 0),
        monthlyCallCap:
          planTier === "free"
            ? Number(account.monthly_relay_call_cap ?? 3000)
            : undefined,
        relayPeriodStart:
          typeof account.relay_usage_period_start === "string"
            ? account.relay_usage_period_start
            : null,
        stripeStatus:
          typeof account.stripe_subscription_status === "string"
            ? account.stripe_subscription_status
            : null,
        ...(detectedVaults ? { detectedVaults } : {}),
        ...(detectedPayments ? { detectedPayments } : {}),
        ...(account.hub_controls && typeof account.hub_controls === "object"
          ? { accountHubControls: account.hub_controls as import("../types").ControlState["controls"]["hub"] }
          : {}),
        ...(typeof account.hub_controls_revision === "number"
          ? { accountHubControlsRevision: account.hub_controls_revision }
          : {}),
        notificationSyncWarning,
      },
      hubControls,
      auth: {
        requiresSignIn: false,
        email,
        prefillEmail: null,
        env,
        googleEnabled: providers.googleEnabled,
        githubEnabled: providers.githubEnabled,
      },
      account: {
        id: typeof account.id === "string" ? account.id : authUser?.id ?? null,
        email,
        displayName,
        username,
        providers: identityProviders,
        hasPassword: identityProviders.includes("email"),
        createdAt: typeof account.created_at === "string" ? account.created_at : authUser?.created_at ?? null,
      },
      subscription: subRaw ?? {
        stateKnown: typeof account.stripe_subscription_status === "string",
        active:
          account.stripe_subscription_status === "active" ||
          account.stripe_subscription_status === "trialing",
        status:
          typeof account.stripe_subscription_status === "string"
            ? account.stripe_subscription_status
            : null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        pauseResumesAt: null,
      },
      waitlist: (() => {
        const remoteRows = (Array.isArray(waitlistRaw) ? waitlistRaw : [])
          .filter((w) => typeof w.plan_tier === "string")
          .map((w) => ({
            planTier: String(w.plan_tier),
            createdAt: String(w.created_at ?? ""),
          }));
        if (remoteRows.length > 0) {
          return remoteRows;
        }
        return readCachedWaitlist(email);
      })(),
      usageAnalytics,
      nodes: portalNodes,
      ownedDevicePairings: (Array.isArray(ownedPairingsRaw) ? ownedPairingsRaw : [])
        .filter(
          (row) =>
            typeof row.id === "string" &&
            typeof row.node_id === "string" &&
            typeof row.expires_at === "string" &&
            pairedIds.has(String(row.node_id))
        )
        .map((row) => ({
          id: String(row.id),
          nodeId: String(row.node_id),
          nodeName: String(row.node_name || row.node_id),
          ...(typeof row.requested_node_name === "string"
            ? { requestedNodeName: row.requested_node_name }
            : {}),
          platform: String(row.platform || "unknown"),
          daemonVersion: String(row.daemon_version || "0.1.0"),
          clientIp: typeof row.client_ip === "string" ? row.client_ip : null,
          clientGeo: typeof row.client_geo === "string" ? row.client_geo : null,
          codeHint: typeof row.code_hint === "string" ? row.code_hint : null,
          createdAt: typeof row.created_at === "string" ? row.created_at : new Date().toISOString(),
          expiresAt: String(row.expires_at),
        })),
      profiles: profiles.filter(p => pairedIds.has(String(p.node_id))).map((p) => {
        const nodeId = String(p.node_id);
        const nodeOnline = portalNodes.some((n) => n.id === nodeId && n.status === "online");
        const state = ProfileRuntimeStateSchema.safeParse(p.runtime_state);
        const healthStatus = String(p.health_status || "unknown");
        // Heartbeat data may outlive a disconnected browser. Only active devices can be live.
        const browserRunning = nodeOnline && (typeof p.browser_running === "boolean"
          ? p.browser_running
          : healthStatus === "unknown" || healthStatus === "authenticated");
        const streamMode = browserRunning && (p.stream_mode === "watch" || p.stream_mode === "control")
          ? p.stream_mode : null;
        return {
          id: String(p.profile_id),
          nodeId,
          name: String(p.display_name || p.profile_id),
          ...(state.success && state.data.profileId === p.profile_id ? { runtimeState: state.data } : {}),
          healthStatus,
          browserRunning,
          ...(!nodeOnline && p.browser_running === true ? { lastReportedRunning: true } : {}),
          ...(browserRunning && !p.is_protected ? watchHosts.get(nodeId)?.get(String(p.profile_id)) : {}),
          browserKind: typeof p.browser_kind === "string" ? p.browser_kind : undefined,
          streamMode,
          updatedAt:
            typeof p.health_changed_at === "string"
              ? p.health_changed_at
              : typeof p.updated_at === "string"
                ? p.updated_at
                : null,
          autoLaunch: p.auto_launch === true,
          stagingEnabled: p.staging_enabled === true,
          isProtected: typeof p.is_protected === "boolean" ? p.is_protected : undefined,
        };
      }),
      profileDomains: profileDomains
        .filter((d) => keepForActiveNode(d.node_id))
        .map((d) => ({
        nodeId: String(d.node_id),
        profileId: String(d.profile_id),
        origin: String(d.origin),
        authState: (d.auth_state as DomainAuthState) || "unknown",
        lastSeenAt: typeof d.last_seen_at === "string" ? d.last_seen_at : null,
      })),
      clients: clients.filter(c => pairedIds.has(String(c.node_id))).map((c) => ({
        id: String(c.client_id),
        nodeId: String(c.node_id),
        name: String(c.name || c.client_id),
        revokedAt: typeof c.revoked_at === "string" ? c.revoked_at : null,
      })),
      policies: policies
        .filter((p) => keepForActiveNode(p.node_id))
        .map((p) => ({
        id: String(p.id),
        nodeId: String(p.node_id),
        clientId: String(p.client_id),
        profileId: String(p.profile_id),
        origin: String(p.origin),
        grantedBy: p.granted_by === "agent" ? "agent" : "operator",
        readAllowed: p.read_allowed !== false,
        interactMode: (p.interact_mode as "deny" | "approve" | "allow") || "approve",
        actionRules: parseActionRules(p.action_rules),
        expiresAt: typeof p.expires_at === "string" ? p.expires_at : null,
        revokedAt: typeof p.revoked_at === "string" ? p.revoked_at : null,
      })),
      approvals: approvals
        .filter((a) => keepForActiveNode(a.node_id))
        .map((a) => ({
        id: String(a.id),
        nodeId: String(a.node_id),
        clientId: String(a.client_id),
        profileId: String(a.profile_id),
        origin: String(a.origin),
        actionType: String(a.action_type),
        challengeKind: typeof a.challenge_kind === "string" ? a.challenge_kind : null,
        targetSummary: String(a.target_summary),
        status: String(a.status),
        createdAt: typeof a.created_at === "string" ? a.created_at : null,
        expiresAt: String(a.expires_at),
      })),
      challenges: liveChallenges,
      vaultPluginProposals,
      proposals: proposals
        .filter((pr) => keepForActiveNode(pr.node_id))
        .map((pr) => ({
        id: String(pr.id),
        nodeId: String(pr.node_id),
        clientId: String(pr.client_id),
        profileId: String(pr.profile_id),
        origin: String(pr.origin),
        actionCategory: typeof pr.action_category === "string" ? pr.action_category : null,
        requestedTier: pr.requested_tier as PermissionTier,
        decidedTier:
          pr.decided_tier === "auto" || pr.decided_tier === "ask" || pr.decided_tier === "block"
            ? pr.decided_tier
            : null,
        reason: String(pr.reason),
        status: String(pr.status),
        createdAt: typeof pr.created_at === "string" ? pr.created_at : null,
        expiresAt: String(pr.expires_at),
      })),
      settingProposals: settingProposals
        .filter((sp) => keepForActiveNode(sp.node_id))
        .map((sp) => ({
        id: String(sp.id),
        nodeId: typeof sp.node_id === "string" ? sp.node_id : null,
        clientId: String(sp.client_id),
        setting: sp.setting as PortalSettingKey,
        profileId: typeof sp.profile_id === "string" ? sp.profile_id : null,
        requestedValue: sp.requested_value === true,
        reason: String(sp.reason ?? ""),
        status: String(sp.status),
        createdAt: typeof sp.created_at === "string" ? sp.created_at : null,
        expiresAt: String(sp.expires_at),
      })),
      blockedOrigins: blocked
        .filter((b) => keepForActiveNode(b.node_id))
        .map((b) => ({
        nodeId: String(b.node_id),
        clientId: String(b.client_id),
        profileId: String(b.profile_id),
        origin: String(b.origin),
        resourceTypes: Array.isArray(b.resource_types)
          ? b.resource_types.filter((t): t is string => typeof t === "string")
          : undefined,
        isTracker: b.is_tracker === true,
        count: Number(b.hit_count ?? 1),
        lastSeenAt: String(b.last_seen_at),
      })),
      audit: mappedAudit,
      auditCounts: (() => {
        if (mappedAudit.length < 100) {
          let allowed = 0;
          let pending = 0;
          let blocked = 0;
          for (const ev of mappedAudit) {
            const d = ev.decision.toLowerCase();
            if (d === "allow" || d === "allowed" || d === "approved") allowed += 1;
            else if (d === "pending" || d === "pending_approval" || d === "ask") pending += 1;
            else if (d === "deny" || d === "denied" || d === "block" || d === "blocked" || d === "error") blocked += 1;
          }
          return { all: mappedAudit.length, allowed, pending, blocked } satisfies PortalAuditCounts;
        }
        return typeof auditTotal === "number" && auditTotal >= mappedAudit.length
          ? ({ all: auditTotal } satisfies PortalAuditCounts)
          : undefined;
      })(),
    };
    if (bundledRpc?.version_hash && this.sessionGeneration === gen) {
      if (!bundledRpcUnchanged) {
        // Fresh DB rows invalidate the complementary hash so coreHash and fullHash never diverge.
        this.snapshotRpcCache = {
          gen,
          coreHash: includeHistory ? undefined : bundledRpc.version_hash,
          fullHash: includeHistory ? bundledRpc.version_hash : undefined,
          raw: {
            accounts,
            nodes,
            profiles,
            clients,
            policies,
            pending_approvals: pendingApprovalsRaw,
            pending_proposals: pendingProposalsRaw,
            pending_setting_proposals: pendingSettingProposalsRaw,
            owned_device_pairings: ownedPairingsRaw,
          },
        };
      }
    }
    return builtSnapshot;
  }

  public async setPaused(paused: boolean): Promise<void> {
    await this.supa("/rest/v1/rpc/set_operator_nodes_paused", {
      method: "POST",
      body: JSON.stringify({ p_paused: paused }),
    });
    this.snapshotRpcCache = null;
    this.emitEvent("portal_pause_toggled", { paused });
  }

  public async setTelemetryEnabled(enabled: boolean): Promise<void> {
    const gen = this.sessionGeneration;
    await this.supa("/rest/v1/rpc/set_operator_telemetry_enabled", {
      method: "POST",
      body: JSON.stringify({ p_enabled: enabled }),
    });
    if (this.sessionGeneration === gen) {
      this.accountTelemetryEnabled = enabled;
    }
    try {
      if (!enabled) {
        window.localStorage.setItem("hansonhub.telemetry.opt_out", "1");
      } else {
        window.localStorage.removeItem("hansonhub.telemetry.opt_out");
      }
    } catch {
      // Ignore.
    }
  }

  public async updateAccountProfile(input: { displayName: string; username: string }): Promise<void> {
    const cleanUser = input.username.trim().replace(/^@+/, "").toLowerCase();
    const cleanName = input.displayName.trim();
    const userId = this.session?.user?.id;
    if (!userId) throw new Error("Sign in required.");

    const patch: Record<string, unknown> = {
      display_name: cleanName || null,
      updated_at: new Date().toISOString(),
    };
    if (cleanUser) {
      patch.username = cleanUser;
    }

    await this.supa(`/rest/v1/operator_accounts?id=eq.${encodeURIComponent(userId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }).catch(async () => {
      // Fall back cleanly if migration 0014 username column is not applied yet.
      await this.supa(`/rest/v1/operator_accounts?id=eq.${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: JSON.stringify({ display_name: cleanName || null, updated_at: new Date().toISOString() }),
      });
    });

    await this.supa("/auth/v1/user", {
      method: "PUT",
      body: JSON.stringify({
        data: { display_name: cleanName, username: cleanUser },
      }),
    }).catch(() => undefined);

    if (this.session?.user?.email) {
      rememberAccountDirectory(this.session.user.email, cleanUser, "Personal Workspace");
    }
    this.slowCache = null;
  }

  public async updatePassword(newPassword: string): Promise<void> {
    if (newPassword.length < 8) {
      throw new Error("Password must be at least 8 characters.");
    }
    const client = this.getSupabaseClient(this.env);
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) {
      throw new Error(error.message || "Could not update password.");
    }
    this.slowCache = null;
  }

  public async joinWaitlist(planTier: "cloud" | "team", note?: string): Promise<void> {
    const email = this.session?.user?.email;
    if (!email) throw new Error("Sign in required.");
    await this.supa("/rest/v1/rpc/join_waitlist", {
      method: "POST",
      body: JSON.stringify({
        p_email: email,
        p_plan_tier: planTier,
        p_note: note ?? null,
      }),
    });
    writeCachedWaitlist(email, planTier, "join");
    this.slowCache = null;
    this.emitEvent("site_waitlist_submitted", { plan_tier: planTier });
  }

  public async leaveWaitlist(planTier: "cloud" | "team"): Promise<void> {
    const email = this.session?.user?.email ?? null;
    await this.supa("/rest/v1/rpc/leave_waitlist", {
      method: "POST",
      body: JSON.stringify({ p_plan_tier: planTier }),
    }).catch(() => undefined);
    writeCachedWaitlist(email, planTier, "leave");
    this.slowCache = null;
  }

  public async revokeClient(clientId: string, nodeId?: string): Promise<void> {
    if (!nodeId) return;
    await this.supa(
      `/rest/v1/node_clients?node_id=eq.${encodeURIComponent(nodeId)}&client_id=eq.${encodeURIComponent(clientId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ revoked_at: new Date().toISOString(), source: "cloud" }),
      }
    );
  }

  public async listPresets() {
    // The batch RPC cannot express parent-scoped background grants.
    return [];
  }

  public async applyPreset({ nodeId, clientIds, profileId, preset, interactMode }: PresetSelection) {
    if (!nodeId) throw new Error("Select a device first.");
    if (preset.takeoverOnly) throw new Error("Complete sign-in for this site via Remote Takeover.");
    await this.supa("/rest/v1/rpc/upsert_node_policies_batch", {
      method: "POST",
      body: JSON.stringify({
        p_node_id: nodeId,
        p_client_ids: clientIds,
        p_profile_id: profileId,
        p_origins: [preset.primaryOrigin],
        p_interact_mode: interactMode,
      }),
    });
  }

  public async addReviewedSite(input: import("../types").ReviewedSite) {
    const count = await this.supa<number>("/rest/v1/rpc/add_reviewed_site", {
      method: "POST",
      body: JSON.stringify({
        p_targets: input.targets.map((t) => ({ node_id: t.nodeId, profile_id: t.profileId, client_id: t.clientId })),
        p_origin: input.origin,
        p_mode: input.interactMode,
        p_rules: input.actionRules,
      }),
    });
    if (count !== input.targets.length) throw new Error("Site review changed. Refresh the workspace.");
  }

  public async grantOrigin(params: {
    clientId: string;
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    actionRules?: Record<string, PermissionTier>;
    nodeId?: string;
  }): Promise<void> {
    if (!params.nodeId) throw new Error("Select a paired device before granting an origin.");
    const basePayload = {
      p_node_id: params.nodeId,
      p_client_id: params.clientId,
      p_profile_id: params.profileId,
      p_origin: params.origin,
      p_interact_mode: params.interactMode,
      p_read_allowed: params.interactMode !== "deny",
    };
    const payload =
      params.actionRules !== undefined
        ? { ...basePayload, p_action_rules: params.actionRules }
        : basePayload;
    try {
      await this.supa("/rest/v1/rpc/upsert_node_policy_tier", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    } catch (err) {
      // Backwards-compatible fallback when migration 0018 7-arg RPC is not applied yet.
      if (params.actionRules !== undefined && Object.keys(params.actionRules).length === 0) {
        await this.supa("/rest/v1/rpc/upsert_node_policy_tier", {
          method: "POST",
          body: JSON.stringify(basePayload),
        });
      } else {
        throw err;
      }
    }
    this.emitEvent("portal_policy_saved", { scope_level: "origin", tier: params.interactMode });
  }

  public async updatePolicyTier(params: {
    clientId: string;
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    actionRules?: Record<string, PermissionTier>;
    nodeId?: string;
    existingPolicyId?: string;
  }): Promise<void> {
    await this.grantOrigin(params);
  }

  public async revokePolicy(policyId: string): Promise<void> {
    await this.supa(`/rest/v1/node_policies?id=eq.${encodeURIComponent(policyId)}`, {
      method: "PATCH",
      body: JSON.stringify({ revoked_at: new Date().toISOString(), source: "cloud" }),
    });
  }

  public async convertPolicyScope(params: {
    nodeId?: string;
    profileId: string;
    fromOrigin: string;
    toOrigin: string;
    clientIds?: string[];
  }): Promise<void> {
    if (!params.nodeId) throw new Error("Select a paired device before converting site scope.");
    await this.supa("/rest/v1/rpc/convert_node_policy_scope", {
      method: "POST",
      body: JSON.stringify({
        p_node_id: params.nodeId,
        p_profile_id: params.profileId,
        p_from_origin: params.fromOrigin,
        p_to_origin: params.toOrigin,
        ...(params.clientIds ? { p_client_ids: params.clientIds } : {}),
      }),
    });
    this.emitEvent("portal_policy_saved", { scope_level: "origin", tier: "scope_convert" });
  }

  public async decideApproval(approvalId: string, decision: "approved" | "denied"): Promise<void> {
    const nowIso = new Date().toISOString();
    const rows = await this.supa<Array<{ id?: string; status?: string }>>(
      `/rest/v1/approval_requests?id=eq.${encodeURIComponent(approvalId)}&status=eq.pending&expires_at=gt.${encodeURIComponent(nowIso)}&select=id,status`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ status: decision, decided_at: nowIso }),
      }
    );
    if (
      !Array.isArray(rows) ||
      rows.length !== 1 ||
      rows[0]?.id !== approvalId ||
      rows[0]?.status !== decision
    ) {
      throw new Error("This approval is no longer pending.");
    }
    this.historyCache = null;
    this.snapshotRpcCache = null;
    this.emitEvent("portal_approval_decided", { decision });
  }

  public async decideProposal(
    proposalId: string,
    decision: "approved" | "denied",
    grantedTier?: PermissionTier
  ): Promise<void> {
    await this.supa("/rest/v1/rpc/decide_policy_change_request", {
      method: "POST",
      body: JSON.stringify({
        p_request_id: proposalId,
        p_decision: decision,
        p_granted_tier: grantedTier ?? null,
      }),
    });
    this.historyCache = null;
    this.snapshotRpcCache = null;
    this.emitEvent("portal_proposal_decided", { decision });
  }

  public async decideSettingProposal(
    proposalId: string,
    decision: "approved" | "denied"
  ): Promise<void> {
    await this.supa("/rest/v1/rpc/decide_setting_change_request", {
      method: "POST",
      body: JSON.stringify({
        p_request_id: proposalId,
        p_decision: decision,
      }),
    });
    this.historyCache = null;
    this.snapshotRpcCache = null;
    this.emitEvent("portal_proposal_decided", { decision });
  }

  public async setHubControls(patch: Partial<PortalHubControls>): Promise<void> {
    try {
      await this.supa("/rest/v1/rpc/set_hub_controls", {
        method: "POST",
        body: JSON.stringify({
          p_auto_launch: patch.autoLaunch ?? null,
          p_file_staging: patch.fileStaging ?? null,
          p_keep_awake: patch.keepAwake ?? null,
          p_agent_auto_approve: patch.agentAutoApprove,
          p_agent_auto_approve_expires_at: patch.agentAutoApproveExpiresAt,
          p_clear_agent_auto_approve_expiry: patch.agentAutoApproveExpiresAt === undefined
            ? undefined : patch.agentAutoApproveExpiresAt === null,
          p_headless_mode: patch.headlessMode ?? null,
        }),
      });
    } catch (err) {
      // Only fall back when the remote database predates migration 0018 (missing RPC); surface real permission/server errors (HC-19).
      const message = err instanceof Error ? err.message : "";
      const isMissingRpc =
        /could not find the function|PGRST202|404|does not exist/i.test(message);
      if (!isMissingRpc || patch.agentAutoApprove !== undefined || patch.agentAutoApproveExpiresAt !== undefined) {
        throw err;
      }
      const tasks: Array<Promise<void>> = [];
      if (patch.autoLaunch !== undefined || patch.fileStaging !== undefined) {
        for (const prof of this.lastKnownProfiles) {
          tasks.push(
            this.setProfileControls(prof.nodeId, prof.profileId, {
              autoLaunch: patch.autoLaunch,
              stagingEnabled: patch.fileStaging,
            })
          );
        }
      }
      if (patch.keepAwake !== undefined) {
        for (const nodeId of this.lastKnownNodeIds) {
          tasks.push(this.setNodeKeepAwake(nodeId, patch.keepAwake));
        }
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    }
  }

  public async setProfileControls(
    nodeId: string | undefined,
    profileId: string,
    patch: { autoLaunch?: boolean; stagingEnabled?: boolean; name?: string }
  ): Promise<void> {
    if (!nodeId) throw new Error("Paired device not found.");
    await this.supa("/rest/v1/rpc/set_profile_controls", {
      method: "POST",
      body: JSON.stringify({
        p_node_id: nodeId,
        p_profile_id: profileId,
        p_auto_launch: patch.autoLaunch ?? null,
        p_staging_enabled: patch.stagingEnabled ?? null,
        ...(patch.name !== undefined ? { p_display_name: patch.name } : {}),
      }),
    });
  }

  public async setNodeKeepAwake(nodeId: string, keepAwake: boolean): Promise<void> {
    await this.supa("/rest/v1/rpc/set_node_keep_awake", {
      method: "POST",
      body: JSON.stringify({
        p_node_id: nodeId,
        p_keep_awake: keepAwake,
      }),
    });
  }

  public async setNodePriorities(nodeIds: string[]): Promise<void> {
    await this.supa("/rest/v1/rpc/set_node_priorities", {
      method: "POST",
      body: JSON.stringify({
        p_node_ids: nodeIds,
      }),
    });
    this.snapshotRpcCache = null;
  }

  /**
   * Zero-body HEAD request (`Prefer: count=exact`) against `audit_events` to retrieve
   * exact counts without transferring row payloads; cached for 30s per filter.
   */
  public async countAuditFilter(filter: PortalAuditFilter = "all"): Promise<number | null> {
    const gen = this.sessionGeneration;
    const cached = this.auditFilterCountCache.get(filter);
    if (cached && cached.gen === gen && Date.now() - cached.fetchedAt < 30_000) {
      return cached.count;
    }
    const session = this.session;
    if (!session?.access_token) return null;
    const cfg = this.cfg(this.env);
    const parts: string[] = ["select=id"];
    if (filter === "allowed") {
      parts.push("decision=eq.allow");
    } else if (filter === "pending") {
      parts.push(
        "or=(decision.eq.pending_approval,and(decision.eq.deny,reason_code.in.(APPROVAL_REQUIRED,POLICY_PROPOSAL_CREATED)))"
      );
    } else if (filter === "blocked") {
      parts.push(
        "or=(decision.eq.error,and(decision.eq.deny,reason_code.not.in.(APPROVAL_REQUIRED,POLICY_PROPOSAL_CREATED)))"
      );
    }
    try {
      const res = await fetch(`${cfg.url}/rest/v1/audit_events?${parts.join("&")}`, {
        method: "HEAD",
        signal: AbortSignal.timeout(6_000),
        headers: {
          apikey: cfg.publishableKey,
          Authorization: `Bearer ${session.access_token}`,
          Prefer: "count=exact",
        },
      });
      if (!res.ok) return null;
      const range = res.headers.get("content-range") ?? "";
      const match = /\/(\d+)$/.exec(range.trim());
      const count = match ? Number(match[1]) : null;
      const valid = typeof count === "number" && Number.isFinite(count) ? count : null;
      if (this.sessionGeneration === gen) {
        this.auditFilterCountCache.set(filter, { gen, fetchedAt: Date.now(), count: valid });
      }
      return valid;
    } catch {
      return null;
    }
  }

  public async loadAuditPage(options: PortalAuditPageOptions = {}): Promise<PortalAuditPageResult> {
    const { path, limit } = buildCloudAuditPagePath(options);
    const rows = await this.supa<Array<Record<string, unknown>>>(path, {
      method: "GET",
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const list = Array.isArray(rows) ? rows : [];
    const hasMore = list.length > limit;
    const pageRows = hasMore ? list.slice(0, limit) : list;
    const entries = pageRows.map(mapCloudAuditRow);
    const tail = entries.length > 0 ? entries[entries.length - 1] : undefined;
    return {
      entries,
      nextCursor: hasMore && tail ? { ts: tail.ts, id: tail.id } : null,
      hasMore,
    };
  }

  public async exportPrivacyData(): Promise<unknown> {
    const res = await this.supa("/rest/v1/rpc/export_operator_privacy_data", {
      method: "POST",
      body: JSON.stringify({}),
    });
    this.emitEvent("portal_privacy_exported", {});
    return res;
  }

  public async purgeOrResetData(): Promise<void> {
    await this.supa("/rest/v1/rpc/purge_operator_control_data", {
      method: "POST",
      body: JSON.stringify({}),
    });
    this.emitEvent("portal_privacy_purged", {});
  }

  public async openBillingCheckout(): Promise<string> {
    if (!this.session?.access_token) throw new Error("Sign in required.");
    const res = await fetch("/api/billing/checkout", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    const data = (await res.json()) as { url?: string; error?: string };
    if (!res.ok || !data.url) throw new Error(data.error || "Unable to open Stripe Checkout.");
    this.emitEvent("portal_billing_started", { plan_tier: "relay" });
    return data.url;
  }

  public async openBillingPortal(): Promise<string> {
    if (!this.session?.access_token) throw new Error("Sign in required.");
    const res = await fetch("/api/billing/portal", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    const data = (await res.json()) as { url?: string; error?: string };
    if (!res.ok || !data.url) throw new Error(data.error || "Unable to open Billing Portal.");
    return data.url;
  }

  public async manageSubscription(input: {
    action: "pause" | "cancel" | "resume";
    reason?: string;
    pauseDays?: number;
  }): Promise<PortalSubscriptionInfo> {
    if (!this.session?.access_token) throw new Error("Sign in required.");
    const res = await fetch("/api/billing/subscription", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
    const data = (await res.json()) as PortalSubscriptionInfo & { error?: string };
    if (!res.ok) throw new Error(data.error || "Unable to update subscription.");
    return data;
  }
}

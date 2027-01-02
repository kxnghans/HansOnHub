import type { DaemonUpdateRequest, ServiceUpdateSnapshot } from "@hansonhub/contracts/relay-protocol";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { z } from "zod";
import { loginSite } from "../../browser/local-login";
import {
  HansonError,
  SafeIdentifierSchema,
  getProfilesRootDir,
  type DaemonStatusResponse,
  type DaemonUpdateStatus,
  type DetectedPaymentSummary,
  type DetectedVaultSummary,
  type IBrowserRuntime,
  type IStateStore,
  type KeepAwakeStatusSummary,
  type OnboardingConfigResponse,
  type RelayStatusSummary,
} from "../../contracts/index.ts";
import type { PolicyEvaluator } from "../../core/policy";
import type { LocalNotificationEventBus, LocalNotificationEventKind } from "../event-bus";
import { isAllowedLoopbackHostHeader } from "../http.ts";
import type { ProfileLifecycleGate } from "../takeover-guard.ts";
import type { VaultSetupEnrollment } from "../vault-setup";

export interface AdminApiOptions {
  homeDir: string;
  version: string;
  instanceId?: string;
  getHost: () => string;
  getPort: () => number;
  loginSignal?: AbortSignal;
  getStartedAt: () => string;
  getAdminToken: () => string;
  /** In-memory per-daemon secret carried by the dashboard cookie instead of the persistent admin token. */
  getDashboardSessionSecret: () => string;
  store: IStateStore;
  browser: IBrowserRuntime;
  getCloudSyncStatus?: () => DaemonStatusResponse["cloudSync"];
  getRelayStatus?: () => RelayStatusSummary;
  vaultSetupEnrollment?: VaultSetupEnrollment;
  refreshVaultHealth?: () => Promise<void>;
  bitwardenSession?: (input: { email?: string; password: string }, current: () => boolean) => Promise<void>;
  getVaultHealth?: () => DetectedVaultSummary[];
  getPaymentHealth?: () => DetectedPaymentSummary[];
  getKeepAwakeStatus?: () => KeepAwakeStatusSummary;
  getRuntimeWarning?: () => string | undefined;
  getUpdateStatus?: () => DaemonUpdateStatus | null;
  getServiceUpdate?: () => ServiceUpdateSnapshot | undefined;
  triggerDaemonUpdate?: (target?: string, request?: DaemonUpdateRequest) => Promise<{
    ok: boolean;
    status: string;
    currentVersion: string;
    latestVersion: string | null;
    installSource: string;
    updateCommand: string;
    message: string;
    restarting: boolean;
  }>;
  lifecycleGate?: ProfileLifecycleGate;
  eventBus?: LocalNotificationEventBus;
  issueTakeoverStreamTicket?: (profileId: string) => {
    streamTicket: string;
    streamPath: string;
    wsInput?: boolean;
    wsProbe?: boolean;
  };
  onKeepAwakeChange?: () => void;
  onPauseChange?: () => void;
  onPendingRequestCreated?: () => void;
  onRequestStop: (options?: { stopBrowsers?: boolean }) => Promise<void>;
}

export interface AdminApiHandler {
  handleRequest(request: Request, url: URL): Promise<Response>;
  isAdminAuthorized(request: Request): boolean;
}

export type EnrichedProfileRecord = Awaited<ReturnType<AdminStatusHelpers["buildEnrichedProfiles"]>>[number];

export interface AdminStatusHelpers {
  buildEnrichedProfiles: () => Promise<
    Array<
      ReturnType<IStateStore["listProfiles"]>[number] & {
        browserRunning: boolean;
        watchHost?: string;
        tabCount?: number;
        attached: boolean;
        cdpPort: number | null;
        headless: boolean | null;
        browserKind: ReturnType<IStateStore["listProfiles"]>[number]["browserKind"];
        fallback: boolean;
        recovery: ReturnType<NonNullable<IStateStore["recovery"]>["state"]> | undefined;
        runtimeState: ReturnType<NonNullable<IBrowserRuntime["getProfileRuntimeState"]>> | undefined;
        streamMode: ReturnType<NonNullable<IBrowserRuntime["getTakeoverStreamMode"]>> | null;
        loginOrigin?: string;
      }
    >
  >;
  buildStatusPayload: (opts?: {
    skipPeers?: boolean;
    precomputedActiveProfileIds?: string[];
  }) => Promise<DaemonStatusResponse & { onboarding: OnboardingConfigResponse }>;
}

export interface AdminRouteContext {
  options: AdminApiOptions;
  homeDir: string;
  version: string;
  getHost: () => string;
  getPort: () => number;
  getStartedAt: () => string;
  store: IStateStore;
  browser: IBrowserRuntime;
  lifecycleGate: ProfileLifecycleGate;
  vaultPluginPolicy: PolicyEvaluator;
  eventBus?: LocalNotificationEventBus;
  notifyChange: (kind: LocalNotificationEventKind) => void;
  cachedLoginSite: (
    profileId: string,
    origin: string,
    vaults: Parameters<typeof loginSite>[3],
    controlsRevision: number,
  ) => boolean;
}

export const JSON_MUTATION_ROUTES = new Set([
  "PUT /api/controls",
  "POST /api/profiles",
  "POST /api/profiles/attach",
  "POST /api/clients",
  "POST /api/policies",
  "PATCH /api/policies",
  "POST /api/policies/convert-scope",
  "POST /api/policies/apply-preset",
  "POST /api/policies/add-site",
  "POST /api/policy-cascade",
  "POST /api/policy-proposals",
  "POST /api/setting-proposals",
  "PATCH /api/policies/defaults",
  "POST /api/pause",
  "PATCH /api/privacy/settings",
  "PATCH /api/hub-controls",
  "POST /api/privacy/reset",
  "POST /api/vaults/verify",
  "POST /api/vaults/bitwarden",
  "POST /api/vaults/bindings",
  "POST /api/vaults/setup-ticket",
  "POST /api/vaults/infisical-api",
  "POST /api/vaults/infisical-cli",
  "POST /api/peers",
  "PUT /api/nodes/order",
]);

export function parseInput<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const field = firstIssue?.path.length ? `${firstIssue.path.join(".")}: ` : "";
    throw new HansonError(
      "VALIDATION_ERROR",
      `${field}${firstIssue?.message ?? "Invalid request input"}`
    );
  }
  return parsed.data;
}

/**
 * Derive a filesystem-safe profile identifier from a user-supplied display name when id is omitted.
 */
export function deriveProfileId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const suffix = crypto.randomBytes(3).toString("hex");
  const candidate = slug ? `${slug}-${suffix}` : `profile-${suffix}`;
  return SafeIdentifierSchema.parse(candidate);
}

/**
 * Decode a URL path parameter safely, converting malformed `%` escape sequences into 400 errors.
 */
export function safeDecodePathParam(raw: string | undefined, label: string): string {
  const value = raw ?? "";
  try {
    return decodeURIComponent(value);
  } catch {
    throw new HansonError("VALIDATION_ERROR", `Malformed ${label} path parameter`);
  }
}

/**
 * Remove a deleted profile's Chromium userDataDir only when it resolves strictly under
 * the configured profiles root directory (prevents deleting arbitrary host paths).
 * Propagates path-escape or filesystem lock errors so callers preserve database state for retry.
 */
export function removeProfileUserDataDirSafe(userDataDir: string, homeDir: string): void {
  const profilesRoot = path.resolve(getProfilesRootDir(homeDir));
  const targetDir = path.resolve(userDataDir);
  const relative = path.relative(profilesRoot, targetDir);

  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new HansonError("INTERNAL_ERROR", "Browser profile data is outside the profiles directory");
  }

  try {
    fs.rmSync(targetDir, { recursive: true, force: true });
  } catch {
    throw new HansonError(
      "INTERNAL_ERROR",
      "Could not remove browser profile data. Close Chromium and retry."
    );
  }
}

/**
 * Stop a profile browser and confirm it is no longer running before deleting disk or SQLite data.
 */
export async function ensureProfileBrowserStopped(
  browser: IBrowserRuntime,
  profileId: string
): Promise<void> {
  await browser.stopProfileBrowser(profileId);
  const runtimeStatus = await browser.getProfileRuntimeStatus(profileId);
  if (runtimeStatus.running) {
    throw new HansonError(
      "INTERNAL_ERROR",
      `Could not confirm browser shutdown for profile "${profileId}". Close Chromium and retry.`
    );
  }
}

export function isLocalLoopbackRequest(url: URL, port: number): boolean {
  return (
    url.protocol === "http:" &&
    Number(url.port || "80") === port &&
    isAllowedLoopbackHostHeader(url.host)
  );
}

export function createLoginSiteCache(homeDir: string) {
  // Lightweight 15s TTL cache for vault loginSite lookups to avoid repeated disk reads on 4s /api/profiles polling.
  const cache = new Map<string, { value: boolean; expiresAt: number }>();
  return (
    profileId: string,
    origin: string,
    vaults: Parameters<typeof loginSite>[3],
    controlsRevision: number,
  ): boolean => {
    const key = `${controlsRevision}:${profileId}:${origin}`;
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }
    const value = Boolean(loginSite(homeDir, profileId, origin, vaults));
    if (cache.size > 256) cache.clear();
    cache.set(key, { value, expiresAt: now + 15_000 });
    return value;
  };
}

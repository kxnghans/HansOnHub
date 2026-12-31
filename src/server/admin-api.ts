import { clearTakeoverVaultSearchCache, parseVaultRequest } from "../browser/takeover-vault";
import { providerIssues } from "@hansonhub/contracts/provider-issues";
import { setupPurpose } from "../contracts/vault-setup";
import type { VaultSetupEnrollment } from "./vault-setup";
import { PolicyEvaluator } from "../core/policy";
import { allowedVaultPluginScope, clearVaultPluginRequests, decideVaultPluginProposal, listVaultPluginProposals, VaultPluginIdSchema } from "../browser/vault-plugin-proposals";
import {
  getRemoteDebuggingInspectUrl,
  inferBrowserKindFromUserDataDir,
  matchDefaultBrowserSpec,
  probeDevToolsActivePort,
  resolveDefaultBrowserTarget,
} from "../browser/default-browser-attach";
import { discoverLocalProfiles } from "../browser/profile-discovery";
import {loginSite} from "../browser/local-login";
import { controlsSchema } from "../contracts/controls";
import { TakeoverInputEventSchema } from "../browser/takeover-session";
import {
  bindScopedInfisicalKey,
  configureInfisicalApiProvider,
  configureInfisicalCliScope,
  discoverInfisicalProjects,
  readInfisicalScopeMetadata,
  startInfisicalCliBrowserLogin,
  ensureVaultProviderConfig,
  inspectPaymentHealth,
  inspectVaultHealth,
  listVaultKeyNamesForPortal,
} from "../browser/credential-provider";
import { ProfileLifecycleGate, takeoverOptionsSchema, validateTakeoverOrigin } from "./takeover-guard.ts";
import type { LocalNotificationEventBus, LocalNotificationEventKind } from "./event-bus";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  listLocalPeerNodes,
  parseAllowedHostsList,
  parsePeerNodeUrl,
  peerAdminTokenKey,
  readLocalConfig,
  removeLocalPeerNode,
  resolveKeychainBackend,
  saveLocalNodeOrder,
  upsertLocalPeerNode,
} from "../core/config-store";
import { invalidatePeerProbeCache, PEER_PROBE_HEADER, probeLocalPeerNodes } from "./peer-probe";
import { handleLocalFaviconRequest } from "./favicon-proxy";
import {
  ApplyCompanionPresetInputSchema,
  ApprovalStatusSchema,
  CanonicalPermissionTierSchema,
  ProposalStatusSchema,
  AttachProfileInputSchema,
  COMPANION_ORIGIN_PRESETS,
  ClearCookiesInputSchema,
  CreateClientInputSchema,
  CreateProfileInputSchema,
  GrantPolicyInputSchema,
  HansonError,
  LaunchProfileInputSchema,
  PatchPolicyByIdInputSchema,
  PauseNodesInputSchema,
  RequestPolicyChangeInputSchema,
  RequestSettingChangeInputSchema,
  ResetGuestDataInputSchema,
  RevokePolicyInputSchema,
  SafeIdentifierSchema,
  UpdateClientScopeInputSchema,
  UpdateDefaultActionRulesInputSchema,
  UpdatePolicyTierInputSchema,
  UpdateProfileInputSchema,
  UpsertPolicyCascadeRuleInputSchema,
  buildOnboardingConfig,
  createDisabledRelayStatus,
  formatLoopbackUrl,
  getCompanionPresetById,
  getProfileDir,
  getProfilesRootDir,
  type ApprovalStatus,
  type DaemonStatusResponse,
  type DaemonUpdateStatus,
  type DetectedPaymentSummary,
  type DetectedVaultSummary,
  type IBrowserRuntime,
  type IStateStore,
  type KeepAwakeStatusSummary,
  type OnboardingConfigResponse,
  type RelayStatusSummary,
} from "../contracts/index.ts";
import {
  ADMIN_COOKIE_NAME,
  ADMIN_TOKEN_HEADER,
  baseSecurityHeaders,
  buildAdminSessionCookie,
  buildClearedAdminSessionCookie,
  constantTimeTokenEquals,
  errorResponse,
  isAllowedAdminOriginHeader,
  isAllowedLoopbackHostHeader,
  isAllowedSecFetchSiteHeader,
  jsonResponse,
  parseCookieValue,
  readJsonBody,
} from "./http.ts";

const AuthSessionInputSchema = z.object({
  token: z.string().trim().min(1).optional(),
});
const ReviewedSiteSchema = GrantPolicyInputSchema.pick({ origin: true, actionRules: true }).extend({
  targets: z.array(GrantPolicyInputSchema.pick({ clientId: true, profileId: true })).min(1).max(1000),
  interactMode: z.enum(["deny", "approve"]),
}).refine((v) => Object.values(v.actionRules ?? {}).every((rule) => rule === "block"));

const ConvertPolicyScopeInputSchema = z.object({
  profileId: SafeIdentifierSchema,
  fromOrigin: z.string().trim().min(1).max(320),
  toOrigin: z.string().trim().min(1).max(320),
  clientIds: z.array(SafeIdentifierSchema).max(64).optional(),
});
const PrivacySettingsUpdateInputSchema = z
  .object({
    telemetryEnabled: z.boolean().optional(),
    keepAwake: z.boolean().optional(),
  })
  .refine(
    (val) => val.telemetryEnabled !== undefined || val.keepAwake !== undefined,
    "At least one setting (telemetryEnabled or keepAwake) must be provided"
  );
const PolicyProposalDecisionInputSchema = z.object({
  grantedTier: CanonicalPermissionTierSchema.optional(),
});
const UpsertLocalPeerInputSchema = z.object({
  id: SafeIdentifierSchema.optional(),
  name: z.string().trim().min(1).max(80),
  url: z.string().trim().min(1).max(512),
  transport: z.enum(["tailscale", "tunnel", "lan"]).optional(),
  adminToken: z.string().trim().min(8).max(512).optional(),
});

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
  triggerDaemonUpdate?: () => Promise<{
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
  issueTakeoverStreamTicket?: (profileId: string) => { streamTicket: string; streamPath: string; wsInput?: boolean; wsProbe?: boolean };
  onKeepAwakeChange?: () => void;
  onPauseChange?: () => void;
  onPendingRequestCreated?: () => void;
  onRequestStop: (options?: { stopBrowsers?: boolean }) => Promise<void>;
}

export interface AdminApiHandler {
  handleRequest(request: Request, url: URL): Promise<Response>;
  isAdminAuthorized(request: Request): boolean;
}

function parseInput<T>(schema: z.ZodType<T>, raw: unknown): T {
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
function deriveProfileId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const suffix = crypto.randomBytes(3).toString("hex");
  const candidate = slug ? `${slug}-${suffix}` : `profile-${suffix}`;
  return SafeIdentifierSchema.parse(candidate);
}

const JSON_MUTATION_ROUTES = new Set([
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

/**
 * Decode a URL path parameter safely, converting malformed `%` escape sequences into 400 errors.
 */
function safeDecodePathParam(raw: string | undefined, label: string): string {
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
function removeProfileUserDataDirSafe(userDataDir: string, homeDir: string): void {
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
async function ensureProfileBrowserStopped(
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

/**
 * Create the loopback-only Admin REST API router for the local Guest Dashboard and CLI.
 */
export function createAdminApiHandler(options: AdminApiOptions): AdminApiHandler {
  const {
    homeDir,
    version,
    getHost,
    getPort,
    getStartedAt,
    getAdminToken,
    getDashboardSessionSecret,
    store,
    browser,
    getRelayStatus,
    getVaultHealth,
    getPaymentHealth,
    getCloudSyncStatus,
    getKeepAwakeStatus,
    getUpdateStatus,
    triggerDaemonUpdate,
    lifecycleGate: providedLifecycleGate,
    eventBus,
    onKeepAwakeChange,
    onPauseChange,
    onPendingRequestCreated,
    onRequestStop,
  } = options;

  const lifecycleGate = providedLifecycleGate ?? new ProfileLifecycleGate();
  const vaultPluginPolicy = new PolicyEvaluator(store);
  const notifyChange = (kind: LocalNotificationEventKind) => {
    eventBus?.publish(kind);
    onPendingRequestCreated?.();
  };
  // Lightweight 15s TTL cache for vault loginSite lookups to avoid repeated disk reads on 4s /api/profiles polling.
  const loginSiteCache = new Map<string, { value: boolean; expiresAt: number }>();
  const cachedLoginSite = (
    profileId: string,
    origin: string,
    vaults: Parameters<typeof loginSite>[3],
    controlsRevision: number,
  ): boolean => {
    const key = `${controlsRevision}:${profileId}:${origin}`;
    const now = Date.now();
    const hit = loginSiteCache.get(key);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }
    const value = Boolean(loginSite(homeDir, profileId, origin, vaults));
    if (loginSiteCache.size > 256) loginSiteCache.clear();
    loginSiteCache.set(key, { value, expiresAt: now + 15_000 });
    return value;
  };

  // The CLI header carries the persistent admin token; the browser cookie carries only the
  // per-daemon session secret, so another service on a loopback port that receives the
  // host-scoped cookie never learns the reusable token.
  const isAdminAuthorized = (request: Request): boolean => {
    const headerToken = request.headers.get(ADMIN_TOKEN_HEADER)?.trim() ?? "";
    if (headerToken && constantTimeTokenEquals(headerToken, getAdminToken())) {
      return true;
    }

    const cookieToken = parseCookieValue(request.headers.get("cookie"), ADMIN_COOKIE_NAME) ?? "";
    if (cookieToken && constantTimeTokenEquals(cookieToken, getDashboardSessionSecret())) {
      return true;
    }

    return false;
  };

  /** Revoke a policy by ID and audit it; shared by the path-param and query-param routes. */
  const revokePolicyByIdAudited = (policyId: string): Response => {
    const existingPolicy = store
      .listPolicies({ activeOnly: false })
      .find((item) => item.id === policyId);

    if (!store.revokePolicyById(policyId)) {
      throw new HansonError("POLICY_NOT_FOUND", `Policy "${policyId}" not found`);
    }

    store.appendAudit({
      clientId: existingPolicy?.clientId ?? null,
      profileId: existingPolicy?.profileId ?? null,
      origin: existingPolicy?.origin ?? null,
      action: "admin.policy.revoke",
      decision: "allow",
      reasonCode: "OK",
    });

    return jsonResponse({ revoked: true, policyId });
  };

  const handleRequest = async (request: Request, url: URL): Promise<Response> => {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;

    try {
      // Minimal unauthenticated liveness check for CLI startup probing.
      if (pathname === "/api/health" && method === "GET") {
        return jsonResponse({
          ok: true,
          service: "hansonhub",
          ...(options.instanceId ? { instanceId: options.instanceId } : {}),
        });
      }

      // Guard all mutating requests against cross-origin and cross-port loopback CSRF,
      // while permitting exact-origin HTTPS mutations from explicitly allowlisted remote hosts
      // (such as Tailscale Serve or a configured custom tunnel).
      if (method !== "GET" && method !== "HEAD") {
        const expectedHost = request.headers.get("host")?.trim() ?? null;
        const fallbackLoopbackOrigin = formatLoopbackUrl(getHost(), getPort());
        const allowedHostsRaw = readLocalConfig(homeDir).allowedHosts;
        const extraAllowedHosts = allowedHostsRaw
          ? new Set(parseAllowedHostsList(allowedHostsRaw))
          : undefined;
        const headerToken = request.headers.get(ADMIN_TOKEN_HEADER)?.trim() ?? "";
        const hasValidHeaderToken =
          headerToken.length > 0 && constantTimeTokenEquals(headerToken, getAdminToken());
        const requireExactOrigin = !hasValidHeaderToken && pathname !== "/api/auth/session";

        if (
          !isAllowedSecFetchSiteHeader(request.headers.get("sec-fetch-site")) ||
          !isAllowedAdminOriginHeader(
            request.headers.get("origin"),
            expectedHost,
            fallbackLoopbackOrigin,
            extraAllowedHosts,
            requireExactOrigin
          )
        ) {
          return jsonResponse(
            {
              error: {
                code: "FORBIDDEN",
                message: "Cross-origin or cross-port admin requests are not permitted",
              },
            },
            403
          );
        }

        if (requireExactOrigin && JSON_MUTATION_ROUTES.has(`${method} ${pathname}`)) {
          const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
          if (!contentType.includes("application/json")) {
            return jsonResponse(
              {
                error: {
                  code: "FORBIDDEN",
                  message: "Cookie-authenticated JSON mutations require application/json Content-Type",
                },
              },
              403
            );
          }
        }
      }

      // Exchange admin bootstrap token for an HttpOnly SameSite=Strict cookie.
      if (pathname === "/api/auth/session" && method === "POST") {
        const rawBody = await readJsonBody(request, { allowEmpty: true });
        const parsed = parseInput(AuthSessionInputSchema, rawBody);
        const candidate = parsed.token ?? request.headers.get(ADMIN_TOKEN_HEADER)?.trim() ?? "";

        if (!constantTimeTokenEquals(candidate, getAdminToken())) {
          store.appendAudit({
            action: "admin.auth.session",
            decision: "deny",
            reasonCode: "UNAUTHORIZED",
          });
          return jsonResponse(
            { error: { code: "UNAUTHORIZED", message: "Invalid admin token" } },
            401
          );
        }

        store.appendAudit({
          action: "admin.auth.session",
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonResponse(
          { ok: true, authenticated: true },
          200,
          { "Set-Cookie": buildAdminSessionCookie(getDashboardSessionSecret()) }
        );
      }

      if (pathname === "/api/auth/logout" && method === "POST") {
        return jsonResponse(
          { ok: true, authenticated: false },
          200,
          { "Set-Cookie": buildClearedAdminSessionCookie() }
        );
      }

      // All remaining /api/* endpoints require valid admin header or HttpOnly session cookie.
      if (!isAdminAuthorized(request)) {
        return jsonResponse(
          { error: { code: "UNAUTHORIZED", message: "Admin authentication required" } },
          401
        );
      }

      // --- First-party anonymized site favicon proxy (Local Guest Console) ---
      if (pathname === "/api/favicon" && (method === "GET" || method === "HEAD")) {
        return handleLocalFaviconRequest(request, url);
      }

      // --- Live Local Notifications SSE Push ---
      if (pathname === "/api/events" && method === "GET") {
        if (!eventBus) {
          return jsonResponse(
            { error: { code: "BROWSER_UNAVAILABLE", message: "Local notification event stream unavailable" } },
            503
          );
        }
        return eventBus.createEventStreamResponse(request.signal);
      }

      // Shared builders for /api/status, /api/profiles, and aggregate /api/snapshot
      // so Local Portal reads complete in 1 loopback call with a single profile runtime pass.
      const buildEnrichedProfiles = async () => {
        const profiles = store.listProfiles();
        const controlsSnapshot = store.controls?.read();
        const vaults = controlsSnapshot?.controls.vaults;
        const controlsRev = controlsSnapshot?.revision ?? 0;
        return Promise.all(
          profiles.map(async (profile) => {
            const runtimeStatus = await browser.getProfileRuntimeStatus(profile.id);
            const live = runtimeStatus.running ? browser.getWatchStatus?.(profile.id) : undefined;
            return {
              ...profile,
              ...browser.localErrors?.(profile.id),
              browserKind: runtimeStatus.runtime?.browserKind ?? profile.browserKind,
              fallback: !!profile.browserKind && profile.browserKind !== "playwright-chromium" &&
                runtimeStatus.runtime?.browserKind === "playwright-chromium",
              recovery: store.recovery?.state(profile.id),
              runtimeState: browser.getProfileRuntimeState?.(profile.id),
              streamMode: browser.getTakeoverStreamMode?.(profile.id) ?? null,
              loginOrigin: store
                .listPolicies({ profileId: profile.id, activeOnly: true })
                .find(
                  (p) =>
                    p.readAllowed &&
                    p.actionRules?.read !== "block" &&
                    cachedLoginSite(profile.id, p.origin, vaults, controlsRev),
                )?.origin,
              browserRunning: runtimeStatus.running,
              watchHost: live?.host,
              tabCount: live?.tabCount,
              attached: runtimeStatus.attached,
              cdpPort: runtimeStatus.runtime?.cdpPort ?? null,
              headless: runtimeStatus.runtime?.headless ?? null,
            };
          })
        );
      };

      const buildStatusPayload = async (opts?: {
        skipPeers?: boolean;
        precomputedActiveProfileIds?: string[];
      }) => {
        const [browserDiscovery, activeProfileIds, peers] = await Promise.all([
          browser.discoverBrowser(),
          opts?.precomputedActiveProfileIds !== undefined
            ? Promise.resolve(opts.precomputedActiveProfileIds)
            : browser.listActiveProfileIds(),
          opts?.skipPeers ? Promise.resolve([]) : probeLocalPeerNodes(homeDir).catch(() => []),
        ]);

        const profiles = store.listProfiles();
        const clients = store.listClients().filter((c) => c.revokedAt === null);
        const activePolicies = store.listPolicies({ activeOnly: true });
        const pendingApprovals = store.listApprovals({ status: "pending" });
        const startedAt = getStartedAt();
        const uptimeSeconds = Math.max(
          0,
          Math.floor((Date.now() - Date.parse(startedAt)) / 1000)
        );
        const host = getHost();
        const port = getPort();
        const localConfig = readLocalConfig(homeDir);
        const allowedHosts = localConfig.allowedHosts
          ? parseAllowedHostsList(localConfig.allowedHosts)
          : [];
        const transport: DaemonStatusResponse["transport"] = allowedHosts.some((h) => h.endsWith(".ts.net"))
          ? "tailscale"
          : allowedHosts.length > 0
            ? "custom_tunnel"
            : "local";
        const nodeName = localConfig.nodeName || localConfig.relayNodeId || os.hostname();

        const settings = store.getSettings();
        const keepAwake = store.getKeepAwake();
        const detectedVaults: DetectedVaultSummary[] = getVaultHealth?.() ?? inspectVaultHealth(homeDir);
        const providerControls = store.controls?.read().controls;
        const detectedPayments: DetectedPaymentSummary[] = getPaymentHealth?.() ?? inspectPaymentHealth(homeDir);
        const { loginServiceState } = await import("../cli/service");
        const loginService = loginServiceState({ homeDir, port });
        const status: DaemonStatusResponse & { onboarding: OnboardingConfigResponse } = {
          ok: true,
          version,
          pid: process.pid,
          host,
          port,
          nodeName,
          platform: process.platform,
          transport,
          allowedHosts,
          startedAt,
          uptimeSeconds,
          rssBytes: process.memoryUsage().rss,
          runtimeWarning: options.getRuntimeWarning?.(),
          browserDiscovery,
          profilesCount: profiles.length,
          activeBrowsersCount: activeProfileIds.length,
          clientsCount: clients.length,
          activePoliciesCount: activePolicies.length,
          pendingApprovalsCount: pendingApprovals.length,
          paused: settings.paused === true,
          localPaused: settings.localPaused,
          remotePaused: settings.remotePaused,
          keepAwake,
          settings: {
            paused: settings.paused === true,
            telemetryEnabled: settings.telemetryEnabled,
            keepAwake,
          },
          ...(getKeepAwakeStatus ? { keepAwakeStatus: getKeepAwakeStatus() } : {}),
          cloudSync: getCloudSyncStatus?.() ?? null,
          relay: getRelayStatus ? getRelayStatus() : createDisabledRelayStatus(),
          detectedVaults,
          detectedPayments,
          peers,
          ...(localConfig.nodeOrder?.length ? { nodeOrder: localConfig.nodeOrder } : {}),
          loginService,
          issues: providerIssues(detectedVaults, providerControls?.vaults, detectedPayments, providerControls?.payments),
          update: getUpdateStatus?.() ?? null,
          onboarding: buildOnboardingConfig({ host, port }),
        };
        return status;
      };

      // --- Aggregate Local Portal Snapshot (1 loopback call, single runtime probe pass) ---
      if (pathname === "/api/snapshot" && method === "GET") {
        const enrichedProfiles = await buildEnrichedProfiles();
        const activeProfileIds = enrichedProfiles
          .filter((p) => p.browserRunning)
          .map((p) => p.id);
        const status = await buildStatusPayload({ precomputedActiveProfileIds: activeProfileIds });
        const settings = store.getSettings();
        return jsonResponse({
          status,
          hubControls: {
            agentAutoApprove: settings.agentAutoApprove ?? false,
            agentAutoApproveExpiresAt: settings.agentAutoApproveExpiresAt ?? null,
            headlessMode: settings.headlessMode !== false,
          },
          profiles: enrichedProfiles,
          clients: store.listClients(),
          policies: store.listPolicies({ activeOnly: false }),
          approvals: store.listApprovals({}),
          challenges: browser.listAuthChallenges?.() ?? [],
          proposals: store.listPolicyChangeRequests?.() ?? [],
          settingProposals: store.listSettingChangeRequests?.() ?? [],
          blockedOrigins: browser.listBlockedOrigins?.({ includeTrackers: true }) ?? [],
          auditLogs: store.listAudit(100),
          ...(typeof store.countAuditByDecision === "function"
            ? { auditCounts: store.countAuditByDecision() }
            : {}),
          vaultPluginProposals: listVaultPluginProposals(homeDir,
            (scope) => allowedVaultPluginScope(store, vaultPluginPolicy, scope)),
        });
      }

      // --- Daemon Status & Onboarding ---
      if (pathname === "/api/status" && method === "GET") {
        const skipPeers =
          url.searchParams.get("includePeers") === "0" ||
          request.headers.get(PEER_PROBE_HEADER) === "1";
        const status = await buildStatusPayload({ skipPeers });
        return jsonResponse(status);
      }

      // --- Off-the-Grid Peer Nodes (Local / Tailscale / Tunnel Fleet) ---
      if (pathname === "/api/peers" && method === "GET") {
        const force = url.searchParams.get("force") === "1";
        const peers = await probeLocalPeerNodes(homeDir, { force });
        return jsonResponse({ peers });
      }

      if (pathname === "/api/peers" && method === "POST") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(UpsertLocalPeerInputSchema, rawBody);
        const cleanUrl = parsePeerNodeUrl(parsed.url);
        const inferredTransport =
          parsed.transport ??
          (new URL(cleanUrl).hostname.toLowerCase().endsWith(".ts.net")
            ? "tailscale"
            : new URL(cleanUrl).protocol === "http:"
              ? "lan"
              : "tunnel");
        const keychain = resolveKeychainBackend(homeDir);
        const existingPeers = listLocalPeerNodes(homeDir);
        const existingForId = parsed.id ? existingPeers.find((entry) => entry.id === parsed.id) : undefined;
        if (existingForId && existingForId.url !== cleanUrl && !parsed.adminToken) {
          const hadCredential = Boolean(
            keychain.getSecret(peerAdminTokenKey(existingForId.id, existingForId.url)) ??
              keychain.getSecret(peerAdminTokenKey(existingForId.id))
          );
          if (hadCredential) {
            throw new HansonError(
              "VALIDATION_ERROR",
              "Peer URL changed; provide a new adminToken for the replacement endpoint or remove and re-add the peer."
            );
          }
        }
        const { peer, urlChanged, previousUrl } = upsertLocalPeerNode(homeDir, {
          ...(parsed.id ? { id: parsed.id } : {}),
          name: parsed.name,
          url: cleanUrl,
          transport: inferredTransport,
        });
        if (urlChanged && previousUrl) {
          try {
            keychain.deleteSecret(peerAdminTokenKey(peer.id, previousUrl));
            keychain.deleteSecret(peerAdminTokenKey(peer.id));
          } catch {
            // Best-effort cleanup of previous endpoint credential.
          }
        }
        if (parsed.adminToken) {
          keychain.setSecret(peerAdminTokenKey(peer.id, peer.url), parsed.adminToken);
        }
        invalidatePeerProbeCache(homeDir);
        const peers = await probeLocalPeerNodes(homeDir, { force: true });
        store.appendAudit({
          action: "admin.peer.upsert",
          decision: "allow",
          reasonCode: "OK",
        });
        eventBus?.publish("status");
        return jsonResponse({ peer: peers.find((p) => p.id === peer.id) ?? peer, peers }, 201);
      }

      const peerMatch = /^\/api\/peers\/([^/]+)$/.exec(pathname);
      if (peerMatch && method === "DELETE") {
        const peerId = SafeIdentifierSchema.parse(safeDecodePathParam(peerMatch[1], "peerId"));
        const existingPeer = listLocalPeerNodes(homeDir).find((entry) => entry.id === peerId);
        const removed = removeLocalPeerNode(homeDir, peerId);
        if (!removed) {
          return jsonResponse({ error: { code: "NOT_FOUND", message: "Peer device not found" } }, 404);
        }
        try {
          const keychain = resolveKeychainBackend(homeDir);
          if (existingPeer) {
            keychain.deleteSecret(peerAdminTokenKey(peerId, existingPeer.url));
          }
          keychain.deleteSecret(peerAdminTokenKey(peerId));
        } catch {
          // Best-effort keychain cleanup.
        }
        invalidatePeerProbeCache(homeDir);
        const peers = await probeLocalPeerNodes(homeDir, { force: true });
        store.appendAudit({
          action: "admin.peer.remove",
          decision: "allow",
          reasonCode: "OK",
        });
        eventBus?.publish("status");
        return jsonResponse({ removed: true, id: peerId, peers });
      }

      // --- Device Priority Order (Local + Peer Fallback Hierarchy) ---
      if (pathname === "/api/nodes/order" && method === "PUT") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(
          z.object({
            nodeIds: z.array(z.string().trim().min(1).max(80)).min(1).max(32),
          }),
          rawBody
        );
        const nodeOrder = saveLocalNodeOrder(homeDir, parsed.nodeIds);
        store.appendAudit({
          action: "admin.nodes.order",
          decision: "allow",
          reasonCode: "OK",
        });
        eventBus?.publish("status");
        return jsonResponse({ ok: true, nodeOrder });
      }

      // --- Global Pause All Nodes Kill Switch ---
      if (pathname === "/api/pause" && method === "POST") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(PauseNodesInputSchema, rawBody);
        const settings = store.setPaused(parsed.paused);
        if (parsed.paused) {
          await (browser as { revokeDisallowedTakeoverSessions?: () => Promise<void> })
            .revokeDisallowedTakeoverSessions?.()
            .catch(() => {});
        }
        onPauseChange?.();
        eventBus?.publish("pause");

        store.appendAudit({
          action: "admin.nodes.pause",
          decision: "allow",
          reasonCode: parsed.paused ? "NODES_PAUSED" : "NODES_RESUMED",
        });

        return jsonResponse({
          paused: settings.paused === true,
          localPaused: settings.localPaused,
          remotePaused: settings.remotePaused,
          updatedAt: settings.updatedAt,
        });
      }

      if (pathname === "/api/controls" && store.controls) {
        if (method === "GET") return jsonResponse(store.controls.read());
        if (method === "PUT") {
          const {revision,controls}=parseInput(z.object({revision:z.number().int(),controls:controlsSchema}),await readJsonBody(request));
          const saved = store.controls.save(revision,controls);
          for (const comp of saved.controls.companions ?? []) {
            browser.clearBlockedOrigins?.({ clientId: comp.clientId, profileId: comp.profileId, origin: comp.origin });
          }
          return jsonResponse(saved);
        }
      }

      // --- Profiles ---
      if (pathname === "/api/profiles/discover" && method === "GET") {
        return jsonResponse({profiles:await discoverLocalProfiles()});
      }
      if (pathname === "/api/profiles" && method === "GET") {
        const enriched = await buildEnrichedProfiles();
        return jsonResponse({ profiles: enriched });
      }

      if (pathname === "/api/profiles" && method === "POST") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(CreateProfileInputSchema, rawBody);
        const profileId = parsed.id ?? deriveProfileId(parsed.name);

        return await lifecycleGate.runForProfile(profileId, async () => {
          if (store.getProfile(profileId)) {
            throw new HansonError(
              "PROFILE_ALREADY_EXISTS",
              `Profile "${profileId}" already exists`
            );
          }

          const userDataDir = getProfileDir(profileId, homeDir);
          const profile = store.createProfile({
            id: profileId,
            name: parsed.name,
            userDataDir,
            autoLaunch: parsed.autoLaunch,
            isProtected: parsed.isProtected,
            browseMode: parsed.browseMode,
            stagingEnabled: parsed.stagingEnabled,
          });

          store.appendAudit({
            profileId: profile.id,
            action: "admin.profile.create",
            decision: "allow",
            reasonCode: "OK",
          });

          return jsonResponse({ profile }, 201);
        });
      }

      if (pathname === "/api/profiles/attach" && method === "POST") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(AttachProfileInputSchema, rawBody);
        const profileId = parsed.id ?? deriveProfileId(parsed.name);

        return await lifecycleGate.runForProfile(profileId, async () => {
          if (store.getProfile(profileId)) {
            throw new HansonError(
              "PROFILE_ALREADY_EXISTS",
              `Profile "${profileId}" already exists`
            );
          }

          let resolvedUserDataDir = parsed.userDataDir
            ? path.resolve(parsed.userDataDir)
            : `external-cdp:${profileId}`;
          let resolvedBrowserKind = parsed.userDataDir
            ? inferBrowserKindFromUserDataDir(resolvedUserDataDir)
            : undefined;
          let remoteDebuggingActive: boolean | undefined;
          let inspectUrl: string | undefined;

          if (parsed.defaultBrowser) {
            const target = await resolveDefaultBrowserTarget(parsed.defaultBrowser);
            resolvedUserDataDir = target.userDataDir;
            resolvedBrowserKind = target.browserKind;
            remoteDebuggingActive = target.remoteDebuggingActive;
            inspectUrl = target.inspectUrl;
          } else if (parsed.userDataDir && !parsed.profileDirectory) {
            const probe = await probeDevToolsActivePort(resolvedUserDataDir);
            const matched = matchDefaultBrowserSpec(resolvedUserDataDir);
            if (probe.live || matched) {
              remoteDebuggingActive = probe.live;
              inspectUrl = matched?.inspectUrl ?? getRemoteDebuggingInspectUrl(resolvedBrowserKind);
            }
          }

          const profile = store.createProfile({
            id: profileId,
            name: parsed.name,
            userDataDir: resolvedUserDataDir,
            profileDirectory: parsed.profileDirectory,
            autoLaunch: parsed.autoLaunch,
            isProtected: parsed.isProtected ?? true,
            browseMode: parsed.browseMode,
            stagingEnabled: parsed.stagingEnabled,
            unmanaged: true,
            cdpUrl: parsed.cdpUrl ?? null,
          });
          if (resolvedBrowserKind) {
            store.pinBrowser?.(profile.id, resolvedBrowserKind, `external-cdp:${resolvedUserDataDir}`);
          }

          store.appendAudit({
            profileId: profile.id,
            action: "admin.profile.attach",
            decision: "allow",
            reasonCode: "OK",
          });

          return jsonResponse(
            {
              profile: store.getProfile(profile.id) ?? profile,
              ...(remoteDebuggingActive !== undefined ? { remoteDebuggingActive } : {}),
              ...(inspectUrl ? { inspectUrl } : {}),
            },
            201
          );
        });
      }

      const remoteTakeoverMatch = /^\/api\/profiles\/([^/]+)\/takeover\/(frame|input|stop|close_session|ack_fence|mode|bandwidth|list_vault_accounts|reveal_vault_secret)$/.exec(pathname);
      if (remoteTakeoverMatch) {
        const rawProfileId = safeDecodePathParam(remoteTakeoverMatch[1], "profileId");
        const takeoverOp = remoteTakeoverMatch[2];
        const profileId = parseInput(SafeIdentifierSchema, rawProfileId);

        if ((takeoverOp === "close_session" || takeoverOp === "ack_fence") && method === "POST") {
          const { targetId } = parseInput(z.object({ targetId: z.string().uuid() }), await readJsonBody(request));
          await lifecycleGate.runForProfile(profileId, async () => {
            if (takeoverOp === "close_session") {
              if (!browser.closeActiveSession) throw new HansonError("BROWSER_UNAVAILABLE", "Close unavailable.");
              await browser.closeActiveSession(profileId, targetId);
            } else if (!store.recovery?.ackFencedOp(profileId, targetId)) {
              throw new HansonError("SESSION_EXPIRED", "This operation has already been reviewed.");
            }
          });
          store.appendAudit({ profileId, action: "admin.profile." + takeoverOp, decision: "allow", reasonCode: "OK" });
          notifyChange("takeover");
          return jsonResponse({ ok: true });
        }

        if ((takeoverOp === "list_vault_accounts" || takeoverOp === "reveal_vault_secret") && method === "POST") {
          const payload = parseInput(z.record(z.string(), z.unknown()), await readJsonBody(request));
          const input = parseVaultRequest(takeoverOp, payload);
          if (!browser.takeoverVault) throw new HansonError("BROWSER_UNAVAILABLE", "Vault unavailable.");
          // Discovery can block on a local CLI. Do not hold up keyboard input or handback.
          const result = await browser.takeoverVault(profileId, input);
          store.appendAudit({ profileId, action: "admin.profile." + takeoverOp, decision: "allow", reasonCode: "OK" });
          return jsonResponse(result);
        }

        if (takeoverOp === "frame" && method === "GET") {
          if (!browser.getTakeoverFrame) {
            throw new HansonError("BROWSER_UNAVAILABLE", "Remote takeover view unavailable.");
          }
          // Passive frame reads bypass lifecycleGate so live streaming never stalls behind profile mutations.
          const ifNoneMatch =
            url.searchParams.get("ifNoneMatch")?.trim() ||
            url.searchParams.get("lastFrameHash")?.trim() ||
            request.headers.get("if-none-match")?.trim() ||
            undefined;
          const lockId = request.headers.get("x-takeover-lock");
          const sessionId = request.headers.get("x-takeover-session");
          const streamOwner = lockId && sessionId && lockId.length <= 128 && sessionId.length <= 128
            ? { lockId, sessionId } : undefined;
          const frame = await browser.getTakeoverFrame(
            profileId,
            streamOwner ? { ifNoneMatch, streamOwner } : ifNoneMatch ? { ifNoneMatch } : undefined,
          );
          if (!frame) throw new HansonError("BROWSER_UNAVAILABLE", "No active takeover session for this profile.");
          if (streamOwner && frame.lockId === lockId && request.headers.get("x-takeover-renew") !== "0") {
            return jsonResponse({ ...frame, ...options.issueTakeoverStreamTicket?.(profileId) });
          }
          return jsonResponse(frame);
        }

        if (takeoverOp === "mode" && method === "POST") {
          if (!browser.setTakeoverMode) {
            throw new HansonError("BROWSER_UNAVAILABLE", "Live stream mode switching unavailable.");
          }
          const parsed = parseInput(
            z
              .object({
                mode: z.enum(["watch", "control"]),
                force: z.boolean().optional(),
                lockId: z.string().min(1).max(128).optional(),
                sessionId: z.string().min(1).max(128).optional(),
                bandwidthProfile: z.enum(["high", "balanced", "low", "cellular"]).optional(),
                viewport: z
                  .object({
                    width: z.number().int().min(320).max(1920),
                    height: z.number().int().min(400).max(1600),
                    deviceScaleFactor: z.number().finite().min(1).max(3).optional(),
                    isMobile: z.boolean().optional(),
                  })
                  .strict()
                  .optional(),
              })
              .strict(),
            await readJsonBody(request),
          );
          const switched = await lifecycleGate.runForProfile(profileId, () =>
            browser.setTakeoverMode!(profileId, parsed.mode, {
              ...(parsed.force !== undefined ? { force: parsed.force } : {}),
              ...(parsed.lockId ? { lockId: parsed.lockId } : {}),
              ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
              ...(parsed.bandwidthProfile ? { bandwidthProfile: parsed.bandwidthProfile } : {}),
              ...(parsed.viewport ? { viewport: parsed.viewport } : {}),
            }),
          );
          store.appendAudit({
            profileId,
            action: `admin.profile.takeover.${parsed.mode}`,
            decision: "allow",
            reasonCode: "OK",
          });
          notifyChange("takeover");
          return jsonResponse({ ok: true, ...switched });
        }

        if (takeoverOp === "bandwidth" && method === "POST") {
          if (!browser.setTakeoverBandwidth) {
            throw new HansonError("BROWSER_UNAVAILABLE", "Stream bandwidth control unavailable.");
          }
          const parsed = parseInput(
            z
              .object({
                bandwidthProfile: z.enum(["high", "balanced", "low", "cellular"]),
                lockId: z.string().min(1).max(128).optional(),
                sessionId: z.string().min(1).max(128).optional(),
                force: z.boolean().optional(),
              })
              .strict(),
            await readJsonBody(request),
          );
          const updated = await browser.setTakeoverBandwidth(profileId, parsed.bandwidthProfile, {
            ...(parsed.lockId ? { lockId: parsed.lockId } : {}),
            ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
            ...(parsed.force !== undefined ? { force: parsed.force } : {}),
          });
          return jsonResponse({ ok: true, profileId, ...updated });
        }

        if (takeoverOp === "input" && method === "POST") {
          if (!browser.sendTakeoverInput) {
            throw new HansonError("BROWSER_UNAVAILABLE", "Remote takeover input unavailable.");
          }
          const rawInput = await readJsonBody(request);
          const ownershipMeta: { lockId?: string; sessionId?: string; force?: boolean } = {};
          let eventCandidate: unknown = rawInput;
          if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
            const copy = { ...(rawInput as Record<string, unknown>) };
            if (typeof copy.lockId === "string" && copy.lockId.trim()) {
              ownershipMeta.lockId = copy.lockId.trim().slice(0, 128);
            }
            if (typeof copy.sessionId === "string" && copy.sessionId.trim()) {
              ownershipMeta.sessionId = copy.sessionId.trim().slice(0, 128);
            }
            if (typeof copy.force === "boolean") {
              ownershipMeta.force = copy.force;
            }
            delete copy.lockId;
            delete copy.sessionId;
            delete copy.force;
            eventCandidate = copy;
          }
          const event = parseInput(TakeoverInputEventSchema, eventCandidate);
          const hasOwnershipMeta =
            ownershipMeta.lockId !== undefined ||
            ownershipMeta.sessionId !== undefined ||
            ownershipMeta.force !== undefined;
          const frame = await lifecycleGate.runForProfile(profileId, () =>
            hasOwnershipMeta
              ? browser.sendTakeoverInput!(profileId, event, ownershipMeta)
              : browser.sendTakeoverInput!(profileId, event),
          );
          const copiedText =
            frame && typeof frame === "object" && "copiedText" in frame && typeof frame.copiedText === "string"
              ? frame.copiedText
              : undefined;
          const redacted =
            frame && typeof frame === "object" && "redacted" in frame && frame.redacted === true;
          return jsonResponse({
            ok: true,
            profileId,
            ...(frame ? { frame } : {}),
            ...(copiedText !== undefined ? { copiedText } : {}),
            ...(redacted ? { redacted: true } : {}),
          });
        }

        if (takeoverOp === "stop" && method === "POST") {
          const stopInput = parseInput(
            z
              .object({
                lockId: z.string().min(1).max(128).optional(),
                sessionId: z.string().min(1).max(128).optional(),
                force: z.boolean().optional(),
              })
              .strict(),
            await readJsonBody(request, { allowEmpty: true }),
          );
          const hasStopOpts =
            stopInput.lockId !== undefined ||
            stopInput.sessionId !== undefined ||
            stopInput.force !== undefined;
          await lifecycleGate.runForProfile(profileId, async () =>
            browser.stopTakeoverStream?.(profileId, {
              ...(hasStopOpts ? stopInput : {}),
              releasePause: true,
            }),
          );
          notifyChange("takeover");
          return jsonResponse({
            ok: true,
            profileId,
            paused: store.recovery?.state(profileId).paused ?? false,
          });
        }
      }

      const profileActionMatch = /^\/api\/profiles\/([^/]+)\/(launch|stop|status|clear-cookies|takeover|resume|autofill)$/.exec(
        pathname
      );
      if (profileActionMatch) {
        const rawProfileId = safeDecodePathParam(profileActionMatch[1], "profileId");
        const actionName = profileActionMatch[2];
        const profileId = parseInput(SafeIdentifierSchema, rawProfileId);

        if ((actionName === "takeover" || actionName === "resume" || actionName==="autofill") && method === "POST") {
          const payload = parseInput(z.record(z.string(), z.unknown()), await readJsonBody(request, { allowEmpty: true }));
          if (actionName === "autofill" && ("accountId" in payload || "fillMode" in payload)) {
            const selection = parseVaultRequest(actionName, payload);
            if (!browser.takeoverVault) throw new HansonError("BROWSER_UNAVAILABLE", "Vault unavailable.");
            const result = await lifecycleGate.runForProfile(profileId, () => browser.takeoverVault!(profileId, selection));
            store.appendAudit({ profileId, action: "admin.profile.autofill", decision: "allow", reasonCode: "OK" });
            return jsonResponse(result);
          }
          const input = parseInput(takeoverOptionsSchema, payload);
          return await lifecycleGate.runForProfile(profileId, async () => {
            const origin = validateTakeoverOrigin(store, profileId, input.origin, actionName);
            if (!browser.takeOver || !browser.resumeProfile) throw new HansonError("BROWSER_UNAVAILABLE","Takeover unavailable.");
            const requestedMode = input.mode ?? "control";
            let initialFrame: unknown;
            let targetId: string | undefined;
            if (actionName === "takeover") {
              const startedFrame = await browser.takeOver(profileId, !!input.confirm, origin, {
                remote: !!input.remote || requestedMode === "watch",
                handoffId: input.handoffId,
                mode: requestedMode,
                ...(input.lockId ? { lockId: input.lockId } : {}),
                ...(input.sessionId ? { sessionId: input.sessionId } : {}),
                ...(input.force !== undefined ? { force: input.force } : {}),
                ...(input.bandwidthProfile ? { bandwidthProfile: input.bandwidthProfile } : {}),
                ...(input.viewport ? { viewport: input.viewport } : {}),
              });
              if (!input.remote && requestedMode !== "watch" && !origin) {
                targetId = await browser.getTakeoverTargetId?.(profileId);
              }
              if (startedFrame !== undefined) {
                initialFrame = startedFrame;
              } else if ((input.remote || requestedMode === "watch") && browser.getTakeoverFrame) {
                initialFrame = (await browser.getTakeoverFrame(profileId)) ?? null;
              }
            } else if (actionName === "autofill") {
              if (!origin || !browser.autofill) throw new HansonError("FORBIDDEN", "Local sign-in unavailable");
              await browser.autofill(profileId, origin);
            } else {
              await browser.resumeProfile(profileId, input.pending ?? null, origin, {
                force: input.force === true,
                lockId: input.lockId,
                sessionId: input.sessionId,
                ...(input.ackPending ? { ackPending: input.ackPending } : {}),
              });
            }
            store.appendAudit({ profileId, action: "admin.profile." + actionName, decision: "allow", reasonCode: "OK" });
            notifyChange("takeover");
            const recoveryState = store.recovery?.state(profileId);
            const activeMode = requestedMode === "watch" ? "watch" : browser.getTakeoverStreamMode?.(profileId) ?? (actionName === "takeover" ? requestedMode : null);
            const frameLockId =
              initialFrame && typeof initialFrame === "object" && "lockId" in initialFrame && typeof (initialFrame as { lockId?: unknown }).lockId === "string"
                ? (initialFrame as { lockId: string }).lockId
                : undefined;
            const frameLockExpiresAt =
              initialFrame && typeof initialFrame === "object" && "lockExpiresAt" in initialFrame && typeof (initialFrame as { lockExpiresAt?: unknown }).lockExpiresAt === "string"
                ? (initialFrame as { lockExpiresAt: string }).lockExpiresAt
                : undefined;
            const streamTicketInfo =
              actionName === "takeover" && (input.remote || requestedMode === "watch")
                ? options.issueTakeoverStreamTicket?.(profileId)
                : undefined;
            return jsonResponse({
              profileId,
              paused: recoveryState?.paused ?? (actionName === "takeover" && requestedMode === "control"),
              ...(actionName === "takeover"
                ? {
                    mode: activeMode ?? requestedMode,
                    suspendedAgents: (activeMode ?? requestedMode) === "control",
                    ...(frameLockId ? { lockId: frameLockId } : {}),
                    ...(frameLockExpiresAt ? { lockExpiresAt: frameLockExpiresAt } : {}),
                    ...(streamTicketInfo ? streamTicketInfo : {}),
                  }
                : {}),
              ...(recoveryState?.pausedAt ? { pausedAt: recoveryState.pausedAt } : {}),
              ...(actionName === "takeover" && input.handoffId
                ? { origin: recoveryState?.origin, pending: recoveryState?.pending }
                : {}),
              ...(targetId ? { targetId } : {}),
              ...(initialFrame !== undefined ? { frame: initialFrame } : {}),
            });
          });
        }

        if (actionName === "clear-cookies" && method === "POST") {
          const rawBody = await readJsonBody(request);
          const parsed = parseInput(ClearCookiesInputSchema, rawBody);
          const profile = store.getProfile(profileId);
          if (!profile) {
            throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" not found`);
          }
          if (!browser.clearOriginStorage) {
            throw new HansonError(
              "BROWSER_UNAVAILABLE",
              "Per-origin cookie clearing is not supported by the active browser runtime"
            );
          }

          await browser.clearOriginStorage(profileId, parsed.origin);

          store.appendAudit({
            profileId,
            origin: parsed.origin,
            action: "admin.profile.clear_cookies",
            decision: "allow",
            reasonCode: "OK",
          });

          return jsonResponse({ cleared: true, profileId, origin: parsed.origin });
        }

        if (actionName === "launch" && method === "POST") {
          const rawBody = await readJsonBody(request, { allowEmpty: true });
          const parsed = parseInput(LaunchProfileInputSchema, rawBody);

          return await lifecycleGate.runForProfile(profileId, async () => {
            const profile = store.getProfile(profileId);
            if (!profile) {
              throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" not found`);
            }

            const runtime = await browser.launchProfile(profileId, parsed);

            store.appendAudit({
              profileId,
              action: "admin.profile.launch",
              decision: "allow",
              reasonCode: "OK",
            });

            return jsonResponse({ runtime });
          });
        }

        if (actionName === "stop" && method === "POST") {
          return await lifecycleGate.runForProfile(profileId, async () => {
            const profile = store.getProfile(profileId);
            if (!profile) {
              throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" not found`);
            }

            const stopped = await browser.stopProfileBrowser(profileId);
            store.appendAudit({
              profileId,
              action: "admin.profile.stop",
              decision: "allow",
              reasonCode: stopped ? "STOPPED" : "ALREADY_STOPPED",
            });
            return jsonResponse({ profileId, stopped });
          });
        }

        if (actionName === "status" && method === "GET") {
          const profile = store.getProfile(profileId);
          if (!profile) {
            throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" not found`);
          }

          const runtimeStatus = await browser.getProfileRuntimeStatus(profileId);
          return jsonResponse({
            profileId,
            runtimeState: browser.getProfileRuntimeState?.(profileId),
            running: runtimeStatus.running,
            attached: runtimeStatus.attached,
            runtime: runtimeStatus.runtime,
          });
        }
      }

      const profileIdMatch = /^\/api\/profiles\/([^/]+)$/.exec(pathname);
      if (profileIdMatch && method === "PATCH") {
        const profileId = parseInput(
          SafeIdentifierSchema,
          safeDecodePathParam(profileIdMatch[1], "profileId")
        );
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(UpdateProfileInputSchema, rawBody);

        const profile = store.updateProfile(profileId, parsed);
        if (profile.isProtected) {
          await (browser as { revokeDisallowedTakeoverSessions?: () => Promise<void> })
            .revokeDisallowedTakeoverSessions?.()
            .catch(() => {});
        }
        store.appendAudit({
          profileId: profile.id,
          action: "admin.profile.update",
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonResponse({ profile });
      }

      if (profileIdMatch && method === "DELETE") {
        const profileId = parseInput(
          SafeIdentifierSchema,
          safeDecodePathParam(profileIdMatch[1], "profileId")
        );

        return await lifecycleGate.runForProfile(profileId, async () => {
          const profile = store.getProfile(profileId);
          if (!profile) {
            throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" not found`);
          }

          if (profile.unmanaged === true) {
            // Unmanaged external profiles unlink cleanly without deleting userDataDir on disk
            // or terminating an external browser attached via CDP.
            if (browser.detachProfile) {
              await browser.detachProfile(profileId);
            }
          } else {
            // Confirm Chromium is stopped and wipe disk state before deleting the SQLite row so an
            // unconfirmed shutdown or locked directory fails cleanly with 500 for safe retry.
            await ensureProfileBrowserStopped(browser, profileId);
            removeProfileUserDataDirSafe(profile.userDataDir, homeDir);
          }

          browser.clearBlockedOrigins?.({ profileId });
          const deleted = store.deleteProfile(profileId);

          store.appendAudit({
            profileId,
            action: "admin.profile.delete",
            decision: "allow",
            reasonCode: profile.unmanaged === true ? "UNLINKED" : "OK",
          });

          return jsonResponse({ deleted, profileId, unmanaged: profile.unmanaged === true });
        });
      }

      // --- Clients ---
      if (pathname === "/api/clients" && method === "GET") {
        return jsonResponse({ clients: store.listClients() });
      }

      if (pathname === "/api/clients" && method === "POST") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(CreateClientInputSchema, rawBody);
        const created = store.createClient(parsed.name, parsed.scopeMode);

        store.appendAudit({
          clientId: created.client.id,
          action: "admin.client.create",
          decision: "allow",
          reasonCode: "OK",
        });

        // Plaintext bearer token is returned ONCE here and never stored or retrievable again.
        return jsonResponse(created, 201);
      }

      const clientActionMatch = /^\/api\/clients\/([^/]+)\/(rotate|scope|revoke)$/.exec(pathname);
      if (clientActionMatch && method === "POST") {
        const clientId = safeDecodePathParam(clientActionMatch[1], "clientId").trim();
        const clientAction = clientActionMatch[2];
        if (!clientId) {
          throw new HansonError("VALIDATION_ERROR", "Client ID is required");
        }

        if (clientAction === "revoke") {
          const revoked = store.revokeClient(clientId);
          if (!revoked) {
            throw new HansonError("CLIENT_NOT_FOUND", `Client "${clientId}" not found`);
          }
          browser.clearBlockedOrigins?.({ clientId });
          browser.revokeClientAuthChallenges?.(clientId);
          store.appendAudit({
            clientId,
            action: "admin.client.revoke",
            decision: "allow",
            reasonCode: "OK",
          });
          return jsonResponse({ revoked: true, clientId });
        }

        if (clientAction === "rotate") {
          const rotated = store.rotateClientToken(clientId);
          store.appendAudit({
            clientId,
            action: "admin.client.rotate",
            decision: "allow",
            reasonCode: "OK",
          });
          // Fresh one-time bearer token is returned ONCE here; prior policies remain intact.
          return jsonResponse(rotated, 200);
        }

        if (clientAction === "scope") {
          const rawBody = await readJsonBody(request);
          const parsed = parseInput(UpdateClientScopeInputSchema, rawBody);
          const updated = store.setClientScope(clientId, parsed.scopeMode);

          store.appendAudit({
            clientId,
            action: "admin.client.scope",
            decision: "allow",
            reasonCode: parsed.scopeMode.toUpperCase(),
          });

          return jsonResponse({ client: updated });
        }
      }

      const clientIdMatch = /^\/api\/clients\/([^/]+)$/.exec(pathname);
      if (clientIdMatch && method === "DELETE") {
        const clientId = safeDecodePathParam(clientIdMatch[1], "clientId").trim();
        if (!clientId) {
          throw new HansonError("VALIDATION_ERROR", "Client ID is required");
        }

        const revoked = store.revokeClient(clientId);
        if (!revoked) {
          throw new HansonError("CLIENT_NOT_FOUND", `Client "${clientId}" not found`);
        }

        browser.clearBlockedOrigins?.({ clientId });
        browser.revokeClientAuthChallenges?.(clientId);

        store.appendAudit({
          clientId,
          action: "admin.client.revoke",
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonResponse({ revoked: true, clientId });
      }

      if (pathname === "/api/hub-controls" && (method === "GET" || method === "PATCH")) {
        if (method === "PATCH") {
          const patch = parseInput(z.strictObject({
            agentAutoApprove: z.boolean().optional(),
            agentAutoApproveExpiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
            headlessMode: z.boolean().optional(),
          }).refine((body) => Object.keys(body).length > 0), await readJsonBody(request));
          const controls = store.getSettings();
          if (patch.agentAutoApprove !== undefined || patch.agentAutoApproveExpiresAt !== undefined) {
            if (!store.setAgentControls) throw new HansonError("INTERNAL_ERROR", "Hub controls unavailable");
            const nextEnabled = patch.agentAutoApprove ?? controls.agentAutoApprove ?? false;
            if (nextEnabled && controls.paused) {
              throw new HansonError("FORBIDDEN", "Resume the hub before allowing agents to add sites");
            }
            store.setAgentControls(
              nextEnabled,
              patch.agentAutoApproveExpiresAt === undefined
                ? controls.agentAutoApproveExpiresAt ?? null : patch.agentAutoApproveExpiresAt
            );
          }
          if (patch.headlessMode !== undefined) {
            if (!store.setHeadlessMode) throw new HansonError("INTERNAL_ERROR", "Hub controls unavailable");
            store.setHeadlessMode(patch.headlessMode);
          }
          store.appendAudit({ action: "admin.hub_controls.update", decision: "allow", reasonCode: "OK" });
        }
        const controls = store.getSettings();
        return jsonResponse({
          agentAutoApprove: controls.agentAutoApprove ?? false,
          agentAutoApproveExpiresAt: controls.agentAutoApproveExpiresAt ?? null,
          headlessMode: controls.headlessMode !== false,
        });
      }

      // --- Companion Presets & Default Action Rules ---
      if (pathname === "/api/companion-presets" && method === "GET") {
        return jsonResponse({ presets: COMPANION_ORIGIN_PRESETS });
      }

      if (pathname === "/api/policies/defaults" && method === "GET") {
        return jsonResponse({ defaultActionRules: store.getDefaultActionRules() });
      }

      if (pathname === "/api/policies/defaults" && method === "PATCH") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(UpdateDefaultActionRulesInputSchema, rawBody);
        const settings = store.setDefaultActionRules(parsed.defaultActionRules);

        store.appendAudit({
          action: "admin.policy.defaults_update",
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonResponse({
          defaultActionRules: settings.defaultActionRules ?? {},
          updatedAt: settings.updatedAt,
        });
      }

      if (pathname === "/api/policies/add-site" && method === "POST") {
        const { targets, origin, interactMode, actionRules } = parseInput(ReviewedSiteSchema, await readJsonBody(request));
        const readAllowed = interactMode !== "deny";
        store.addReviewedSite(targets.map((target) => ({ ...target, origin, readAllowed, interactMode, actionRules })));
        if (readAllowed) {
          for (const target of targets) browser.clearBlockedOrigins?.({ ...target, origin });
        }
        return jsonResponse({ inserted: targets.length }, 201);
      }

      if (pathname === "/api/policies/apply-preset" && method === "POST") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(ApplyCompanionPresetInputSchema, rawBody);
        const preset = getCompanionPresetById(parsed.presetId);
        if (!preset) {
          throw new HansonError(
            "VALIDATION_ERROR",
            `Unknown companion preset "${parsed.presetId}"`
          );
        }

        const clientIds = parsed.clientId ? [parsed.clientId] : [...new Set(parsed.clientIds)];
        for (const id of clientIds) {
          const client = store.getClient(id);
          if (!client || client.revokedAt !== null) {
            throw new HansonError("CLIENT_NOT_FOUND", `Active client "${id}" not found`);
          }
        }

        const profile = store.getProfile(parsed.profileId);
        if (!profile) {
          throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found`);
        }

        if (preset.takeoverOnly || profile.isProtected || !parsed.readAllowed || parsed.actionRules?.read === "block" ||
            (parsed.companionInteractMode && parsed.companionInteractMode !== "deny"))
          throw new HansonError("FORBIDDEN", "Background presets cannot grant interaction or bypass Take over.");
        const applied = store.applyPolicyPreset(clientIds.map(clientId => ({
          clientId, profileId: parsed.profileId, origin: preset.primaryOrigin, readAllowed: true,
          interactMode: parsed.interactMode ?? preset.defaultInteractMode, actionRules: parsed.actionRules,
        })), preset.id);
        for (const clientId of clientIds) {
          for (const origin of preset.companionOrigins)
            browser.clearBlockedOrigins?.({clientId, profileId: parsed.profileId, origin});
          store.appendAudit({
            clientId,
            profileId: parsed.profileId,
            origin: preset.primaryOrigin,
            action: "admin.policy.apply_preset",
            decision: "allow",
            reasonCode: preset.id.toUpperCase(),
          });
        }

        return jsonResponse({ presetId: preset.id, policies: applied }, 201);
      }

      // --- Policies ---
      if (pathname === "/api/policies" && method === "GET") {
        const clientId = url.searchParams.get("clientId")?.trim() || undefined;
        const profileId = url.searchParams.get("profileId")?.trim() || undefined;
        const activeOnlyParam = url.searchParams.get("activeOnly");
        const activeOnly = activeOnlyParam === null ? true : activeOnlyParam !== "false";

        const policies = store.listPolicies({ clientId, profileId, activeOnly });
        return jsonResponse({ policies });
      }

      if (pathname === "/api/policies" && method === "POST") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(GrantPolicyInputSchema, rawBody);

        const client = store.getClient(parsed.clientId);
        if (!client || client.revokedAt !== null) {
          throw new HansonError("CLIENT_NOT_FOUND", `Active client "${parsed.clientId}" not found`);
        }

        const profile = store.getProfile(parsed.profileId);
        if (!profile) {
          throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found`);
        }

        const policy = store.upsertPolicy({
          clientId: parsed.clientId,
          profileId: parsed.profileId,
          origin: parsed.origin,
          readAllowed: parsed.readAllowed,
          interactMode: parsed.interactMode,
          actionRules: parsed.actionRules,
          expiresAt: parsed.expiresAt ?? null,
        });

        if (parsed.readAllowed) {
          browser.clearBlockedOrigins?.({
            clientId: parsed.clientId,
            profileId: parsed.profileId,
            origin: parsed.origin,
          });
        }

        store.appendAudit({
          clientId: parsed.clientId,
          profileId: parsed.profileId,
          action: "admin.policy.grant",
          origin: parsed.origin,
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonResponse({ policy }, 201);
      }

      if (pathname === "/api/policies" && method === "PATCH") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(UpdatePolicyTierInputSchema, rawBody);

        const client = store.getClient(parsed.clientId);
        if (!client || client.revokedAt !== null) {
          throw new HansonError("CLIENT_NOT_FOUND", `Active client "${parsed.clientId}" not found`);
        }

        const profile = store.getProfile(parsed.profileId);
        if (!profile) {
          throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found`);
        }

        const policy = store.updatePolicyTier({
          clientId: parsed.clientId,
          profileId: parsed.profileId,
          origin: parsed.origin,
          readAllowed: parsed.readAllowed,
          interactMode: parsed.interactMode,
          ...(parsed.actionRules !== undefined ? { actionRules: parsed.actionRules } : {}),
        });

        if (parsed.readAllowed) {
          browser.clearBlockedOrigins?.({
            clientId: parsed.clientId,
            profileId: parsed.profileId,
            origin: parsed.origin,
          });
        }

        store.appendAudit({
          clientId: parsed.clientId,
          profileId: parsed.profileId,
          action: "admin.policy.update_tier",
          origin: parsed.origin,
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonResponse({ policy }, 200);
      }

      if (pathname === "/api/policies/convert-scope" && method === "POST") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(ConvertPolicyScopeInputSchema, rawBody);
        if (!store.convertPolicyScope) {
          throw new HansonError("INTERNAL_ERROR", "Policy scope conversion is unavailable");
        }
        const policies = store.convertPolicyScope({
          profileId: parsed.profileId,
          fromOrigin: parsed.fromOrigin,
          toOrigin: parsed.toOrigin,
          clientIds: parsed.clientIds,
        });
        for (const pol of policies) {
          if (pol.readAllowed) {
            browser.clearBlockedOrigins?.({
              clientId: pol.clientId,
              profileId: pol.profileId,
              origin: pol.origin,
            });
          }
        }
        store.appendAudit({
          profileId: parsed.profileId,
          action: "admin.policy.convert_scope",
          origin: parsed.toOrigin,
          decision: "allow",
          reasonCode: "OK",
        });
        return jsonResponse({ policies }, 200);
      }

      const policyIdMatch = /^\/api\/policies\/([^/]+)$/.exec(pathname);
      if (policyIdMatch && method === "PATCH") {
        const policyId = safeDecodePathParam(policyIdMatch[1], "policyId").trim();
        if (!policyId) {
          throw new HansonError("VALIDATION_ERROR", "Policy ID is required");
        }
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(PatchPolicyByIdInputSchema, rawBody);

        const existing = store
          .listPolicies({ activeOnly: true })
          .find((item) => item.id === policyId);
        if (!existing) {
          throw new HansonError("POLICY_NOT_FOUND", `Active policy "${policyId}" not found`);
        }

        const nextReadAllowed = parsed.readAllowed ?? existing.readAllowed;
        const policy = store.updatePolicyTier({
          clientId: existing.clientId,
          profileId: existing.profileId,
          origin: existing.origin,
          readAllowed: nextReadAllowed,
          interactMode: parsed.interactMode,
          ...(parsed.actionRules !== undefined ? { actionRules: parsed.actionRules } : {}),
        });

        if (nextReadAllowed) {
          browser.clearBlockedOrigins?.({
            clientId: existing.clientId,
            profileId: existing.profileId,
            origin: existing.origin,
          });
        }

        store.appendAudit({
          clientId: existing.clientId,
          profileId: existing.profileId,
          action: "admin.policy.update_tier",
          origin: existing.origin,
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonResponse({ policy }, 200);
      }

      if (policyIdMatch && method === "DELETE") {
        const policyId = safeDecodePathParam(policyIdMatch[1], "policyId").trim();
        if (!policyId) {
          throw new HansonError("VALIDATION_ERROR", "Policy ID is required");
        }
        return revokePolicyByIdAudited(policyId);
      }

      if (pathname === "/api/policies" && method === "DELETE") {
        const policyIdParam = url.searchParams.get("id")?.trim();
        if (policyIdParam) {
          return revokePolicyByIdAudited(policyIdParam);
        }

        const rawBody = await readJsonBody(request, { allowEmpty: true });
        const inputCandidate =
          typeof rawBody === "object" && rawBody !== null && Object.keys(rawBody).length > 0
            ? rawBody
            : {
                clientId: url.searchParams.get("clientId") ?? "",
                profileId: url.searchParams.get("profileId") ?? "",
                origin: url.searchParams.get("origin") ?? "",
              };

        const parsed = parseInput(RevokePolicyInputSchema, inputCandidate);
        const revoked = store.revokePolicy(parsed.clientId, parsed.profileId, parsed.origin);
        if (!revoked) {
          throw new HansonError("POLICY_NOT_FOUND", "Matching active policy not found");
        }

        store.appendAudit({
          clientId: parsed.clientId,
          profileId: parsed.profileId,
          action: "admin.policy.revoke",
          origin: parsed.origin,
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonResponse({ revoked: true });
      }

      // --- Blocked Companion Origins ---
      if (pathname === "/api/blocked-origins" && method === "GET") {
        const clientId = url.searchParams.get("clientId")?.trim() || undefined;
        const profileId = url.searchParams.get("profileId")?.trim() || undefined;
        const includeTrackers = url.searchParams.get("includeTrackers") === "1";
        const blockedOrigins =
          browser.listBlockedOrigins?.({ clientId, profileId, includeTrackers }) ?? [];
        return jsonResponse({ blockedOrigins });
      }

      if (pathname === "/api/blocked-origins" && method === "DELETE") {
        const clientId = url.searchParams.get("clientId")?.trim() || undefined;
        const profileId = url.searchParams.get("profileId")?.trim() || undefined;
        const origin = url.searchParams.get("origin")?.trim() || undefined;
        browser.clearBlockedOrigins?.({ clientId, profileId, origin });
        return jsonResponse({ cleared: true });
      }

      // --- Approvals ---
      if (pathname === "/api/approvals" && method === "GET") {
        const statusParam = url.searchParams.get("status")?.trim();
        let status: ApprovalStatus | undefined;
        if (statusParam) {
          status = parseInput(ApprovalStatusSchema, statusParam);
        }
        const clientId = url.searchParams.get("clientId")?.trim() || undefined;
        const approvals = store.listApprovals({ status, clientId });
        return jsonResponse({ approvals });
      }

      // Lazy on-demand Review screenshot for a pending Ask approval (zero background capture).
      const approvalReviewShotMatch = /^\/api\/approvals\/([^/]+)\/review-screenshot$/.exec(pathname);
      if (approvalReviewShotMatch && method === "GET") {
        const approvalId = safeDecodePathParam(approvalReviewShotMatch[1], "approvalId").trim();
        if (!approvalId) {
          throw new HansonError("VALIDATION_ERROR", "Approval ID is required");
        }
        const existing = store.getApproval(approvalId);
        if (!existing) {
          throw new HansonError("APPROVAL_INVALID", `Approval "${approvalId}" not found`);
        }
        const expired = Number.isFinite(Date.parse(existing.expiresAt)) && Date.parse(existing.expiresAt) <= Date.now();
        if (existing.status !== "pending" || expired) {
          throw new HansonError(
            "APPROVAL_INVALID",
            "Review screenshot is only available for active pending approvals"
          );
        }
        if (!browser.captureApprovalReviewScreenshot) {
          throw new HansonError("BROWSER_UNAVAILABLE", "Review screenshot capture is unavailable");
        }
        const screenshot = await browser.captureApprovalReviewScreenshot(
          existing.clientId,
          existing.profileId,
          existing.origin,
          existing.id
        );
        store.appendAudit({
          clientId: existing.clientId,
          profileId: existing.profileId,
          action: "admin.approval.review_screenshot",
          origin: screenshot.origin,
          decision: "allow",
          reasonCode: "OK",
        });
        return jsonResponse({ ...screenshot, screenshot }, 200);
      }

      if (method === "POST" && (pathname === "/api/vaults/verify" || pathname === "/api/vaults/bitwarden")) {
        if (!options.refreshVaultHealth) {
          throw new HansonError("FORBIDDEN", "Vault health refresh is unavailable.");
        }
        if (pathname === "/api/vaults/bitwarden") {
          if (url.protocol !== "http:" || Number(url.port || "80") !== getPort() ||
              !isAllowedLoopbackHostHeader(url.host)) {
            throw new HansonError("FORBIDDEN", "Use the local Guest Console on the browser device.");
          }
          const current = () => !request.signal.aborted && !store.getSettings().paused &&
            !store.controls?.read().controls.vaults?.some(v => v.id.toLowerCase() === "bitwarden" && !v.enabled);
          if (!current() || !options.bitwardenSession) throw new HansonError("FORBIDDEN", "Bitwarden access is unavailable.");
          const input = parseInput(z.union([
            z.object({ prepare: z.literal(true) }).strict(),
            z.object({
              email: z.string().trim().email().max(254).refine(value => !value.startsWith("-")).optional(),
              password: z.string().min(1).max(2048).refine(value => !value.includes("\0")),
            }).strict(),
          ]), await readJsonBody(request));
          try {
            if (!current()) throw new Error();
            if ("prepare" in input) {
              const result = ensureVaultProviderConfig(homeDir, "bitwarden");
              if (!result.changed && !inspectVaultHealth(homeDir).some(row => row.id === "bitwarden" && row.configured)) {
                throw new Error();
              }
            } else await options.bitwardenSession(input, current);
          } catch {
            throw new HansonError("VALIDATION_ERROR", "Bitwarden did not confirm access. Check the CLI login and device keychain.");
          }
          store.appendAudit({ action: "admin.vault.bitwarden", decision: "allow", reasonCode: "OK" });
        }
        clearTakeoverVaultSearchCache();
        await options.refreshVaultHealth();
        return jsonResponse({ checked: true }, 200);
      }

      if (pathname === "/api/vaults/setup-ticket" && method === "POST") {
        if (url.protocol !== "http:" || Number(url.port || "80") !== getPort() ||
            !isAllowedLoopbackHostHeader(url.host) || !options.vaultSetupEnrollment ||
            getRelayStatus?.().state !== "connected") {
          throw new HansonError("FORBIDDEN", "Generate a setup code on the paired device while its Relay is connected.");
        }
        const input = parseInput(z.object({ purpose: setupPurpose }).strict(), await readJsonBody(request));
        return jsonResponse(await options.vaultSetupEnrollment.issue(input.purpose), 201);
      }

      if (pathname === "/api/vaults/keys" && method === "GET") {
        const keys = await listVaultKeyNamesForPortal(homeDir);
        return jsonResponse({ keys }, 200);
      }

      if (pathname === "/api/vaults/bindings" && method === "POST") {
        if (url.protocol !== "http:" || Number(url.port || "80") !== getPort() ||
            !isAllowedLoopbackHostHeader(url.host)) {
          throw new HansonError("FORBIDDEN", "Vault bindings must be configured from the local dashboard.");
        }
        const input = parseInput(z.object({
          profileId: SafeIdentifierSchema,
          origin: z.string().max(320),
          vault: z.string().max(120),
          key: z.string().max(128),
          kind: z.enum(["secret", "login"]).optional(),
          username: z.string().trim().min(1).max(160).optional(),
          label: z.string().trim().min(1).max(120).optional(),
        }).strict(), await readJsonBody(request));
        const assertEligible = () => {
          const profile = store.getProfile(input.profileId);
          if (!profile) throw new HansonError("PROFILE_NOT_FOUND", "Select an existing profile.");
          if (profile.isProtected) throw new HansonError("FORBIDDEN", "Bindings cannot be added to a protected profile.");
        };
        assertEligible();
        const result = await bindScopedInfisicalKey(homeDir, input, undefined, assertEligible);
        clearTakeoverVaultSearchCache();
        if (result.created) store.appendAudit({
          profileId: input.profileId,
          action: "admin.vault.binding.add",
          decision: "allow",
          reasonCode: "OK",
        });
        return jsonResponse(result, result.created ? 201 : 200);
      }

      if (pathname === "/api/vaults/infisical-scope" && method === "GET") {
        if (url.protocol !== "http:" || Number(url.port || "80") !== getPort() ||
            !isAllowedLoopbackHostHeader(url.host)) {
          throw new HansonError("FORBIDDEN", "Infisical scope metadata is only available from the local dashboard.");
        }
        return jsonResponse(readInfisicalScopeMetadata(homeDir), 200);
      }

      if (pathname === "/api/vaults/infisical-discover" && method === "POST") {
        if (url.protocol !== "http:" || Number(url.port || "80") !== getPort() ||
            !isAllowedLoopbackHostHeader(url.host)) {
          throw new HansonError("FORBIDDEN", "Infisical project discovery must run from the local dashboard.");
        }
        const input = parseInput(z.object({
          apiUrl: z.string().url().max(256).optional(),
          authMode: z.enum(["token", "universal_auth"]),
          token: z.string().max(4096).optional(),
          clientId: z.string().max(512).optional(),
          clientSecret: z.string().max(4096).optional(),
        }).strict(), await readJsonBody(request));
        const discovered = await discoverInfisicalProjects(input);
        return jsonResponse(discovered, 200);
      }

      if (pathname === "/api/vaults/infisical-cli-login" && method === "POST") {
        if (url.protocol !== "http:" || Number(url.port || "80") !== getPort() ||
            !isAllowedLoopbackHostHeader(url.host)) {
          throw new HansonError("FORBIDDEN", "Infisical CLI sign-in must be started from the local dashboard.");
        }
        const rawBody = await readJsonBody(request).catch(() => ({}));
        const input = parseInput(z.object({
          apiUrl: z.string().url().max(256).optional(),
        }).strict(), rawBody ?? {});
        const result = await startInfisicalCliBrowserLogin({ ...input, signal: options.loginSignal });
        store.appendAudit({
          action: "admin.vault.infisical_cli.login_start",
          decision: "allow",
          reasonCode: "OK",
        });
        return jsonResponse(result, 200);
      }

      if (pathname === "/api/vaults/infisical-cli" && method === "POST") {
        if (url.protocol !== "http:" || Number(url.port || "80") !== getPort() ||
            !isAllowedLoopbackHostHeader(url.host)) {
          throw new HansonError("FORBIDDEN", "Infisical CLI scope must be configured from the local dashboard.");
        }
        const input = parseInput(z.object({
          projectId: z.string().uuid(),
          environment: z.string().regex(/^[a-z0-9-]+$/).max(64),
          folder: z.string().startsWith("/").max(128).optional(),
        }).strict(), await readJsonBody(request));
        const result = configureInfisicalCliScope(homeDir, input);
        clearTakeoverVaultSearchCache();
        store.appendAudit({
          action: "admin.vault.infisical_cli.configure",
          decision: "allow",
          reasonCode: "OK",
        });
        return jsonResponse(result, 200);
      }

      if (pathname === "/api/vaults/infisical-api" && method === "POST") {
        if (url.protocol !== "http:" || Number(url.port || "80") !== getPort() ||
            !isAllowedLoopbackHostHeader(url.host)) {
          throw new HansonError("FORBIDDEN", "Infisical Direct API must be configured from the local dashboard.");
        }
        const input = parseInput(z.object({
          apiUrl: z.string().url().max(256).optional(),
          projectId: z.string().uuid(),
          environment: z.string().regex(/^[a-z0-9-]+$/).max(64),
          folder: z.string().startsWith("/").max(128).optional(),
          authMode: z.enum(["token", "universal_auth"]).default("token"),
          token: z.string().max(4096).optional(),
          clientId: z.string().max(512).optional(),
          clientSecret: z.string().max(4096).optional(),
        }).strict(), await readJsonBody(request));
        const result = configureInfisicalApiProvider(homeDir, input);
        clearTakeoverVaultSearchCache();
        store.appendAudit({
          action: "admin.vault.infisical_api.configure",
          decision: "allow",
          reasonCode: "OK",
        });
        return jsonResponse(result, 200);
      }

      if (pathname === "/api/challenges" && method === "GET") {
        const challenges = browser.listAuthChallenges?.() ?? [];
        return jsonResponse({ challenges }, 200);
      }

      const challengeRespondMatch = /^\/api\/challenges\/([^/]+)\/respond$/.exec(pathname);
      if (challengeRespondMatch && method === "POST") {
        const challengeId = safeDecodePathParam(challengeRespondMatch[1], "challengeId").trim();
        if (!challengeId) {
          throw new HansonError("VALIDATION_ERROR", "Challenge ID is required");
        }
        const body = (await readJsonBody(request)) as Record<string, unknown>;
        const result = await browser.respondAuthChallenge?.(challengeId, {
          action: typeof body.action === "string" ? body.action : (typeof body.decision === "string" ? body.decision : undefined),
          code: typeof body.code === "string" ? body.code : undefined,
          encryptedCode: typeof body.encryptedCode === "string" ? body.encryptedCode : undefined,
          rememberAccount: body.rememberAccount === true,
          accountHandle:
            typeof body.accountHandle === "string"
              ? body.accountHandle
              : typeof body.selectedId === "string"
                ? body.selectedId
                : undefined,
          accountHandles: Array.isArray(body.accountHandles)
            ? body.accountHandles.filter((x): x is string => typeof x === "string")
            : Array.isArray(body.selectedIds)
              ? body.selectedIds.filter((x): x is string => typeof x === "string")
              : undefined,
          secretHandle:
            typeof body.secretHandle === "string"
              ? body.secretHandle
              : typeof body.selectedId === "string"
                ? body.selectedId
                : undefined,
        });
        store.appendAudit({
          action: "admin.challenge.respond",
          decision: result?.ok ? "allow" : "deny",
          reasonCode: result?.status?.toUpperCase() ?? "CHALLENGE_NOT_FOUND",
        });
        if (result?.ok) notifyChange("challenge");
        const failStatus = !result || result.status === "not_found" ? 404 : 400;
        return jsonResponse(result ?? { ok: false, status: "not_found", challengeId }, result?.ok ? 200 : failStatus);
      }

      const challengeCancelMatch = /^\/api\/challenges\/([^/]+)\/cancel$/.exec(pathname);
      if (challengeCancelMatch && method === "POST") {
        const challengeId = safeDecodePathParam(challengeCancelMatch[1], "challengeId").trim();
        if (!challengeId) {
          throw new HansonError("VALIDATION_ERROR", "Challenge ID is required");
        }
        const canceled = browser.cancelAuthChallenge?.(challengeId) ?? false;
        store.appendAudit({
          action: "admin.challenge.cancel",
          decision: "allow",
          reasonCode: canceled ? "CHALLENGE_CANCELED" : "CHALLENGE_NOT_FOUND",
        });
        if (canceled) notifyChange("challenge");
        return jsonResponse({ canceled, challengeId }, 200);
      }

      const approvalDecisionMatch = /^\/api\/approvals\/([^/]+)\/(approve|deny|remember)$/.exec(pathname);
      if (approvalDecisionMatch && method === "POST") {
        const approvalId = safeDecodePathParam(approvalDecisionMatch[1], "approvalId").trim();
        const decisionAction = approvalDecisionMatch[2];
        if (!approvalId) {
          throw new HansonError("VALIDATION_ERROR", "Approval ID is required");
        }

        const existing = store.getApproval(approvalId);
        if (!existing) {
          throw new HansonError("APPROVAL_INVALID", `Approval "${approvalId}" not found`);
        }

        const nextStatus = decisionAction === "deny" ? "denied" : "approved";
        const updated = decisionAction==="remember" && store.rememberWorkflow ?
          store.rememberWorkflow(approvalId) : store.decideApproval(approvalId, nextStatus);

        store.appendAudit({
          clientId: updated.clientId,
          profileId: updated.profileId,
          action: `admin.approval.${decisionAction}`,
          origin: updated.origin,
          decision: nextStatus === "approved" ? "allow" : "deny",
          reasonCode: nextStatus.toUpperCase(),
        });
        notifyChange("approval");

        return jsonResponse({ approval: updated });
      }

      // --- Data & Privacy ---
      if (pathname === "/api/privacy/audit" && method === "GET") {
        const beforeTsRaw = url.searchParams.get("beforeTs")?.trim() ?? "";
        const beforeIdRaw = url.searchParams.get("beforeId")?.trim() ?? "";
        const decisionRaw = url.searchParams.get("decision")?.trim().toLowerCase() ?? "";
        const limitRaw = url.searchParams.get("limit");

        let limit = beforeTsRaw ? 50 : 100;
        if (limitRaw !== null && limitRaw.trim().length > 0) {
          const parsedLimit = Number(limitRaw);
          if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 500) {
            throw new HansonError("VALIDATION_ERROR", "limit must be an integer between 1 and 500");
          }
          limit = parsedLimit;
        }

        if (beforeIdRaw && !beforeTsRaw) {
          throw new HansonError("VALIDATION_ERROR", "beforeId requires beforeTs");
        }
        if (beforeTsRaw) {
          if (beforeTsRaw.length > 64 || !Number.isFinite(Date.parse(beforeTsRaw))) {
            throw new HansonError("VALIDATION_ERROR", "beforeTs must be a valid ISO timestamp");
          }
        }
        if (beforeIdRaw && beforeIdRaw.length > 128) {
          throw new HansonError("VALIDATION_ERROR", "beforeId is too long");
        }

        let decision: "all" | "allowed" | "pending" | "blocked" | undefined;
        if (decisionRaw) {
          if (
            decisionRaw !== "all" &&
            decisionRaw !== "allowed" &&
            decisionRaw !== "pending" &&
            decisionRaw !== "blocked"
          ) {
            throw new HansonError(
              "VALIDATION_ERROR",
              "decision must be one of all, allowed, pending, or blocked"
            );
          }
          decision = decisionRaw;
        }

        if (typeof store.listAuditPage === "function") {
          return jsonResponse(
            store.listAuditPage({
              limit,
              ...(beforeTsRaw ? { beforeTs: beforeTsRaw } : {}),
              ...(beforeIdRaw ? { beforeId: beforeIdRaw } : {}),
              ...(decision ? { decision } : {}),
            })
          );
        }

        const auditLogs = store.listAudit(limit);
        return jsonResponse({
          auditLogs,
          nextCursor: null,
          hasMore: false,
        });
      }

      if (pathname === "/api/privacy/settings" && method === "GET") {
        return jsonResponse({ settings: store.getSettings() });
      }

      if (pathname === "/api/privacy/settings" && method === "PATCH") {
        const rawBody = await readJsonBody(request);
        const parsed = parseInput(PrivacySettingsUpdateInputSchema, rawBody);

        if (parsed.telemetryEnabled !== undefined) {
          const updated = store.setTelemetryEnabled(parsed.telemetryEnabled);
          store.appendAudit({
            action: "admin.privacy.telemetry_update",
            decision: "allow",
            reasonCode: updated.telemetryEnabled ? "TELEMETRY_ENABLED" : "TELEMETRY_DISABLED",
          });
        }

        if (parsed.keepAwake !== undefined) {
          const updated = store.setKeepAwake(parsed.keepAwake);
          onKeepAwakeChange?.();
          store.appendAudit({
            action: "admin.privacy.keep_awake_update",
            decision: "allow",
            reasonCode: updated.keepAwake ? "KEEP_AWAKE_ENABLED" : "KEEP_AWAKE_DISABLED",
          });
        }

        return jsonResponse({ settings: store.getSettings() });
      }

      if (pathname === "/api/privacy/export" && method === "GET") {
        const exportData = store.exportPrivacyData(homeDir);
        store.appendAudit({
          action: "admin.privacy.export",
          decision: "allow",
          reasonCode: "OK",
        });

        const headers = baseSecurityHeaders({
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="hansonhub-privacy-export.json"',
          "Cache-Control": "no-store",
        });
        return new Response(JSON.stringify(exportData, null, 2), { status: 200, headers });
      }

      if (pathname === "/api/privacy/reset" && method === "POST") {
        const rawBody = await readJsonBody(request);
        parseInput(ResetGuestDataInputSchema, rawBody);

        return await lifecycleGate.runGlobal(async () => {
          // Confirm all profile browsers are stopped and wipe every profile directory before
          // resetting SQLite so an unconfirmed shutdown or locked directory fails with 500.
          const existingProfiles = store.listProfiles();
          const unmanagedIds = new Set(
            existingProfiles.filter((profile) => profile.unmanaged === true).map((p) => p.id)
          );
          const activeIds = await browser.listActiveProfileIds();
          const idsToStop = Array.from(
            new Set([
              ...activeIds.filter((id) => !unmanagedIds.has(id)),
              ...existingProfiles
                .filter((profile) => profile.unmanaged !== true)
                .map((profile) => profile.id),
            ])
          );
          await Promise.all(idsToStop.map((id) => ensureProfileBrowserStopped(browser, id)));
          await browser.detachAll().catch(() => {});

          for (const profile of existingProfiles) {
            // Never delete external userDataDir directories for unmanaged attached profiles.
            if (profile.unmanaged === true) {
              continue;
            }
            removeProfileUserDataDirSafe(profile.userDataDir, homeDir);
          }

          browser.clearBlockedOrigins?.();
          store.resetGuestData();
          clearVaultPluginRequests(homeDir);
          onKeepAwakeChange?.();
          return jsonResponse({ ok: true, reset: true });
        });
      }

      // --- 5-Level Deny-Wins Policy Cascade Rules ---
      if (pathname === "/api/policy-cascade" && method === "GET") {
        const activeOnly = url.searchParams.get("activeOnly") !== "false";
        return jsonResponse({ rules: store.listPolicyCascadeRules?.({ activeOnly }) ?? [] });
      }

      if (pathname === "/api/policy-cascade" && method === "POST") {
        const rawBody = await readJsonBody(request);
        const input = parseInput(UpsertPolicyCascadeRuleInputSchema, rawBody);
        const rule = store.upsertPolicyCascadeRule?.(input);
        if (!rule) {
          throw new HansonError("INTERNAL_ERROR", "Policy cascade store unavailable");
        }
        store.appendAudit({
          action: "admin.policy_cascade.upsert",
          origin: rule.origin,
          decision: "allow",
          reasonCode: `${rule.scopeLevel.toUpperCase()}_${rule.tier.toUpperCase()}`,
        });
        return jsonResponse({ rule }, 201);
      }

      const cascadeDeleteMatch = /^\/api\/policy-cascade\/([^/]+)$/.exec(pathname);
      if (cascadeDeleteMatch && method === "DELETE") {
        const ruleId = safeDecodePathParam(cascadeDeleteMatch[1], "policy cascade rule ID");
        const revoked = store.revokePolicyCascadeRule?.(ruleId) ?? false;
        if (!revoked) {
          throw new HansonError("POLICY_NOT_FOUND", `Policy cascade rule '${ruleId}' not found`);
        }
        store.appendAudit({
          action: "admin.policy_cascade.revoke",
          decision: "allow",
          reasonCode: "OK",
        });
        return jsonResponse({ revoked: true, id: ruleId });
      }

      // --- Out-of-Band `request_policy_change` Proposals ---
      if (pathname === "/api/policy-proposals" && method === "GET") {
        const status = ProposalStatusSchema.safeParse(url.searchParams.get("status"));
        const proposals = store.listPolicyChangeRequests?.(
          status.success ? { status: status.data } : undefined
        ) ?? [];
        return jsonResponse({ proposals });
      }

      if (pathname === "/api/policy-proposals" && method === "POST") {
        const rawBody = await readJsonBody(request);
        const bodyObj = (rawBody ?? {}) as Record<string, unknown>;
        const clientId = typeof bodyObj.clientId === "string" ? bodyObj.clientId.trim() : "";
        if (!clientId) {
          throw new HansonError("VALIDATION_ERROR", "clientId is required");
        }
        const input = parseInput(RequestPolicyChangeInputSchema, bodyObj);
        const proposal = store.createPolicyChangeRequest?.({
          clientId,
          profileId: input.profileId,
          origin: input.origin,
          actionCategory: input.actionCategory ?? null,
          requestedTier: input.requestedTier,
          reason: input.reason,
          ttlSeconds: input.ttlSeconds,
        });
        if (!proposal) {
          throw new HansonError("INTERNAL_ERROR", "Policy proposal store unavailable");
        }
        notifyChange("policy_proposal");
        return jsonResponse({ proposal }, 201);
      }

      const proposalDecisionMatch = /^\/api\/policy-proposals\/([^/]+)\/(approve|deny)$/.exec(
        pathname
      );
      if (proposalDecisionMatch && method === "POST") {
        const proposalId = safeDecodePathParam(proposalDecisionMatch[1], "policy proposal ID");
        const decision = proposalDecisionMatch[2] === "approve" ? "approved" : "denied";
        const rawBody = await readJsonBody(request, { allowEmpty: true });
        const parsedBody = parseInput(PolicyProposalDecisionInputSchema, rawBody);
        const proposal = store.decidePolicyChangeRequest?.(
          proposalId,
          decision,
          parsedBody.grantedTier
        );
        if (!proposal) {
          throw new HansonError("INTERNAL_ERROR", "Policy proposal store unavailable");
        }
        store.appendAudit({
          clientId: proposal.clientId,
          profileId: proposal.profileId,
          origin: proposal.origin,
          action: `admin.policy_proposal.${decision}`,
          decision: decision === "approved" ? "allow" : "deny",
          reasonCode: decision === "approved" ? "PROPOSAL_APPROVED" : "PROPOSAL_DENIED",
        });
        notifyChange("policy_proposal");
        return jsonResponse({ proposal });
      }

      // These transient local plugin decisions are never copied to Cloud or passed through Relay.
      if (pathname === "/api/vaults/plugin-proposals" && method === "GET") {
        return jsonResponse({ proposals: listVaultPluginProposals(homeDir,
          (scope) => allowedVaultPluginScope(store, vaultPluginPolicy, scope)) });
      }
      const vaultPluginDecision = /^\/api\/vaults\/plugin-proposals\/([^/]+)\/(approve|deny)$/.exec(pathname);
      if (vaultPluginDecision && method === "POST") {
        const id = parseInput(VaultPluginIdSchema, safeDecodePathParam(vaultPluginDecision[1], "adapter request"));
        const approve = vaultPluginDecision[2] === "approve";
        const proposal = decideVaultPluginProposal(homeDir, id, approve,
          (scope) => allowedVaultPluginScope(store, vaultPluginPolicy, scope));
        store.appendAudit({ clientId: proposal.clientId, profileId: proposal.profileId,
          origin: proposal.origin, action: "admin.vault_plugin.decision",
          decision: approve ? "allow" : "deny", reasonCode: approve ? "LOCAL_ADAPTER_APPROVED" : "LOCAL_ADAPTER_DENIED" });
        notifyChange("vault_plugin");
        return jsonResponse({ ok: true });
      }

      // --- Out-of-Band `request_setting_change` Proposals ---
      if (pathname === "/api/setting-proposals" && method === "GET") {
        const status = ProposalStatusSchema.safeParse(url.searchParams.get("status"));
        const proposals = store.listSettingChangeRequests?.(
          status.success ? { status: status.data } : undefined
        ) ?? [];
        return jsonResponse({ proposals });
      }

      if (pathname === "/api/setting-proposals" && method === "POST") {
        const rawBody = await readJsonBody(request);
        const bodyObj = (rawBody ?? {}) as Record<string, unknown>;
        const clientId = typeof bodyObj.clientId === "string" ? bodyObj.clientId.trim() : "";
        if (!clientId) {
          throw new HansonError("VALIDATION_ERROR", "clientId is required");
        }
        const input = parseInput(RequestSettingChangeInputSchema, bodyObj);
        const proposal = store.createSettingChangeRequest?.({
          clientId,
          setting: input.setting,
          profileId: input.profileId ?? null,
          requestedValue: input.requestedValue,
          reason: input.reason,
          ttlSeconds: input.ttlSeconds,
        });
        if (!proposal) {
          throw new HansonError("INTERNAL_ERROR", "Setting proposal store unavailable");
        }
        notifyChange("setting_proposal");
        return jsonResponse({ proposal }, 201);
      }

      const settingDecisionMatch = /^\/api\/setting-proposals\/([^/]+)\/(approve|deny)$/.exec(
        pathname
      );
      if (settingDecisionMatch && method === "POST") {
        const proposalId = safeDecodePathParam(settingDecisionMatch[1], "setting proposal ID");
        const decision = settingDecisionMatch[2] === "approve" ? "approved" : "denied";
        const proposal = store.decideSettingChangeRequest?.(proposalId, decision);
        if (!proposal) {
          throw new HansonError("INTERNAL_ERROR", "Setting proposal store unavailable");
        }
        if (proposal.setting === "keepAwake" && decision === "approved") {
          onKeepAwakeChange?.();
        }
        store.appendAudit({
          clientId: proposal.clientId,
          profileId: proposal.profileId,
          origin: null,
          action: `admin.setting_proposal.${decision}`,
          decision: decision === "approved" ? "allow" : "deny",
          reasonCode: decision === "approved" ? "SETTING_PROPOSAL_APPROVED" : "SETTING_PROPOSAL_DENIED",
        });
        notifyChange("setting_proposal");
        return jsonResponse({ proposal });
      }

      // --- Explicit Operator Daemon Update (Local Guest Dashboard only) ---
      if (pathname === "/api/daemon/update" && method === "POST") {
        if (url.protocol !== "http:" || Number(url.port || "80") !== getPort() ||
            !isAllowedLoopbackHostHeader(url.host)) {
          throw new HansonError("FORBIDDEN", "Daemon updates must be triggered from the local dashboard.");
        }
        if (!triggerDaemonUpdate) {
          return jsonResponse({
            ok: false,
            status: "unsupported",
            currentVersion: version,
            latestVersion: null,
            installSource: "unknown",
            updateCommand: "hansonhub update",
            message: "Run hansonhub update in your terminal to upgrade.",
            restarting: false,
          });
        }
        const result = await triggerDaemonUpdate();
        return jsonResponse(result);
      }

      // --- Graceful Daemon Stop (preserves detached Chromium sessions by default) ---
      if (pathname === "/api/daemon/stop" && method === "POST") {
        const rawBody = await readJsonBody(request, { allowEmpty: true });
        const stopBrowsers =
          typeof rawBody === "object" &&
          rawBody !== null &&
          "stopBrowsers" in rawBody &&
          (rawBody as { stopBrowsers?: unknown }).stopBrowsers === true;

        store.appendAudit({
          action: "admin.daemon.stop",
          decision: "allow",
          reasonCode: stopBrowsers ? "STOP_WITH_BROWSERS" : "GRACEFUL_STOP",
        });

        // Flush the HTTP response before shutting down the Bun server so callers receive 200 OK.
        setTimeout(() => {
          void onRequestStop({ stopBrowsers });
        }, 25);

        return jsonResponse({
          stopping: true,
          browsersPreserved: !stopBrowsers,
        });
      }

      return jsonResponse(
        { error: { code: "VALIDATION_ERROR", message: `Unknown API route: ${method} ${pathname}` } },
        404
      );
    } catch (err) {
      if (err instanceof HansonError) {
        if (err.code === "SESSION_EXPIRED") {
          return jsonResponse({ error: { code: err.code, message: err.message } }, 410);
        }
        const reasonCode = typeof err.details?.reasonCode === "string" ? err.details.reasonCode : undefined;
        if (
          reasonCode === "WATCH_MODE_READ_ONLY" ||
          reasonCode === "TAKEOVER_ACTIVE" ||
          reasonCode === "PENDING_RECOVERY_REQUIRES_CONFIRM"
        ) {
          return jsonResponse(
            { error: { code: reasonCode, message: err.message, details: err.details } },
            409,
          );
        }
        if (reasonCode === "NODES_PAUSED") {
          return jsonResponse(
            { error: { code: "NODES_PAUSED", message: err.message, details: err.details } },
            503,
          );
        }
        if (reasonCode === "PROFILE_PROTECTED") {
          return jsonResponse(
            { error: { code: "PROFILE_PROTECTED", message: err.message, details: err.details } },
            403,
          );
        }
      }
      return errorResponse(err);
    }
  };

  return {
    handleRequest,
    isAdminAuthorized,
  };
}

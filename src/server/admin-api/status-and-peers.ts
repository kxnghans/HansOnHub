import os from "node:os";
import { z } from "zod";
import { providerIssues } from "@hansonhub/contracts/provider-issues";
import { inspectPaymentHealth, inspectVaultHealth } from "../../browser/credential-provider";
import { allowedVaultPluginScope, listVaultPluginProposals } from "../../browser/vault-plugin-proposals";
import { controlsSchema } from "../../contracts/controls";
import {
  HansonError,
  PauseNodesInputSchema,
  SafeIdentifierSchema,
  buildOnboardingConfig,
  createDisabledRelayStatus,
  type DaemonStatusResponse,
  type DetectedPaymentSummary,
  type DetectedVaultSummary,
  type OnboardingConfigResponse,
} from "../../contracts/index.ts";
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
} from "../../core/config-store";
import { jsonResponse, readJsonBody } from "../http.ts";
import {
  classifyPeerTransportRoute,
  invalidatePeerProbeCache,
  PEER_PROBE_HEADER,
  probeLocalPeerNodes,
} from "../peer-probe";
import { listVisibleSkills, readVisibleSkill } from "../skills-registry";
import {
  isLocalLoopbackRequest,
  parseInput,
  safeDecodePathParam,
  type AdminRouteContext,
  type AdminStatusHelpers,
} from "./shared.ts";

const SKILL_PREVIEW_MAX_CHARS = 16_384;

const UpsertLocalPeerInputSchema = z.object({
  id: SafeIdentifierSchema.optional(),
  name: z.string().trim().min(1).max(80),
  url: z.string().trim().min(1).max(512),
  transport: z.enum(["tailscale", "tunnel", "lan"]).optional(),
  adminToken: z.string().trim().min(8).max(512).optional(),
});

const HubControlsPatchSchema = z
  .strictObject({
    agentAutoApprove: z.boolean().optional(),
    agentAutoApproveExpiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
    headlessMode: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0);

const NodeOrderInputSchema = z.object({
  nodeIds: z.array(z.string().trim().min(1).max(80)).min(1).max(32),
});

const ControlsPutSchema = z.object({
  revision: z.number().int(),
  controls: controlsSchema,
});

export function createAdminStatusHelpers(ctx: AdminRouteContext): AdminStatusHelpers {
  const {
    options,
    homeDir,
    version,
    getHost,
    getPort,
    getStartedAt,
    store,
    browser,
    cachedLoginSite,
  } = ctx;
  const {
    getRelayStatus,
    getVaultHealth,
    getPaymentHealth,
    getCloudSyncStatus,
    getKeepAwakeStatus,
    getUpdateStatus,
  } = options;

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
          fallback:
            !!profile.browserKind &&
            profile.browserKind !== "playwright-chromium" &&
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
      }),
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
    const uptimeSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000));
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
    const detectedPayments: DetectedPaymentSummary[] =
      getPaymentHealth?.() ?? inspectPaymentHealth(homeDir);
    const { loginServiceState } = await import("../../cli/service");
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
      issues: providerIssues(
        detectedVaults,
        providerControls?.vaults,
        detectedPayments,
        providerControls?.payments,
      ),
      update: getUpdateStatus?.() ?? null,
      onboarding: buildOnboardingConfig({ host, port }),
    };
    return status;
  };

  return { buildEnrichedProfiles, buildStatusPayload };
}

export async function handleStatusAndPeersRoutes(
  ctx: AdminRouteContext,
  statusHelpers: AdminStatusHelpers,
  request: Request,
  url: URL,
  method: string,
  pathname: string,
): Promise<Response | null> {
  const { homeDir, version, getPort, store, browser, eventBus, vaultPluginPolicy, options } = ctx;
  const { onPauseChange, triggerDaemonUpdate, onRequestStop } = options;

  // --- Aggregate Local Portal Snapshot (1 loopback call, single runtime probe pass) ---
  if (pathname === "/api/snapshot" && method === "GET") {
    const enrichedProfiles = await statusHelpers.buildEnrichedProfiles();
    const activeProfileIds = enrichedProfiles.filter((p) => p.browserRunning).map((p) => p.id);
    const status = await statusHelpers.buildStatusPayload({
      precomputedActiveProfileIds: activeProfileIds,
    });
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
      vaultPluginProposals: listVaultPluginProposals(homeDir, (scope) =>
        allowedVaultPluginScope(store, vaultPluginPolicy, scope),
      ),
    });
  }

  // --- Daemon Status & Onboarding ---
  if (pathname === "/api/status" && method === "GET") {
    const skipPeers =
      url.searchParams.get("includePeers") === "0" || request.headers.get(PEER_PROBE_HEADER) === "1";
    const status = await statusHelpers.buildStatusPayload({ skipPeers });
    return jsonResponse(status);
  }

  // --- Read-Only Skills & Playbooks Catalog ---
  if (pathname === "/api/skills" && method === "GET") {
    const localConfig = readLocalConfig(homeDir);
    const scope = {
      homeDir,
      version,
      nodeId: localConfig.relayNodeId ?? null,
      visibleProfileIds: store.listProfiles().map((p) => p.id),
      grantedOrigins: store.listPolicies({ activeOnly: true }).map((p) => p.origin),
    };
    const skills = listVisibleSkills(scope).map((summary) => {
      try {
        const doc = readVisibleSkill(scope, { name: summary.name });
        const content =
          doc.content.length > SKILL_PREVIEW_MAX_CHARS
            ? `${doc.content.slice(0, SKILL_PREVIEW_MAX_CHARS)}\n…`
            : doc.content;
        return { ...summary, content };
      } catch {
        return summary;
      }
    });
    return jsonResponse({ skills });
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
    const routeKind = classifyPeerTransportRoute(cleanUrl);
    const inferredTransport =
      parsed.transport ??
      (routeKind === "direct_tailscale"
        ? "tailscale"
        : routeKind === "direct_lan"
          ? "lan"
          : new URL(cleanUrl).protocol === "http:"
            ? "lan"
            : "tunnel");
    const keychain = resolveKeychainBackend(homeDir);
    const existingPeers = listLocalPeerNodes(homeDir);
    const existingForId = parsed.id
      ? existingPeers.find((entry) => entry.id === parsed.id)
      : undefined;
    if (existingForId && existingForId.url !== cleanUrl && !parsed.adminToken) {
      const hadCredential = Boolean(
        keychain.getSecret(peerAdminTokenKey(existingForId.id, existingForId.url)) ??
          keychain.getSecret(peerAdminTokenKey(existingForId.id)),
      );
      if (hadCredential) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Peer URL changed; provide a new adminToken for the replacement endpoint or remove and re-add the peer.",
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
    const parsed = parseInput(NodeOrderInputSchema, rawBody);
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
      const { revision, controls } = parseInput(ControlsPutSchema, await readJsonBody(request));
      const saved = store.controls.save(revision, controls);
      for (const comp of saved.controls.companions ?? []) {
        browser.clearBlockedOrigins?.({
          clientId: comp.clientId,
          profileId: comp.profileId,
          origin: comp.origin,
        });
      }
      return jsonResponse(saved);
    }
  }

  if (pathname === "/api/hub-controls" && (method === "GET" || method === "PATCH")) {
    if (method === "PATCH") {
      const patch = parseInput(HubControlsPatchSchema, await readJsonBody(request));
      const controls = store.getSettings();
      if (patch.agentAutoApprove !== undefined || patch.agentAutoApproveExpiresAt !== undefined) {
        if (!store.setAgentControls) {
          throw new HansonError("INTERNAL_ERROR", "Hub controls unavailable");
        }
        const nextEnabled = patch.agentAutoApprove ?? controls.agentAutoApprove ?? false;
        if (nextEnabled && controls.paused) {
          throw new HansonError("FORBIDDEN", "Resume the hub before allowing agents to add sites");
        }
        store.setAgentControls(
          nextEnabled,
          patch.agentAutoApproveExpiresAt === undefined
            ? (controls.agentAutoApproveExpiresAt ?? null)
            : patch.agentAutoApproveExpiresAt,
        );
      }
      if (patch.headlessMode !== undefined) {
        if (!store.setHeadlessMode) {
          throw new HansonError("INTERNAL_ERROR", "Hub controls unavailable");
        }
        store.setHeadlessMode(patch.headlessMode);
      }
      store.appendAudit({
        action: "admin.hub_controls.update",
        decision: "allow",
        reasonCode: "OK",
      });
    }
    const controls = store.getSettings();
    return jsonResponse({
      agentAutoApprove: controls.agentAutoApprove ?? false,
      agentAutoApproveExpiresAt: controls.agentAutoApproveExpiresAt ?? null,
      headlessMode: controls.headlessMode !== false,
    });
  }

  // --- Explicit Operator Daemon Update (Local Guest Dashboard only) ---
  if (pathname === "/api/daemon/update" && method === "POST") {
    if (!isLocalLoopbackRequest(url, getPort())) {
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

  return null;
}

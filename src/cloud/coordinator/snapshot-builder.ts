import { createHash } from "node:crypto";
import type { CloudRemotePolicy } from "../../contracts/cloud";
import type { IBrowserRuntime, IStateStore } from "../../contracts/interfaces";
import type {
  BlockedOriginSummary,
  DetectedPaymentSummary,
  DetectedVaultSummary,
} from "../../contracts/types";
import { inspectPaymentHealth, inspectVaultHealth } from "../../browser/credential-provider";
import { isWithinCloudHistoryRetention, type RawControlPlaneSnapshotInput } from "../sanitizer";
import { policyKey } from "./types";

export interface SnapshotBuilderContext {
  store: IStateStore;
  browser: IBrowserRuntime;
  nodeName: string;
  platform: string;
  daemonVersion: string;
  homeDir?: string;
  isRelayConnected?: () => boolean;
  getBlockedOrigins?: () => BlockedOriginSummary[];
  getVaultHealth?: () => readonly DetectedVaultSummary[];
  getPaymentHealth?: () => readonly DetectedPaymentSummary[];
}

export async function buildRawSnapshot(
  ctx: SnapshotBuilderContext,
  nodeId: string,
  grants: ReadonlyMap<string, CloudRemotePolicy>,
  nowMs = Date.now()
): Promise<RawControlPlaneSnapshotInput> {
  const activeIds = new Set(await ctx.browser.listActiveProfileIds());
  const nowIso = new Date(nowMs).toISOString();

  const profiles = ctx.store.listProfiles().map((profile) => {
    const recovery = ctx.store.recovery?.state(profile.id);
    const isRunning = activeIds.has(profile.id);
    // Do not keep broadcasting needs_reauth on every heartbeat for a stopped browser with no pending write.
    const hasLiveReauth = isRunning && Boolean(recovery?.paused);
    return {
      profileId: profile.id,
      displayName: profile.name,
      healthStatus: hasLiveReauth
        ? ("needs_reauth" as const)
        : isRunning
          ? ("unknown" as const)
          : ("browser_stopped" as const),
      lastHealthCheckAt: nowIso,
      autoLaunch: profile.autoLaunch === true,
      stagingEnabled: profile.stagingEnabled === true,
      isProtected: profile.isProtected === true,
      browserRunning: isRunning,
      browserKind: isRunning
        ? ctx.browser.getAttachedBrowserKind?.(profile.id) ?? profile.browserKind
        : undefined,
      streamMode: ctx.browser.getTakeoverStreamMode?.(profile.id) ?? null,
      runtimeState: ctx.browser.getProfileRuntimeState?.(profile.id),
    };
  });

  const blockedOrigins = ctx.getBlockedOrigins
    ? ctx.getBlockedOrigins()
    : (ctx.browser.listBlockedOrigins?.() ?? []);

  const approvals = ctx.store
    .listApprovals()
    .filter((approval) => isWithinCloudHistoryRetention(approval, { nowMs }));

  let detectedVaults: readonly DetectedVaultSummary[] | undefined;
  let detectedPayments: readonly DetectedPaymentSummary[] | undefined;
  try {
    detectedVaults =
      ctx.getVaultHealth?.() ?? (ctx.homeDir ? inspectVaultHealth(ctx.homeDir) : undefined);
  } catch {
    detectedVaults = undefined;
  }
  try {
    detectedPayments =
      ctx.getPaymentHealth?.() ?? (ctx.homeDir ? inspectPaymentHealth(ctx.homeDir) : undefined);
  } catch {
    detectedPayments = undefined;
  }

  return {
    nodeId,
    nodeName: ctx.nodeName,
    platform: ctx.platform,
    daemonVersion: ctx.daemonVersion,
    status: ctx.isRelayConnected?.() === false ? "offline" : "online",
    syncedAt: nowIso,
    profiles,
    policies: ctx.store
      .listPolicies({ activeOnly: false })
      .filter((row) => !grants.has(policyKey(row))),
    approvals,
    auditEvents: ctx.store.listAudit(100),
    ...(blockedOrigins.length > 0 ? { blockedOrigins } : {}),
    ...(detectedVaults !== undefined ? { detectedVaults } : {}),
    ...(detectedPayments !== undefined ? { detectedPayments } : {}),
  };
}

export function computeMetadataHash(
  snapshot: RawControlPlaneSnapshotInput,
  localClients: unknown,
  policyProposals: unknown,
  settingProposals: unknown
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        nodeId: snapshot.nodeId,
        nodeName: snapshot.nodeName,
        platform: snapshot.platform,
        daemonVersion: snapshot.daemonVersion,
        status: snapshot.status,
        profiles: (snapshot.profiles ?? []).map(({ lastHealthCheckAt: _ts, ...rest }) => rest),
        policies: snapshot.policies,
        approvals: snapshot.approvals,
        auditEvents: snapshot.auditEvents,
        blockedOrigins: snapshot.blockedOrigins ?? [],
        detectedVaults: snapshot.detectedVaults ?? [],
        detectedPayments: snapshot.detectedPayments ?? [],
        clients: localClients,
        policyProposals,
        settingProposals,
      })
    )
    .digest("hex");
}

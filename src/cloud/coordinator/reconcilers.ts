import type {
  CloudApprovalDecision,
  CloudCascadeRule,
  CloudPolicyProposalDecision,
  CloudRemoteClient,
  CloudRemotePolicy,
  CloudRemoteProfileControl,
  CloudSettingProposalDecision,
} from "../../contracts/cloud";
import type { Controls } from "../../contracts/controls";
import type { IBrowserRuntime, IStateStore } from "../../contracts/interfaces";
import { SafeIdentifierSchema } from "../../contracts/schemas";
import { policyKey } from "./types";

/**
 * Reconcile unexpired remote approval decisions matching exact local pending bindings.
 */
export function reconcileApprovalDecisions(
  store: IStateStore,
  decisions: readonly CloudApprovalDecision[]
): number {
  let applied = 0;
  for (const decision of decisions) {
    const local = store.getApproval(decision.id);
    if (!local || local.status !== "pending") {
      continue;
    }
    // Verify exact local binding before applying a remote decision.
    if (
      local.clientId !== decision.clientId ||
      local.profileId !== decision.profileId ||
      local.origin !== decision.origin
    ) {
      continue;
    }

    try {
      store.decideApproval(decision.id, decision.status);
      store.appendAudit({
        clientId: local.clientId,
        profileId: local.profileId,
        origin: local.origin,
        action: "cloud.approval.reconcile",
        decision: decision.status === "approved" ? "allow" : "deny",
        reasonCode: "CLOUD_DECISION",
      });
      applied += 1;
    } catch {
      // Local approval may have expired or been decided concurrently; ignore safely.
    }
  }
  return applied;
}

/**
 * Reconcile out-of-band cloud policy proposal decisions before pushing local pending/expired proposals.
 */
export function reconcilePolicyProposalDecisions(
  store: IStateStore,
  proposalDecisions: readonly CloudPolicyProposalDecision[]
): number {
  if (!store.listPolicyChangeRequests || !store.decidePolicyChangeRequest) {
    return 0;
  }
  let applied = 0;
  const pendingById = new Map(
    store.listPolicyChangeRequests({ status: "pending" }).map((item) => [item.id, item])
  );
  for (const proposalDecision of proposalDecisions) {
    const localProposal = pendingById.get(proposalDecision.id);
    if (!localProposal) {
      continue;
    }
    if (
      localProposal.clientId !== proposalDecision.clientId ||
      localProposal.profileId !== proposalDecision.profileId ||
      localProposal.actionCategory !== (proposalDecision.actionCategory ?? null) ||
      localProposal.requestedTier !== proposalDecision.requestedTier ||
      localProposal.origin !== proposalDecision.origin
    ) {
      continue;
    }
    try {
      store.decidePolicyChangeRequest(
        proposalDecision.id,
        proposalDecision.status,
        proposalDecision.decidedTier ?? undefined
      );
      store.appendAudit({
        clientId: localProposal.clientId,
        profileId: localProposal.profileId,
        origin: localProposal.origin,
        action: "cloud.policy_proposal.reconcile",
        decision: proposalDecision.status === "approved" ? "allow" : "deny",
        reasonCode: "CLOUD_PROPOSAL_DECIDED",
      });
      applied += 1;
    } catch {
      // Proposal may have expired or been decided concurrently; ignore safely.
    }
  }
  return applied;
}

/**
 * Reconcile out-of-band cloud setting proposal decisions before pushing local pending/expired proposals.
 */
export async function reconcileSettingProposalDecisions(
  store: IStateStore,
  settingProposalDecisions: readonly CloudSettingProposalDecision[],
  onKeepAwakeApproved: (value: boolean) => void | Promise<void>
): Promise<number> {
  if (!store.listSettingChangeRequests || !store.decideSettingChangeRequest) {
    return 0;
  }
  let applied = 0;
  const pendingSettingsById = new Map(
    store.listSettingChangeRequests({ status: "pending" }).map((item) => [item.id, item])
  );
  for (const settingDecision of settingProposalDecisions) {
    const localSettingProposal = pendingSettingsById.get(settingDecision.id);
    if (!localSettingProposal) {
      continue;
    }
    if (
      localSettingProposal.clientId !== settingDecision.clientId ||
      localSettingProposal.setting !== settingDecision.setting ||
      (localSettingProposal.profileId ?? null) !== (settingDecision.profileId ?? null) ||
      localSettingProposal.requestedValue !== settingDecision.requestedValue
    ) {
      continue;
    }
    try {
      store.decideSettingChangeRequest(settingDecision.id, settingDecision.status);
      if (settingDecision.status === "approved" && localSettingProposal.setting === "keepAwake") {
        await onKeepAwakeApproved(localSettingProposal.requestedValue);
      }
      store.appendAudit({
        clientId: localSettingProposal.clientId,
        profileId: localSettingProposal.profileId,
        origin: null,
        action: "cloud.setting_proposal.reconcile",
        decision: settingDecision.status === "approved" ? "allow" : "deny",
        reasonCode: "CLOUD_SETTING_PROPOSAL_DECIDED",
      });
      applied += 1;
    } catch {
      // Setting proposal may have expired or been decided concurrently; ignore safely.
    }
  }
  return applied;
}

/**
 * Apply scoped cloud desired controls while preserving local non-hub layers on first sync
 * against an empty payload, never replenishing spent site grants on lost-ACK redelivery,
 * and preserving local-only vault & payment provider toggles when omitted.
 */
export function applyDesiredControls(
  store: IStateStore,
  desired: { controls: Controls; revision: number; applied: number }
): void {
  if (!store.controls || desired.revision === desired.applied) {
    return;
  }
  const { revision, controls } = store.controls.read();
  // Defense-in-depth: if this node has never acknowledged a cloud desired_controls snapshot
  // (`applied === 0`) and the incoming payload has empty non-hub layers while local controls
  // already contain Device/Profile/Site/Client rules, preserve those local restrictions and
  // apply only the cloud Global Hub layer.
  const remoteNonHubEmpty =
    Object.keys(desired.controls.node ?? {}).length === 0 &&
    Object.keys(desired.controls.profiles ?? {}).length === 0 &&
    Object.keys(desired.controls.sites ?? {}).length === 0 &&
    Object.keys(desired.controls.clients ?? {}).length === 0 &&
    (desired.controls.advanced?.length ?? 0) === 0 &&
    (desired.controls.grants?.length ?? 0) === 0;
  const localHasNonHub =
    Object.keys(controls.node ?? {}).length > 0 ||
    Object.keys(controls.profiles ?? {}).length > 0 ||
    Object.keys(controls.sites ?? {}).length > 0 ||
    Object.keys(controls.clients ?? {}).length > 0 ||
    (controls.advanced?.length ?? 0) > 0 ||
    (controls.grants?.length ?? 0) > 0;
  if (desired.applied === 0 && remoteNonHubEmpty && localHasNonHub) {
    store.controls.save(revision, {
      ...controls,
      hub: desired.controls.hub,
    });
  } else {
    // Re-delivery after a lost ACK must never replenish spent site grants.
    const grants = desired.controls.grants.map((g) => {
      const prior = controls.grants.find(
        (p) => p.clientId === g.clientId && p.profileId === g.profileId && p.until === g.until
      );
      return prior ? { ...g, remaining: Math.min(g.remaining, prior.remaining) } : g;
    });
    // Preserve local-only vault & payment provider toggles when Cloud desired_controls omits them
    // (AccountView only exposes local toggles in Local mode, so remote saves should never wipe them).
    const vaults = desired.controls.vaults !== undefined ? desired.controls.vaults : controls.vaults;
    const payments =
      desired.controls.payments !== undefined ? desired.controls.payments : controls.payments;
    store.controls.save(revision, {
      ...desired.controls,
      ...(vaults !== undefined ? { vaults } : {}),
      ...(payments !== undefined ? { payments } : {}),
      grants,
    });
  }
}

/**
 * Apply hub-only controls layer when full desired controls are absent.
 */
export function applyHubOnlyControls(
  store: IStateStore,
  hubOnlyState: { hub: Controls["hub"]; revision: number }
): void {
  if (!store.controls) {
    return;
  }
  const { revision, controls } = store.controls.read();
  if (JSON.stringify(controls.hub) !== JSON.stringify(hubOnlyState.hub)) {
    store.controls.save(revision, {
      ...controls,
      hub: hubOnlyState.hub,
    });
  }
}

/**
 * Reconcile cloud-managed browser profile display names onto existing local profiles
 * unconditionally, even when scoped `controlState` governs runtime/permission controls,
 * while respecting monotonic timestamps so an older cloud name never overwrites a newer local rename.
 */
export function reconcileRemoteProfileNames(
  store: IStateStore,
  controls: readonly CloudRemoteProfileControl[]
): number {
  let applied = 0;
  for (const remote of controls) {
    const local = store.getProfile(remote.profileId);
    if (!local) {
      continue;
    }
    const nextName =
      typeof remote.displayName === "string" && remote.displayName.trim().length > 0
        ? remote.displayName.trim()
        : local.name;
    if (local.name === nextName) {
      continue;
    }
    const remoteTs = remote.updatedAt ? Date.parse(remote.updatedAt) : Number.NaN;
    const localTs = local.updatedAt ? Date.parse(local.updatedAt) : Number.NaN;
    if (!Number.isFinite(remoteTs) || (Number.isFinite(localTs) && remoteTs <= localTs)) {
      continue;
    }
    try {
      store.updateProfile(local.id, { name: nextName });
      store.appendAudit({
        profileId: local.id,
        action: "cloud.profile_name.reconcile",
        decision: "allow",
        reasonCode: "CLOUD_PROFILE_NAME_SYNCED",
      });
      applied += 1;
    } catch {
      // Ignore concurrent profile updates or removals safely.
    }
  }
  return applied;
}

/**
 * Reconcile cloud-managed browser profile control flags (`auto_launch` / `staging_enabled`)
 * onto existing local profiles without modifying local-only profile fields.
 */
export function reconcileRemoteProfileControls(
  store: IStateStore,
  controls: readonly CloudRemoteProfileControl[]
): number {
  let applied = 0;
  for (const remote of controls) {
    const local = store.getProfile(remote.profileId);
    if (!local) {
      continue;
    }
    // Never enable automated launch or file staging on protected profiles via remote Hub defaults (HC-19).
    if (local.isProtected === true && (remote.autoLaunch || remote.stagingEnabled)) {
      continue;
    }
    const remoteTs = remote.updatedAt ? Date.parse(remote.updatedAt) : Number.NaN;
    const localTs = local.updatedAt ? Date.parse(local.updatedAt) : Number.NaN;
    const nextName =
      typeof remote.displayName === "string" &&
      remote.displayName.trim().length > 0 &&
      Number.isFinite(remoteTs) &&
      (!Number.isFinite(localTs) || remoteTs > localTs)
        ? remote.displayName.trim()
        : local.name;
    const alreadyMatches =
      (local.autoLaunch === true) === remote.autoLaunch &&
      (local.stagingEnabled === true) === remote.stagingEnabled &&
      local.name === nextName;
    if (alreadyMatches) {
      continue;
    }
    try {
      store.updateProfile(local.id, {
        ...(local.name !== nextName ? { name: nextName } : {}),
        autoLaunch: remote.autoLaunch,
        stagingEnabled: remote.stagingEnabled,
      });
      store.appendAudit({
        profileId: local.id,
        action: "cloud.profile_controls.reconcile",
        decision: "allow",
        reasonCode: "CLOUD_PROFILE_CONTROLS_SYNCED",
      });
      applied += 1;
    } catch {
      // Ignore concurrent profile updates or removals safely.
    }
  }
  return applied;
}

/**
 * Reconcile cloud-owned `node_clients` rows (`source = 'cloud'`) into local SQLite (`HC-15`).
 * Applies scope edits and monotonic revocations; NEVER un-revokes a locally revoked client.
 */
export function reconcileRemoteClients(
  store: IStateStore,
  browser: IBrowserRuntime,
  remoteClients: readonly CloudRemoteClient[]
): number {
  let applied = 0;
  for (const remote of remoteClients) {
    const local = store.getClient(remote.clientId);
    if (!local) {
      continue;
    }
    // Monotonic revocation: once locally revoked, never reactivate or alter scope.
    if (local.revokedAt !== null) {
      continue;
    }

    if (remote.revokedAt !== null) {
      try {
        const revoked = store.revokeClient(local.id);
        if (revoked) {
          browser.revokeClientAuthChallenges?.(local.id);
          store.appendAudit({
            clientId: local.id,
            action: "cloud.client.revoke",
            decision: "deny",
            reasonCode: "CLOUD_CLIENT_REVOKED",
          });
          applied += 1;
        }
      } catch {
        // Ignore concurrent client revocation races safely.
      }
      continue;
    }

    if ((local.scopeMode ?? "none") !== remote.scopeMode) {
      try {
        store.setClientScope(local.id, remote.scopeMode);
        store.appendAudit({
          clientId: local.id,
          action: "cloud.client.scope",
          decision: "allow",
          reasonCode: "CLOUD_CLIENT_SCOPE_SYNCED",
        });
        applied += 1;
      } catch {
        // Ignore concurrent client updates or revocations safely.
      }
    }
  }
  return applied;
}

/**
 * Deduplicate remote policy rows by `(clientId, profileId, origin)` with revocation winning ties.
 */
export function deduplicateRemotePolicies(
  remotePolicies: readonly CloudRemotePolicy[]
): Map<string, CloudRemotePolicy> {
  const grants = new Map<string, CloudRemotePolicy>();
  for (const row of remotePolicies) {
    const key = policyKey(row);
    const prior = grants.get(key);
    if (!prior || prior.updatedAt !== row.updatedAt || row.revokedAt) {
      grants.set(key, row);
    }
  }
  return grants;
}

/**
 * Reconcile cloud-managed origin policies (`source = 'cloud'`) into local SQLite.
 * Ensures referenced external OAuth clients exist cleanly while NEVER overwriting or
 * reactivating locally revoked clients.
 */
export function reconcileRemotePolicies(
  store: IStateStore,
  remotePolicies: readonly CloudRemotePolicy[]
): number {
  let applied = 0;
  const nowMs = Date.now();

  for (const remote of remotePolicies) {
    const profile = store.getProfile(remote.profileId);
    if (!profile) {
      continue;
    }

    let client = store.getClient(remote.clientId);
    if (client && client.revokedAt !== null) {
      // Never reactivate or grant policies to a revoked local/OAuth client.
      continue;
    }

    if (
      remote.revokedAt !== null ||
      (remote.expiresAt !== null && Date.parse(remote.expiresAt) <= nowMs)
    ) {
      if (!client) {
        continue;
      }
      try {
        const revoked = store.revokePolicy(client.id, profile.id, remote.origin);
        if (revoked) {
          store.appendAudit({
            clientId: client.id,
            profileId: profile.id,
            origin: remote.origin,
            action: "cloud.policy.revoke",
            decision: "deny",
            reasonCode: "CLOUD_POLICY_REVOKED",
          });
          applied += 1;
        }
      } catch {
        // Ignore concurrent revocation races cleanly.
      }
      continue;
    }

    if (!client) {
      const parsedClientId = SafeIdentifierSchema.safeParse(remote.clientId);
      if (!parsedClientId.success) {
        continue;
      }
      try {
        client = store.ensureExternalClient(parsedClientId.data, parsedClientId.data);
      } catch {
        continue;
      }
      if (client.revokedAt !== null) {
        continue;
      }
    }

    const existing = store.getActivePolicy(client.id, profile.id, remote.origin);
    // Treat an explicit empty `{}` from migration 0018 as clearing cloud-owned overrides;
    // preserve local rules only when omitted (`undefined`) (HC-20).
    const remoteHasActionRules = remote.actionRules !== undefined;
    const existingRulesJson = JSON.stringify(existing?.actionRules ?? {});
    const remoteRulesJson = JSON.stringify(remote.actionRules ?? {});
    const alreadyMatches =
      existing !== null &&
      existing.origin === remote.origin &&
      (existing.grantedBy ?? "operator") === (remote.grantedBy ?? "operator") &&
      existing.readAllowed === remote.readAllowed &&
      existing.interactMode === remote.interactMode &&
      (existing.expiresAt ?? null) === (remote.expiresAt ?? null) &&
      (!remoteHasActionRules || existingRulesJson === remoteRulesJson);
    if (alreadyMatches) {
      continue;
    }

    try {
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: remote.origin,
        grantedBy: remote.grantedBy ?? "operator",
        // Preserve local per-action overrides unless the Control Portal explicitly sent capability rules.
        preserveLocalRules: !remoteHasActionRules,
        ...(remoteHasActionRules ? { actionRules: remote.actionRules } : {}),
        readAllowed: remote.readAllowed,
        interactMode: remote.interactMode,
        expiresAt: remote.expiresAt,
      });
      store.appendAudit({
        clientId: client.id,
        profileId: profile.id,
        origin: remote.origin,
        action: "cloud.policy.grant",
        decision: "allow",
        reasonCode: "CLOUD_POLICY_GRANTED",
      });
      applied += 1;
    } catch {
      // Skip invalid or concurrently modified rows without breaking the sync loop.
    }
  }

  return applied;
}

/**
 * Reconcile 5-level deny-wins policy cascade rules from the cloud control plane into local SQLite.
 */
export function reconcilePolicyCascadeRules(
  store: IStateStore,
  rules: readonly CloudCascadeRule[]
): number {
  if (
    !store.listPolicyCascadeRules ||
    !store.upsertPolicyCascadeRule ||
    !store.revokePolicyCascadeRule
  ) {
    return 0;
  }

  const existingActiveById = new Map(
    store.listPolicyCascadeRules({ activeOnly: true }).map((rule) => [rule.id, rule])
  );
  let applied = 0;

  for (const remote of rules) {
    const existing = existingActiveById.get(remote.id);
    if (remote.revokedAt !== null) {
      if (existing && store.revokePolicyCascadeRule(remote.id)) {
        store.appendAudit({
          profileId: remote.profileId ?? undefined,
          origin: remote.origin ?? undefined,
          action: "cloud.cascade_rule.revoke",
          decision: "allow",
          reasonCode: "CLOUD_CASCADE_REVOKED",
        });
        applied += 1;
      }
      continue;
    }

    const alreadyMatches =
      existing !== undefined &&
      existing.scopeLevel === remote.scopeLevel &&
      existing.nodeId === remote.nodeId &&
      existing.profileId === remote.profileId &&
      existing.origin === remote.origin &&
      existing.actionCategory === remote.actionCategory &&
      existing.tier === remote.tier &&
      existing.locked === remote.locked &&
      (existing.note ?? null) === (remote.note ?? null);
    if (alreadyMatches) {
      continue;
    }

    try {
      store.upsertPolicyCascadeRule({
        id: remote.id,
        scopeLevel: remote.scopeLevel,
        nodeId: remote.nodeId,
        profileId: remote.profileId,
        origin: remote.origin,
        actionCategory: remote.actionCategory,
        tier: remote.tier,
        locked: remote.locked,
        note: remote.note ?? null,
      });
      store.appendAudit({
        profileId: remote.profileId ?? undefined,
        origin: remote.origin ?? undefined,
        action: "cloud.cascade_rule.upsert",
        decision: "allow",
        reasonCode: "CLOUD_CASCADE_SYNCED",
      });
      applied += 1;
    } catch {
      // Ignore invalid/out-of-scope cascade rows without breaking sync cadence.
    }
  }

  return applied;
}

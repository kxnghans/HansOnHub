import {
  BETA3_CONTROL_KEYS,
  stripControlsForLegacyDaemon,
} from "@hansonhub/contracts/controls";
import type {
  ControlState,
  PermissionTier,
  PortalHubControls,
  PresetSelection,
  ReviewedSite,
} from "../../types";
import { sanitizeControlsForDaemon } from "../../utils/controls-compat";
import { rememberAccountDirectory, type PortalTelemetryEvent } from "./session";

function supportsBeta3Controls(daemonVersion?: string | null): boolean {
  if (!daemonVersion) return false;
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([a-z]+)\.(\d+))?/i.exec(daemonVersion.trim());
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const preTag = match[4]?.toLowerCase();
  const preNum = match[5] !== undefined ? Number(match[5]) : null;
  if (major > 0) return true;
  if (minor > 1) return true;
  if (minor === 1 && patch > 2) return true;
  if (minor === 1 && patch === 2) {
    if (!preTag || preTag === "rc") return true;
    if (preTag === "beta" && preNum !== null) return preNum >= 3;
  }
  return false;
}

export interface MutationsHost {
  supa: <T>(path: string, init?: RequestInit) => Promise<T>;
  emitEvent: (event: PortalTelemetryEvent, props: Record<string, string | boolean>) => void;
  invalidateSnapshotCaches: () => void;
  invalidateSlowCache: () => void;
  nodeVersions: Map<string, string>;
  getLastKnownNodeIds: () => string[];
  getLastKnownProfiles: () => Array<{ nodeId: string; profileId: string }>;
  getSessionUser: () => { id?: string; email?: string } | undefined;
}

export async function readControlsBatchRpc(
  host: MutationsHost,
  nodes: string[]
): Promise<Map<string, ControlState>> {
  type Row = {
    id: string;
    desired_controls: ControlState["controls"] | null;
    controls_applied: number;
    controls_revision: number;
    daemon_version?: string | null;
  };
  const result = new Map<string, ControlState>();
  const ids = [...new Set(nodes)];
  // Bound PostgREST URLs, quote each ID, and keep owner RLS in effect.
  for (let offset = 0; offset < ids.length; offset += 32) {
    const values = ids
      .slice(offset, offset + 32)
      .map((id) => encodeURIComponent(JSON.stringify(id)));
    const rows = await host.supa<Row[]>(
      "/rest/v1/nodes?select=id,desired_controls,controls_revision,controls_applied,daemon_version&id=in.(" +
        values.join(",") +
        ")"
    );
    for (const row of rows) {
      if (typeof row.daemon_version === "string") {
        host.nodeVersions.set(row.id, row.daemon_version);
      }
      result.set(row.id, {
        controls: row.desired_controls ?? {
          hub: {},
          node: {},
          profiles: {},
          advanced: [],
          grants: [],
        },
        revision: row.controls_revision,
        applied: row.controls_applied,
      });
    }
  }
  return result;
}

export async function saveControlsRpc(
  host: MutationsHost,
  node: string,
  state: ControlState
): Promise<unknown> {
  let daemonVersion = host.nodeVersions.get(node);
  if (daemonVersion === undefined) {
    try {
      const [row] = await host.supa<Array<{ daemon_version?: string | null }>>(
        "/rest/v1/nodes?select=daemon_version&id=eq." + encodeURIComponent(node)
      );
      daemonVersion = typeof row?.daemon_version === "string" ? row.daemon_version : "";
      host.nodeVersions.set(node, daemonVersion);
    } catch {
      // Conservatively treat unknown daemon versions as <= beta.15 so older daemons never drop desired state.
      daemonVersion = "";
    }
  }
  const sanitized = sanitizeControlsForDaemon(state.controls, daemonVersion);
  const safeControls = supportsBeta3Controls(daemonVersion)
    ? sanitized
    : stripControlsForLegacyDaemon(sanitized, BETA3_CONTROL_KEYS);
  const result = await host.supa("/rest/v1/rpc/save_node_controls", {
    method: "POST",
    body: JSON.stringify({
      p_node: node,
      p_revision: state.revision,
      p_controls: safeControls,
    }),
  });
  host.invalidateSnapshotCaches();
  return result;
}

export async function saveHubControlsRpc(
  host: MutationsHost,
  hub: ControlState["controls"]["hub"],
  expectedRevision?: number | null
): Promise<{ hubRevision?: number; updatedNodes?: number } | null> {
  try {
    const res = await host.supa<{ hub_revision?: number; updated_nodes?: number }>(
      "/rest/v1/rpc/save_hub_controls",
      {
        method: "POST",
        body: JSON.stringify({
          p_hub: hub,
          ...(typeof expectedRevision === "number" && Number.isFinite(expectedRevision)
            ? { p_expected_revision: expectedRevision }
            : {}),
        }),
      }
    );
    host.invalidateSnapshotCaches();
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

export async function updateAccountProfileRpc(
  host: MutationsHost,
  input: { displayName: string; username: string }
): Promise<void> {
  const cleanUser = input.username.trim().replace(/^@+/, "").toLowerCase();
  const cleanName = input.displayName.trim();
  const user = host.getSessionUser();
  const userId = user?.id;
  if (!userId) throw new Error("Sign in required.");
  const patch: Record<string, unknown> = {
    display_name: cleanName || null,
    updated_at: new Date().toISOString(),
  };
  if (cleanUser) patch.username = cleanUser;

  await host
    .supa(`/rest/v1/operator_accounts?id=eq.${encodeURIComponent(userId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    })
    .catch(async () => {
      // Fall back cleanly if migration 0014 username column is not applied yet.
      await host.supa(`/rest/v1/operator_accounts?id=eq.${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: JSON.stringify({
          display_name: cleanName || null,
          updated_at: new Date().toISOString(),
        }),
      });
    });

  await host
    .supa("/auth/v1/user", {
      method: "PUT",
      body: JSON.stringify({ data: { display_name: cleanName, username: cleanUser } }),
    })
    .catch(() => undefined);

  if (user.email) {
    rememberAccountDirectory(user.email, cleanUser, "Personal Workspace");
  }
  host.invalidateSlowCache();
}

export async function applyPresetRpc(
  host: MutationsHost,
  { nodeId, clientIds, profileId, preset, interactMode }: PresetSelection
): Promise<void> {
  if (!nodeId) throw new Error("Select a device first.");
  if (preset.takeoverOnly) throw new Error("Complete sign-in for this site via Remote Takeover.");
  await host.supa("/rest/v1/rpc/upsert_node_policies_batch", {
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

export async function addReviewedSiteRpc(
  host: MutationsHost,
  input: ReviewedSite
): Promise<void> {
  const count = await host.supa<number>("/rest/v1/rpc/add_reviewed_site", {
    method: "POST",
    body: JSON.stringify({
      p_targets: input.targets.map((t) => ({
        node_id: t.nodeId,
        profile_id: t.profileId,
        client_id: t.clientId,
      })),
      p_origin: input.origin,
      p_mode: input.interactMode,
      p_rules: input.actionRules,
    }),
  });
  if (count !== input.targets.length) throw new Error("Site review changed. Refresh the workspace.");
}

export async function grantOriginRpc(
  host: MutationsHost,
  params: {
    clientId: string;
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    actionRules?: Record<string, PermissionTier>;
    nodeId?: string;
  }
): Promise<void> {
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
    await host.supa("/rest/v1/rpc/upsert_node_policy_tier", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  } catch (err) {
    // Backwards-compatible fallback when migration 0018 7-arg RPC is not applied yet.
    if (params.actionRules !== undefined && Object.keys(params.actionRules).length === 0) {
      await host.supa("/rest/v1/rpc/upsert_node_policy_tier", {
        method: "POST",
        body: JSON.stringify(basePayload),
      });
    } else {
      throw err;
    }
  }
  host.emitEvent("portal_policy_saved", { scope_level: "origin", tier: params.interactMode });
}

export async function decideApprovalRpc(
  host: MutationsHost,
  approvalId: string,
  decision: "approved" | "denied"
): Promise<void> {
  const nowIso = new Date().toISOString();
  const rows = await host.supa<Array<{ id?: string; status?: string }>>(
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
  host.invalidateSnapshotCaches();
  host.emitEvent("portal_approval_decided", { decision });
}

export async function setHubControlsRpc(
  host: MutationsHost,
  patch: Partial<PortalHubControls>
): Promise<void> {
  try {
    await host.supa("/rest/v1/rpc/set_hub_controls", {
      method: "POST",
      body: JSON.stringify({
        p_auto_launch: patch.autoLaunch ?? null,
        p_file_staging: patch.fileStaging ?? null,
        p_keep_awake: patch.keepAwake ?? null,
        p_agent_auto_approve: patch.agentAutoApprove,
        p_agent_auto_approve_expires_at: patch.agentAutoApproveExpiresAt,
        p_clear_agent_auto_approve_expiry:
          patch.agentAutoApproveExpiresAt === undefined
            ? undefined
            : patch.agentAutoApproveExpiresAt === null,
        p_headless_mode: patch.headlessMode ?? null,
      }),
    });
  } catch (err) {
    // Only fall back when the remote database predates migration 0018 (missing RPC); surface real permission/server errors (HC-19).
    const message = err instanceof Error ? err.message : "";
    const isMissingRpc = /could not find the function|PGRST202|404|does not exist/i.test(message);
    if (
      !isMissingRpc ||
      patch.agentAutoApprove !== undefined ||
      patch.agentAutoApproveExpiresAt !== undefined
    ) {
      throw err;
    }
    const tasks: Array<Promise<void>> = [];
    if (patch.autoLaunch !== undefined || patch.fileStaging !== undefined) {
      for (const prof of host.getLastKnownProfiles()) {
        tasks.push(
          setProfileControlsRpc(host, prof.nodeId, prof.profileId, {
            autoLaunch: patch.autoLaunch,
            stagingEnabled: patch.fileStaging,
          })
        );
      }
    }
    if (patch.keepAwake !== undefined) {
      for (const nodeId of host.getLastKnownNodeIds()) {
        tasks.push(
          host.supa<void>("/rest/v1/rpc/set_node_keep_awake", {
            method: "POST",
            body: JSON.stringify({ p_node_id: nodeId, p_keep_awake: patch.keepAwake }),
          })
        );
      }
    }
    if (tasks.length > 0) await Promise.all(tasks);
  }
}

export async function setProfileControlsRpc(
  host: MutationsHost,
  nodeId: string | undefined,
  profileId: string,
  patch: { autoLaunch?: boolean; stagingEnabled?: boolean; name?: string }
): Promise<void> {
  if (!nodeId) throw new Error("Paired device not found.");
  await host.supa("/rest/v1/rpc/set_profile_controls", {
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

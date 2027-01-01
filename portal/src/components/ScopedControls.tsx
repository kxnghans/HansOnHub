import { useEffect, useRef, useState } from "react";
import type { Scope } from "./ScopePicker";
import { PortalIcon } from "./Icons";
import type {
  PermissionsPreset,
  PortalSnapshot,
  PortalAdapter,
  ControlState,
} from "../types";
import { canonicalLayer, resolveControls } from "../../../src/contracts/resolve-controls";
import { ControlImpact } from "./ControlImpact";
import { agentActionsPreset } from "../utils/agent-actions";
import { mergeHubEdit, saveControlEdits } from "../utils/control-save";
import { jsonEqual } from "../utils/snapshot-diff";
import {
  applyAgentActionToControls,
  applyAgentPresetToControls,
  applyAutoLaunchToControls,
  applyAutoUpdateToControls,
  applyKeepAwakeToControls,
  applyPermissionBoolFlagToControls,
  applyPermissionPresetToControls,
  applyPopupsToControls,
  applyRunInBgToControls,
  cleanupEmptyProfileLayer,
  computeHubDrift,
  derivePreset,
  matchesBundle,
  PRESET_BUNDLES,
  resolveAtScope,
  type PermissionBundle,
} from "./controls/controls-model";
import { PermissionsSection } from "./controls/PermissionsSection";
import { AgentActionsSection } from "./controls/AgentActionsSection";
import { RuntimeSection } from "./controls/RuntimeSection";

const SLIDE_BEFORE_MODAL_MS = 220;

type Props = Pick<
  PortalSnapshot,
  "nodes" | "profiles" | "policies" | "clients" | "status"
> & {
  selection: Scope;
  readOnly?: boolean;
  adapter: PortalAdapter;
  onStrictModeChange?: (strictMode: boolean) => void;
  refresh: () => void;
};

export function ScopedControls({
  selection,
  readOnly = false,
  adapter,
  nodes: rawNodes,
  profiles,
  policies,
  clients,
  status,
  onStrictModeChange,
  refresh,
}: Props) {
  const nodes = rawNodes.filter((n) => !n.isPeer);
  const { node: nodeId, profile: profileId, level: scope } = selection;
  const [states, setStates] = useState<Record<string, ControlState>>({});
  const [baseline, setBaseline] = useState({ states, hub: status.accountHubControls, revision: status.accountHubControlsRevision });
  const [draft, setDraft] = useState<typeof states>();
  const [impactOpen, setImpactOpen] = useState(false);
  const [impactConflict, setImpactConflict] = useState<string | null>(null);
  const impactTimerRef = useRef<number | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [generation, reload] = useState(0);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [agentDetailsOpen, setAgentDetailsOpen] = useState(false);
  const [agentCustomScope, setAgentCustomScope] = useState<string | null>(null);
  const [customActiveScope, setCustomActiveScope] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (impactTimerRef.current !== null) {
        window.clearTimeout(impactTimerRef.current);
      }
    };
  }, []);

  const node = nodes.find((n) => n.id === nodeId) ?? nodes[0];
  const local = adapter.mode === "local";
  const id = node?.id ?? "";
  const available = profiles.filter((p) => p.nodeId === id);
  const profile = available.find((p) => p.id === profileId);
  const key = JSON.stringify(nodes.map((n) => n.id));
  const pendingNodes = nodes.filter((n) => {
    const st = states[n.id];
    return st && st.applied !== undefined && st.applied !== st.revision;
  });
  const pending = pendingNodes.length > 0;
  const offlinePendingCount = pendingNodes.filter((n) => n.status !== "online").length;
  const scopeExtKey =
    scope === "profile" && profile ? `profile:${id}:${profile.id}` : scope === "node" ? `node:${id}` : "hub";

  useEffect(() => {
    let current = true;
    const ids = JSON.parse(key) as string[];
    if (!ids.length) return;
    const read = async () => {
      const batch = await adapter.readControlsBatch?.(ids);
      return Promise.all(ids.map(async nodeKey => {
        const state = batch ? batch.get(nodeKey) : await adapter.readControls?.(nodeKey);
        if (batch && !state) throw new Error("Device controls unavailable.");
        const initial: ControlState = {
          revision: 0,
          controls: { hub: {}, node: {}, advanced: [], grants: [], profiles: {} },
        };
        return [nodeKey, state ?? initial] as const;
      }));
    };
    void read()
      .then((rows) => {
        if (!current) return;
        const nextStates = Object.fromEntries(rows);
        setStates((prev) => (jsonEqual(prev, nextStates) ? prev : nextStates));
      })
      .catch(() => {
        if (current) setMessage("Controls unavailable. Check device sync.");
      });
    const timer = pending ? window.setTimeout(() => reload((n) => n + 1), 5000) : undefined;
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [key, adapter, generation, pending]);

  const committedControls = states[id]?.controls;
  const controls = draft?.[id]?.controls ?? committedControls;
  const effective = controls ? resolveAtScope(controls, scope, profile) : undefined;
  const committedEffective = committedControls ? resolveAtScope(committedControls, scope, profile) : undefined;

  useEffect(() => {
    if (committedEffective !== undefined) {
      onStrictModeChange?.(committedEffective.strictMode);
    }
  }, [committedEffective?.strictMode, onStrictModeChange]);

  if ((nodeId && nodeId !== id) || (scope === "profile" && !profile))
    return <p>Select a device and browser profile.</p>;
  if (!controls || !effective) return <p role="status">{message || "Waiting for device controls"}</p>;

  const parentEffective =
    scope === "profile"
      ? resolveControls({ ...controls, profiles: {} })
      : resolveControls({ ...controls, node: {}, profiles: {} });

  const currentPermissions: PermissionBundle = {
    strictMode: effective.strictMode,
    read: effective.read,
    write: effective.write,
    files: effective.files,
    submitAndDelete: effective.submitAndDelete,
  };

  const drift = computeHubDrift(scope, draft ?? states, nodes, local, effective);
  const displayedPermissions: PermissionBundle = {
    strictMode: drift.displayedPermEffective.strictMode,
    read: drift.displayedPermEffective.read,
    write: drift.displayedPermEffective.write,
    files: drift.displayedPermEffective.files,
    submitAndDelete: drift.displayedPermEffective.submitAndDelete,
  };

  const activePreset = drift.hubPermDrift
    ? "custom"
    : derivePreset(displayedPermissions, customActiveScope === scopeExtKey);
  const activeAgentPreset =
    drift.hubAgentDrift || agentCustomScope === scopeExtKey
      ? "custom"
      : agentActionsPreset(drift.displayedAgentEffective);

  const clearDraftModal = () => {
    if (impactTimerRef.current !== null) {
      window.clearTimeout(impactTimerRef.current);
      impactTimerRef.current = null;
    }
    setImpactOpen(false);
    setImpactConflict(null);
    setDraft(undefined);
  };

  const change = (update: (c: ControlState["controls"]) => void, all = false) => {
    const next: typeof states = {};
    for (const target of all ? Object.keys(states) : [id]) {
      const state = states[target];
      if (state) {
        next[target] = structuredClone(state);
        update(next[target]!.controls);
      }
    }
    // Apply preview immediately so segmented controls slide smoothly BEFORE the confirmation modal opens.
    setBaseline({ states, hub: status.accountHubControls, revision: status.accountHubControlsRevision });
    setDraft(next);
    setImpactOpen(false);
    if (impactTimerRef.current !== null) {
      window.clearTimeout(impactTimerRef.current);
    }
    impactTimerRef.current = window.setTimeout(() => {
      impactTimerRef.current = null;
      setImpactOpen(true);
    }, SLIDE_BEFORE_MODAL_MS);
  };

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try {
      await task();
      refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Please refresh and try again.");
    } finally {
      setBusy(false);
    }
  };

  const isProfileLocked = busy || (scope === "profile" && (!profile || Boolean(profile.isProtected)));

  const applyPermissionPreset = (preset: PermissionsPreset) => {
    if (preset === "custom") {
      setDetailsOpen(true);
      setCustomActiveScope(scopeExtKey);
      return;
    }
    const bundle = PRESET_BUNDLES[preset];
    // If user only clicked Custom to peek at Details without changing anything (and no cross-node drift), exit Custom cleanly.
    if (!drift.hubPermDrift && matchesBundle(currentPermissions, bundle)) {
      setCustomActiveScope(null);
      return;
    }
    change((c) => applyPermissionPresetToControls(c, scope, profile, preset), scope === "hub");
  };

  return (
    <div className="scoped-controls">
      <PermissionsSection
        scope={scope}
        profile={profile}
        controls={controls}
        effective={effective}
        parentEffective={parentEffective}
        activePreset={activePreset}
        isProfileLocked={isProfileLocked}
        busy={busy}
        readOnly={readOnly}
        detailsOpen={detailsOpen}
        onToggleDetails={() => setDetailsOpen((prev) => !prev)}
        onApplyPreset={applyPermissionPreset}
        onToggleFlag={(field, nextValue) =>
          change((c) => applyPermissionBoolFlagToControls(c, scope, profile, field, nextValue), scope === "hub")
        }
        onInheritFiles={() => {
          if (!profile) return;
          change((c) => {
            const layer = canonicalLayer(c.profiles[profile.id] ?? {});
            delete layer.files;
            c.profiles[profile.id] = layer;
            cleanupEmptyProfileLayer(c, scope, profile);
          });
        }}
      />

      <AgentActionsSection
        effective={effective}
        displayedAgentEffective={drift.displayedAgentEffective}
        agentSecretsSignIn={effective.agentSecretsSignIn}
        activeAgentPreset={activeAgentPreset}
        isProfileLocked={isProfileLocked}
        detailsOpen={agentDetailsOpen}
        hubAddSitesDrift={drift.hubAddSitesDrift}
        hubSecretsDrift={drift.hubSecretsDrift}
        hubSysMgmtDrift={drift.hubSysMgmtDrift}
        hubSecConfigDrift={drift.hubSecConfigDrift}
        hubPaymentsDrift={drift.hubPaymentsDrift}
        onToggleDetails={() => setAgentDetailsOpen((prev) => !prev)}
        onSetAgentPreset={(preset) => {
          if (preset === "custom") {
            setAgentDetailsOpen(true);
            setAgentCustomScope(scopeExtKey);
            return;
          }
          if (!drift.hubAgentDrift && agentActionsPreset(drift.displayedAgentEffective) === preset) {
            setAgentCustomScope(null);
            return;
          }
          change((c) => applyAgentPresetToControls(c, scope, profile, preset), scope === "hub");
        }}
        onSetAgentAction={(field, value) =>
          change((c) => applyAgentActionToControls(c, scope, profile, field, value), scope === "hub")
        }
      />

      <RuntimeSection
        scope={scope}
        effective={effective}
        displayedAgentEffective={drift.displayedAgentEffective}
        autoLaunchMode={effective.autoLaunchBrowser}
        isProfileLocked={isProfileLocked}
        busy={busy}
        hubAutoLaunchDrift={drift.hubAutoLaunchDrift}
        hubRunInBgDrift={drift.hubRunInBgDrift}
        hubPopupsDrift={drift.hubPopupsDrift}
        hubKeepAwakeDrift={drift.hubKeepAwakeDrift}
        hubAutoUpdateDrift={drift.hubAutoUpdateDrift}
        onSetAutoLaunchMode={(nextMode) =>
          change((c) => applyAutoLaunchToControls(c, scope, profile, parentEffective.autoLaunchBrowser, nextMode), scope === "hub")
        }
        onSetRunInBackground={(mode) =>
          change((c) => applyRunInBgToControls(c, scope, profile, parentEffective.runInBackground, mode), scope === "hub")
        }
        onSetPopups={(mode) =>
          change((c) => applyPopupsToControls(c, scope, profile, parentEffective.popups, mode), scope === "hub")
        }
        onSetKeepAwake={(mode) =>
          change((c) => applyKeepAwakeToControls(c, scope, parentEffective.keepAwake, mode), scope === "hub")
        }
        onSetAutoUpdate={(enabled) =>
          change((c) => applyAutoUpdateToControls(c, scope, parentEffective.autoUpdate, enabled), scope === "hub")
        }
      />

      {profile && !profile.isProtected && scope === "profile" && (
        <button
          type="button"
          className="btn-secondary"
          onClick={() =>
            change((c) => {
              delete c.profiles[profile.id];
            })
          }
        >
          <PortalIcon name="rotateCcw" size={14} />
          <span>Reset selected profile to inherit</span>
        </button>
      )}
      {pending && (
        <p className="inline-notice is-warn">
          {offlinePendingCount > 0
            ? `Saved · will sync to ${offlinePendingCount} offline ${offlinePendingCount === 1 ? "device" : "devices"} when online`
            : `Syncing to ${pendingNodes.length} ${pendingNodes.length === 1 ? "device" : "devices"}…`}
        </p>
      )}
      {message && (
        <p className={message === "Applied" ? "inline-notice" : "inline-notice is-danger"} role="alert">
          {message}
        </p>
      )}
      {draft && impactOpen && (
        <ControlImpact
          {...{ nodes, profiles, clients, policies, status, draft, scope, busy, readOnly }}
          states={baseline.states}
          scopeLabel={
            scope === "hub"
              ? "Global"
              : scope === "node"
                ? `Device · ${node?.name ?? id}`
                : `Profile · ${profile?.name ?? profileId}`
          }
          conflictError={impactConflict}
          onReloadLatest={() => {
            clearDraftModal();
            setMessage("");
            refresh();
            reload((n) => n + 1);
          }}
          grantText="Updated agent access settings."
          close={clearDraftModal}
          save={(next) =>
            void run(async () => {
              if (!adapter.saveControls && !adapter.saveHubControls) return;
              let keepModalOpen = false;
              setImpactConflict(null);
              try {
                const entries = Object.entries(next);
                let fleetSaved = false;
                if (scope === "hub" && !local && adapter.saveHubControls && entries.length > 0) {
                  const preferredEntry =
                    drift.hubEntries.find((e) => e.paymentsSupported && e.online && next[e.nodeKey]) ??
                    drift.hubEntries.find((e) => e.paymentsSupported && next[e.nodeKey]) ??
                    drift.hubEntries.find((e) => e.extended && e.online && next[e.nodeKey]) ??
                    drift.hubEntries.find((e) => e.extended && next[e.nodeKey]) ??
                    drift.hubEntries.find((e) => e.online && next[e.nodeKey]);
                  const chosenState = preferredEntry ? next[preferredEntry.nodeKey]! : entries[0]![1];
                  const chosenBase = baseline.states[preferredEntry?.nodeKey ?? entries[0]![0]]!;
                  let hub = mergeHubEdit(chosenBase.controls.hub, chosenState.controls.hub, baseline.hub);
                  for (const [k, state] of entries) {
                    hub = mergeHubEdit(baseline.states[k]!.controls.hub, state.controls.hub, hub);
                  }
                  fleetSaved = (await adapter.saveHubControls(hub, baseline.revision)) !== null;
                }
                await saveControlEdits(adapter, baseline.states, next, fleetSaved);
                setCustomActiveScope(null);
                setAgentCustomScope(null);
                setMessage(local ? "Applied" : "");
              } catch (error) {
                if (error instanceof Error && /revision|conflict|stale|refresh control preview|VALIDATION_ERROR|409/i.test(error.message)) {
                  keepModalOpen = true;
                  setImpactConflict(error.message);
                }
                refresh();
                throw error;
              } finally {
                if (!keepModalOpen) {
                  clearDraftModal();
                }
                reload((n) => n + 1);
              }
            })
          }
        />
      )}
    </div>
  );
}

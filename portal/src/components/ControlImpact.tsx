import { useMemo, useState } from "react";
import type { KeepAwakeMode, RunInBackgroundMode, TriStateControlMode } from "../../../src/contracts/controls";
import { resolveControls, type ResolvedControls } from "../../../src/contracts/resolve-controls";
import type { PortalSnapshot, ControlState } from "../types";
import { PortalIcon, type IconName } from "./Icons";
import { PortalModal } from "./Modals";

type CanonicalControlKey =
  | "autoLaunchBrowser"
  | "strictMode"
  | "read"
  | "write"
  | "files"
  | "submitAndDelete"
  | "allowAgentsToAddSites"
  | "agentSecretsSignIn"
  | "systemManagement"
  | "securityConfig"
  | "agentPayments"
  | "internalPages"
  | "runInBackground";

export const labels: Record<CanonicalControlKey, string> = {
  autoLaunchBrowser: "Auto-launch",
  strictMode: "Strict mode",
  read: "Read",
  write: "Write",
  files: "Files",
  submitAndDelete: "Submit & delete",
  allowAgentsToAddSites: "Add sites",
  agentSecretsSignIn: "Secrets & sign-in",
  systemManagement: "System management",
  securityConfig: "Security config",
  agentPayments: "Payments",
  internalPages: "Internal browser pages",
  runInBackground: "Run in background",
};

export const activeControlKeys: ReadonlyArray<CanonicalControlKey> = [
  "autoLaunchBrowser",
  "strictMode",
  "read",
  "write",
  "files",
  "submitAndDelete",
  "allowAgentsToAddSites",
  "agentSecretsSignIn",
  "systemManagement",
  "securityConfig",
  "agentPayments",
  "internalPages",
  "runInBackground",
];

type States = Record<string, ControlState>;
type Props = Pick<
  PortalSnapshot,
  "nodes" | "profiles" | "clients"
> & {
  draft: States;
  states: States;
  scope: string;
  busy: boolean;
  grantText: string;
  close: () => void;
  save: (next: States) => void;
};

interface ChangeChip {
  id: string;
  icon: IconName;
  label: string;
  value: string;
  tone: "allow" | "warn" | "deny" | "neutral";
}

function formatAwakeLabel(value: KeepAwakeMode) {
  if (value === "running") return "While running";
  if (value === "always") return "Always";
  return "Off";
}

function formatRunInBackgroundLabel(value: RunInBackgroundMode) {
  if (value === "auto") return "Auto";
  if (value === "on") return "On";
  return "Off";
}

function formatTriStateLabel(value: TriStateControlMode) {
  if (value === "allow") return "Allow";
  if (value === "ask") return "Ask";
  return "Block";
}

function iconForControlKey(key: CanonicalControlKey): IconName {
  switch (key) {
    case "strictMode":
    case "securityConfig":
      return "shield";
    case "agentPayments":
      return "creditCard";
    case "agentSecretsSignIn":
      return "key";
    case "files":
      return "download";
    case "submitAndDelete":
      return "alert";
    case "autoLaunchBrowser":
    case "runInBackground":
      return "monitor";
    case "systemManagement":
    case "internalPages":
      return "sliders";
    case "allowAgentsToAddSites":
      return "globe";
    case "read":
      return "eye";
    case "write":
      return "zap";
  }
}

function chipForControlKey(key: CanonicalControlKey, resolved: ResolvedControls): ChangeChip {
  if (key === "runInBackground") {
    const val = resolved.runInBackground;
    return {
      id: `${key}:${val}`,
      icon: iconForControlKey(key),
      label: labels[key],
      value: formatRunInBackgroundLabel(val),
      tone: val === "on" ? "allow" : val === "off" ? "deny" : "neutral",
    };
  }
  if (
    key === "agentSecretsSignIn" ||
    key === "autoLaunchBrowser" ||
    key === "systemManagement" ||
    key === "securityConfig" ||
    key === "agentPayments" ||
    key === "internalPages"
  ) {
    const val = resolved[key];
    return {
      id: `${key}:${val}`,
      icon: iconForControlKey(key),
      label: labels[key],
      value: formatTriStateLabel(val),
      tone: val === "allow" ? "allow" : val === "ask" ? "warn" : "deny",
    };
  }
  const on = resolved[key];
  return {
    id: `${key}:${on ? "1" : "0"}`,
    icon: iconForControlKey(key),
    label: labels[key],
    value: on ? "On" : "Off",
    tone: key === "strictMode" ? (on ? "warn" : "allow") : on ? "allow" : "deny",
  };
}

function clearLayerOverrideKeys(
  layer: ControlState["controls"]["profiles"][string],
  keys: readonly CanonicalControlKey[],
  options?: { clearKeepAwake?: boolean; clearAutoUpdate?: boolean },
): void {
  for (const k of keys) {
    if (k === "autoLaunchBrowser") {
      delete layer.autoLaunchBrowser;
      delete layer.autoLaunch;
    } else if (k === "files") {
      delete layer.files;
      delete layer.filesAndStaging;
      delete layer.stagingEnabled;
    } else if (k === "submitAndDelete") {
      delete layer.submitAndDelete;
      delete layer.submitAndDestructive;
      delete layer.destructive;
    } else if (k === "runInBackground") {
      delete layer.runInBackground;
      delete layer.headlessMode;
    } else {
      delete layer[k];
    }
  }
  if (keys.some((k) => k === "strictMode" || k === "read" || k === "write" || k === "files" || k === "submitAndDelete")) {
    delete layer.permissionsPreset;
  }
  if (keys.some((k) => k === "allowAgentsToAddSites" || k === "agentSecretsSignIn" || k === "systemManagement" || k === "securityConfig")) {
    delete layer.agentActionsPreset;
  }
  if (options?.clearKeepAwake) {
    delete layer.keepAwake;
    delete layer.awake;
  }
  if (options?.clearAutoUpdate) {
    delete layer.autoUpdate;
  }
}

function getNodeOverrideMask(
  before: ControlState["controls"],
  after: ControlState["controls"],
): { keys: CanonicalControlKey[]; keepAwake: boolean; autoUpdate: boolean } {
  const prevHub = resolveControls({ ...before, node: {}, profiles: {} });
  const nextHub = resolveControls({ ...after, node: {}, profiles: {} });
  const nextNode = resolveControls({ ...after, profiles: {} });
  const changedHubKeys = activeControlKeys.filter((k) => prevHub[k] !== nextHub[k]);
  const maskedKeys = changedHubKeys.filter((k) => nextNode[k] !== nextHub[k]);
  const keepAwake = prevHub.keepAwake !== nextHub.keepAwake && nextNode.keepAwake !== nextHub.keepAwake;
  const autoUpdate = prevHub.autoUpdate !== nextHub.autoUpdate && nextNode.autoUpdate !== nextHub.autoUpdate;
  return { keys: maskedKeys, keepAwake, autoUpdate };
}

function resolveTargetParent(controls: ControlState["controls"], scope: string): ResolvedControls {
  return scope === "hub"
    ? resolveControls({ ...controls, node: {}, profiles: {} })
    : resolveControls({ ...controls, profiles: {} });
}

export function applyControlImpactSelection(params: {
  draft: States;
  states: States;
  profiles: PortalSnapshot["profiles"];
  scope: string;
  excluded: readonly string[];
  adoptOverrides: readonly string[];
  adoptNodeOverrides?: readonly string[];
}): States {
  const { draft, states, profiles, scope, excluded, adoptOverrides, adoptNodeOverrides = [] } = params;
  const next = structuredClone(draft);
  for (const [machine, state] of Object.entries(next)) {
    const before = states[machine]?.controls;
    if (!before) continue;

    // Clear conflicting device-level overrides when the user explicitly activates the device override tile.
    if (scope === "hub" && adoptNodeOverrides.includes(machine)) {
      const mask = getNodeOverrideMask(before, state.controls);
      if (mask.keys.length > 0 || mask.keepAwake || mask.autoUpdate) {
        clearLayerOverrideKeys(state.controls.node, mask.keys, {
          clearKeepAwake: mask.keepAwake,
          clearAutoUpdate: mask.autoUpdate,
        });
      }
    }

    const targetParent = resolveTargetParent(state.controls, scope);

    for (const p of profiles.filter((p) => p.nodeId === machine)) {
      const token = `${machine}:${p.id}`;

      // Clear conflicting profile overrides when the user explicitly activates an overridden tile.
      if (adoptOverrides.includes(token) && !p.isProtected) {
        const existingLayer = state.controls.profiles[p.id];
        if (existingLayer) {
          const afterWithOverride = resolveControls(state.controls, { profileId: p.id });
          const conflictingKeys = activeControlKeys.filter((k) => afterWithOverride[k] !== targetParent[k]);
          if (conflictingKeys.length > 0) {
            clearLayerOverrideKeys(existingLayer, conflictingKeys);
            if (Object.keys(existingLayer).length === 0) {
              delete state.controls.profiles[p.id];
            }
          }
        }
        continue;
      }

      // Preserve prior values as a profile override when the user deselects an inheriting tile.
      if (!excluded.includes(token)) continue;
      const old = resolveControls(before, { profileId: p.id });
      const after = resolveControls(state.controls, { profileId: p.id });
      for (const k of activeControlKeys) {
        if (old[k] !== after[k]) {
          const target = (state.controls.profiles[p.id] ??= {});
          if (k === "runInBackground") {
            target.runInBackground = old.runInBackground;
          } else if (
            k === "agentSecretsSignIn" ||
            k === "systemManagement" ||
            k === "securityConfig" ||
            k === "internalPages"
          ) {
            target[k] = old[k];
          } else if (k === "autoLaunchBrowser") {
            target.autoLaunchBrowser = old.autoLaunchBrowser;
            target.autoLaunch = old.autoLaunch;
          } else {
            target[k] = old[k];
          }
        }
      }
    }
  }
  return next;
}

export function ControlImpactBody({
  nodes,
  profiles,
  clients,
  draft,
  states,
  scope,
  busy,
  grantText,
  close,
  save,
}: Props) {
  const [excluded, setExcluded] = useState<string[]>([]);
  const [adoptOverrides, setAdoptOverrides] = useState<string[]>([]);
  const [adoptNodeOverrides, setAdoptNodeOverrides] = useState<string[]>([]);

  const summaryChips = useMemo(() => {
    const seen = new Map<string, ChangeChip>();
    for (const [machine, state] of Object.entries(draft)) {
      const before = states[machine]?.controls;
      if (!before) continue;
      if (scope !== "profile") {
        const prevParent = resolveTargetParent(before, scope);
        const nextParent = resolveTargetParent(state.controls, scope);
        for (const k of activeControlKeys) {
          if (prevParent[k] !== nextParent[k]) {
            const chip = chipForControlKey(k, nextParent);
            seen.set(chip.id, chip);
          }
        }
      } else {
        for (const p of profiles.filter((item) => item.nodeId === machine)) {
          const old = resolveControls(before, { profileId: p.id });
          const after = resolveControls(state.controls, { profileId: p.id });
          for (const k of activeControlKeys) {
            if (old[k] !== after[k]) {
              const chip = chipForControlKey(k, after);
              seen.set(chip.id, chip);
            }
          }
        }
      }
      const beforeNode = resolveControls(before);
      const afterNode = resolveControls(state.controls);
      if (beforeNode.keepAwake !== afterNode.keepAwake) {
        const val = formatAwakeLabel(afterNode.keepAwake);
        seen.set(`keepAwake:${val}`, {
          id: `keepAwake:${val}`,
          icon: "clock",
          label: "Keep awake",
          value: val,
          tone: afterNode.keepAwake === "off" ? "deny" : "allow",
        });
      }
      if (beforeNode.autoUpdate !== afterNode.autoUpdate) {
        const val = afterNode.autoUpdate ? "On" : "Off";
        seen.set(`autoUpdate:${val}`, {
          id: `autoUpdate:${val}`,
          icon: "refresh",
          label: "Auto-update",
          value: val,
          tone: afterNode.autoUpdate ? "allow" : "deny",
        });
      }
      if (JSON.stringify(before.grants) !== JSON.stringify(state.controls.grants)) {
        seen.set("grants", {
          id: "grants",
          icon: "shield",
          label: grantText,
          value: "",
          tone: "neutral",
        });
      }
    }
    return Array.from(seen.values());
  }, [draft, states, scope, profiles, grantText]);

  function apply() {
    save(
      applyControlImpactSelection({
        draft,
        states,
        profiles,
        scope,
        excluded,
        adoptOverrides,
        adoptNodeOverrides,
      }),
    );
  }

  return (
      <div className="modal-body impact-modal-body">
        {summaryChips.length > 0 && (
          <div className="impact-chip-strip" aria-label="Changes">
            {summaryChips.map((chip) => (
              <span key={chip.id} className={`impact-change-chip is-${chip.tone}`}>
                <PortalIcon name={chip.icon} size={13} />
                <span>{chip.label}</span>
                {chip.value && <strong>{chip.value}</strong>}
              </span>
            ))}
          </div>
        )}

        <div className="impact-device-list">
          {Object.entries(draft).map(([machine, state]) => {
            const machineInfo = nodes.find((n) => n.id === machine);
            const before = states[machine]?.controls;
            const isOffline = machineInfo?.status === "offline";
            const nodeMask =
              scope === "hub" && before
                ? getNodeOverrideMask(before, state.controls)
                : { keys: [] as CanonicalControlKey[], keepAwake: false, autoUpdate: false };
            const hasNodeOverride = nodeMask.keys.length > 0 || nodeMask.keepAwake || nodeMask.autoUpdate;
            const nodeOverrideCleared = hasNodeOverride && adoptNodeOverrides.includes(machine);
            const effectiveControlsForPreview = nodeOverrideCleared
              ? (() => {
                  const preview = structuredClone(state.controls);
                  clearLayerOverrideKeys(preview.node, nodeMask.keys, {
                    clearKeepAwake: nodeMask.keepAwake,
                    clearAutoUpdate: nodeMask.autoUpdate,
                  });
                  return preview;
                })()
              : state.controls;
            const targetParent = resolveTargetParent(effectiveControlsForPreview, scope);

            const deviceChanges: ChangeChip[] = [];
            for (const c of clients.filter(
              (c) =>
                c.nodeId === machine &&
                before?.advanced.includes(c.id) !== state.controls.advanced.includes(c.id),
            )) {
              const on = state.controls.advanced.includes(c.id);
              deviceChanges.push({
                id: `adv-${c.id}`,
                icon: "terminal",
                label: c.name,
                value: on ? "Advanced" : "Standard",
                tone: on ? "allow" : "neutral",
              });
            }
            for (const c of clients.filter(
              (c) =>
                c.nodeId === machine &&
                Boolean(before?.clients?.[c.id]?.disabled) !==
                  Boolean(state.controls.clients?.[c.id]?.disabled),
            )) {
              const paused = Boolean(state.controls.clients?.[c.id]?.disabled);
              deviceChanges.push({
                id: `toggle-${c.id}`,
                icon: paused ? "pause" : "play",
                label: c.name,
                value: paused ? "Paused" : "Active",
                tone: paused ? "deny" : "allow",
              });
            }

            const machineProfiles = profiles.filter((p) => p.nodeId === machine);

            return (
              <section key={machine} className="impact-device-card" aria-label={machineInfo?.name ?? machine}>
                <header className="impact-device-head">
                  <div className="impact-device-title">
                    <span className="impact-device-icon" aria-hidden="true">
                      <PortalIcon name="laptop" size={14} />
                    </span>
                    <strong>{machineInfo?.name ?? machine}</strong>
                  </div>
                  <span className={isOffline ? "impact-device-status is-offline" : "impact-device-status is-online"}>
                    <span className="impact-status-dot" aria-hidden="true" />
                    {isOffline ? "Syncs online" : "Online"}
                  </span>
                </header>

                {hasNodeOverride && (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={nodeOverrideCleared}
                    aria-label={`${machineInfo?.name ?? machine} — ${nodeOverrideCleared ? "Clear device override" : "Device override"}`}
                    className={`impact-tile impact-node-override-tile is-interactive ${nodeOverrideCleared ? "is-selected" : "is-unselected"}`}
                    onClick={() =>
                      setAdoptNodeOverrides((prev) =>
                        prev.includes(machine) ? prev.filter((item) => item !== machine) : [...prev, machine],
                      )
                    }
                  >
                    <span className="impact-tile-icon" aria-hidden="true">
                      <PortalIcon name="sliders" size={14} />
                    </span>
                    <span className="impact-tile-copy">
                      <strong className="impact-tile-name">Device override</strong>
                      <span className={`impact-tile-tag ${nodeOverrideCleared ? "is-allow" : "is-warn"}`}>
                        {nodeOverrideCleared ? "Clear override" : "Overrides global"}
                      </span>
                    </span>
                    <span className="impact-tile-check" aria-hidden="true">
                      {nodeOverrideCleared && <PortalIcon name="check" size={12} />}
                    </span>
                  </button>
                )}

                {deviceChanges.length > 0 && (
                  <div className="impact-chip-strip">
                    {deviceChanges.map((chip) => (
                      <span key={chip.id} className={`impact-change-chip is-${chip.tone}`}>
                        <PortalIcon name={chip.icon} size={12} />
                        <span>{chip.label}</span>
                        <strong>{chip.value}</strong>
                      </span>
                    ))}
                  </div>
                )}

                {machineProfiles.length > 0 && (
                  <div className="impact-tile-grid" role="group" aria-label={`${machineInfo?.name ?? machine} profiles`}>
                    {machineProfiles.map((p) => {
                      const token = `${machine}:${p.id}`;
                      const after = resolveControls(effectiveControlsForPreview, { profileId: p.id });
                      const old = before ? resolveControls(before, { profileId: p.id }) : undefined;
                      const changed = activeControlKeys.filter((k) => old?.[k] !== after[k]);
                      const hasProfileOverride = Boolean(
                        before?.profiles[p.id] && Object.keys(before.profiles[p.id]!).length > 0,
                      );
                      const differsFromTarget =
                        scope !== "profile" &&
                        !p.isProtected &&
                        hasProfileOverride &&
                        activeControlKeys.some((k) => after[k] !== targetParent[k]);
                      const maskedByNodeOnly =
                        !hasProfileOverride &&
                        hasNodeOverride &&
                        !nodeOverrideCleared &&
                        !p.isProtected &&
                        changed.length === 0;

                      const canExclude = scope !== "profile" && changed.length > 0 && !p.isProtected;
                      const canAdoptOverride = !canExclude && differsFromTarget;
                      const isInteractive = canExclude || canAdoptOverride;
                      const isSelected = canExclude
                        ? !excluded.includes(token)
                        : canAdoptOverride
                          ? adoptOverrides.includes(token)
                          : false;

                      const statusMeta: { label: string; tone: "allow" | "warn" | "muted" | "locked" } = p.isProtected
                        ? { label: "Protected", tone: "locked" }
                        : canExclude
                          ? isSelected
                            ? { label: isOffline ? "Queued" : "Updating", tone: "allow" }
                            : { label: "Keep current", tone: "warn" }
                          : canAdoptOverride
                            ? isSelected
                              ? { label: "Clear override", tone: "allow" }
                              : { label: "Override", tone: "warn" }
                            : maskedByNodeOnly
                              ? { label: "Device override", tone: "warn" }
                              : { label: "Already set", tone: "muted" };

                      const toggle = () => {
                        if (canExclude) {
                          setExcluded((prev) =>
                            prev.includes(token) ? prev.filter((item) => item !== token) : [...prev, token],
                          );
                        } else if (canAdoptOverride) {
                          setAdoptOverrides((prev) =>
                            prev.includes(token) ? prev.filter((item) => item !== token) : [...prev, token],
                          );
                        }
                      };

                      if (isInteractive) {
                        return (
                          <button
                            key={p.id}
                            type="button"
                            role="checkbox"
                            aria-checked={isSelected}
                            aria-label={`${p.name} — ${statusMeta.label}`}
                            className={`impact-tile is-interactive ${isSelected ? "is-selected" : "is-unselected"}`}
                            onClick={toggle}
                          >
                            <span className="impact-tile-icon" aria-hidden="true">
                              <PortalIcon name="user" size={15} />
                            </span>
                            <span className="impact-tile-copy">
                              <strong className="impact-tile-name">{p.name}</strong>
                              <span className={`impact-tile-tag is-${statusMeta.tone}`}>{statusMeta.label}</span>
                            </span>
                            <span className="impact-tile-check" aria-hidden="true">
                              {isSelected && <PortalIcon name="check" size={12} />}
                            </span>
                          </button>
                        );
                      }

                      return (
                        <div
                          key={p.id}
                          className={`impact-tile is-static ${p.isProtected ? "is-locked" : "is-synced"}`}
                        >
                          <span className="impact-tile-icon" aria-hidden="true">
                            <PortalIcon name={p.isProtected ? "lock" : "check"} size={15} />
                          </span>
                          <span className="impact-tile-copy">
                            <strong className="impact-tile-name">{p.name}</strong>
                            <span className={`impact-tile-tag is-${statusMeta.tone}`}>{statusMeta.label}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        <div className="impact-modal-actions">
          <button type="button" className="btn-secondary" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button type="button" className="btn-primary" disabled={busy} onClick={apply}>
            {busy ? "Saving…" : "Apply"}
          </button>
        </div>
      </div>
  );
}

export function ControlImpact(props: Props) {
  return (
    <PortalModal open title="Apply changes" icon="shield" onClose={props.close}>
      <ControlImpactBody {...props} />
    </PortalModal>
  );
}

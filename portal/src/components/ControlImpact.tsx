import { useState } from "react";
import type { KeepAwakeMode, RunInBackgroundMode, TriStateControlMode } from "../../../src/contracts/controls";
import { resolveControls, type ResolvedControls } from "../../../src/contracts/resolve-controls";
import type { PortalSnapshot, ControlState } from "../types";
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
  "internalPages",
  "runInBackground",
];

type States = Record<string, ControlState>;
type Props = Pick<
  PortalSnapshot,
  "nodes" | "profiles" | "clients" | "policies" | "cascadeRules" | "status"
> & {
  draft: States;
  states: States;
  scope: string;
  busy: boolean;
  grantText: string;
  close: () => void;
  save: (next: States) => void;
};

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

function formatControlChange(key: CanonicalControlKey, resolved: ResolvedControls): string {
  if (key === "runInBackground") {
    return `${labels[key]} ${formatRunInBackgroundLabel(resolved.runInBackground)}`;
  }
  if (
    key === "agentSecretsSignIn" ||
    key === "autoLaunchBrowser" ||
    key === "systemManagement" ||
    key === "securityConfig" ||
    key === "internalPages"
  ) {
    return `${labels[key]} ${formatTriStateLabel(resolved[key])}`;
  }
  return `${labels[key]} ${resolved[key] ? "on" : "off"}`;
}

export function ControlImpact({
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
  function apply() {
    const next = structuredClone(draft);
    for (const [machine, state] of Object.entries(next)) {
      const before = states[machine]?.controls;
      if (!before) continue;
      for (const p of profiles.filter(
        (p) => p.nodeId === machine && excluded.includes(machine + ":" + p.id),
      )) {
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
    save(next);
  }
  return (
    <PortalModal open title="Review control changes" icon="shield" onClose={close}>
      <div className="modal-body">
        {scope !== "profile" && (
          <p className="card-sub">Unchecked profiles keep a profile override.</p>
        )}
        <p className="card-sub">Site rules still apply. New profiles inherit these defaults.</p>
        {draft &&
          Object.entries(draft).map(([machine, state]) => {
            const machineInfo = nodes.find((n) => n.id === machine);
            const before = states[machine]?.controls;
            return (
              <details key={machine} open>
                <summary>{machineInfo?.name} &middot; See details</summary>
                {clients
                  .filter(
                    (c) =>
                      c.nodeId === machine &&
                      before?.advanced.includes(c.id) !== state.controls.advanced.includes(c.id),
                  )
                  .map((c) => (
                    <p key={`adv-${c.id}`}>
                      {c.name} &middot; Advanced tools {state.controls.advanced.includes(c.id) ? "on" : "off"}
                    </p>
                  ))}
                {clients
                  .filter(
                    (c) =>
                      c.nodeId === machine &&
                      Boolean(before?.clients?.[c.id]?.disabled) !==
                        Boolean(state.controls.clients?.[c.id]?.disabled),
                  )
                  .map((c) => (
                    <p key={`toggle-${c.id}`}>
                      {c.name} &middot; Access {state.controls.clients?.[c.id]?.disabled ? "paused" : "enabled"}
                    </p>
                  ))}
                {before && resolveControls(before).keepAwake !== resolveControls(state.controls).keepAwake && (
                  <p>Keep awake &middot; {formatAwakeLabel(resolveControls(state.controls).keepAwake)}</p>
                )}
                {before && resolveControls(before).autoUpdate !== resolveControls(state.controls).autoUpdate && (
                  <p>Auto-update &middot; {resolveControls(state.controls).autoUpdate ? "On" : "Off"}</p>
                )}
                {before && JSON.stringify(before.grants) !== JSON.stringify(state.controls.grants) && (
                  <p>{grantText}</p>
                )}
                {profiles
                  .filter((p) => p.nodeId === machine)
                  .map((p) => {
                    const after = resolveControls(state.controls, { profileId: p.id });
                    const old = before && resolveControls(before, { profileId: p.id });
                    const changed = activeControlKeys.filter((k) => old?.[k] !== after[k]);
                    if (
                      !changed.length &&
                      !p.isProtected &&
                      (before?.advanced.join() !== state.controls.advanced.join() ||
                        JSON.stringify(before?.clients ?? {}) !== JSON.stringify(state.controls.clients ?? {}) ||
                        !before?.profiles[p.id])
                    )
                      return null;
                    const canExclude = scope !== "profile" && changed.length > 0 && !p.isProtected;
                    return (
                      <div className={canExclude ? "control-impact can-exclude" : "control-impact"} key={p.id}>
                        {canExclude ? (
                          <label className="impact-option">
                            <input
                              type="checkbox"
                              aria-label={"Apply to " + p.name}
                              checked={!excluded.includes(machine + ":" + p.id)}
                              onChange={(e) => {
                                const token = machine + ":" + p.id;
                                setExcluded(
                                  e.target.checked
                                    ? excluded.filter((k) => k !== token)
                                    : [...excluded, token],
                                );
                              }}
                            />
                            <strong>{p.name}</strong>
                          </label>
                        ) : (
                          <strong>{p.name}</strong>
                        )}
                        <small className="impact-diff">
                          {machineInfo?.status === "offline"
                            ? "Waiting for device"
                            : p.isProtected
                              ? "Protected"
                              : changed.map((k) => formatControlChange(k, after)).join(", ") ||
                                "Existing override retained"}
                        </small>
                      </div>
                    );
                  })}
              </details>
            );
          })}
        <button className="btn-primary" disabled={busy} onClick={apply}>
          Apply
        </button>
      </div>
    </PortalModal>
  );
}

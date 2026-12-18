import { useState } from "react";
import type { Flags } from "../../../src/contracts/controls";
import { resolveControls } from "../../../src/contracts/resolve-controls";
import type { PortalSnapshot, ControlState } from "../types";
import { PortalModal } from "./Modals";

export const labels: Record<keyof Flags, string> = {
  autoLaunch: "Auto-launch",
  headlessMode: "Run in background",
  groupSubdomains: "Group subdomains",
  stagingEnabled: "Files",
};

export const activeControlKeys: ReadonlyArray<keyof Flags> = ["autoLaunch", "headlessMode"];
type Key = keyof Flags;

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

function formatAwakeLabel(value: "job" | "off" | "always") {
  if (value === "job") return "While running";
  if (value === "always") return "Always";
  return "Off";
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
        const old = resolveControls(before, p.id);
        const after = resolveControls(state.controls, p.id);
        for (const k of activeControlKeys as readonly Key[])
          if (old[k] !== after[k]) (state.controls.profiles[p.id] ??= {})[k] = old[k];
      }
    }
    save(next);
  }
  return (
    <PortalModal open title="Review control changes" icon="shield" onClose={close}>
      <div className="modal-body">
        {scope !== "profile" && (
          <p>Unchecking a profile creates a lasting override. Reset it to inherit future changes.</p>
        )}
        <p>Site and action approvals still apply. New eligible profiles inherit these defaults.</p>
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
                    <p key={c.id}>
                      {c.name} &middot; Advanced tools {state.controls.advanced.includes(c.id) ? "on" : "off"}
                    </p>
                  ))}
                {before && resolveControls(before).awake !== resolveControls(state.controls).awake && (
                  <p>Keep awake &middot; {formatAwakeLabel(resolveControls(state.controls).awake)}</p>
                )}
                {before && JSON.stringify(before.grants) !== JSON.stringify(state.controls.grants) && (
                  <p>{grantText}</p>
                )}
                {profiles
                  .filter((p) => p.nodeId === machine)
                  .map((p) => {
                    const after = resolveControls(state.controls, p.id);
                    const old = before && resolveControls(before, p.id);
                    const changed = (activeControlKeys as readonly Key[]).filter((k) => old?.[k] !== after[k]);
                    if (
                      !changed.length &&
                      !p.isProtected &&
                      (before?.advanced.join() !== state.controls.advanced.join() || !before?.profiles[p.id])
                    )
                      return null;
                    return (
                      <div className="control-impact" key={p.id}>
                        {scope !== "profile" && changed.length > 0 && !p.isProtected && (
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
                        )}
                        {(scope === "profile" || !changed.length || p.isProtected) && (
                          <strong>{p.name}</strong>
                        )}{" "}
                        {machineInfo?.status === "offline"
                          ? "Waiting for device"
                          : p.isProtected
                            ? "Protected"
                            : changed.map((k) => labels[k] + (after[k] ? " on" : " off")).join(", ") ||
                              "Existing override retained"}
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

import { useState } from "react";
import type { Flags } from "../../../src/contracts/controls";
import { resolveControls } from "../../../src/contracts/resolve-controls";
import type { PortalSnapshot, ControlState } from "../types";
import { PortalModal } from "./Modals";
import { matchesPolicyOrigin } from "../utils/origin-scope";

export const labels = {
  autoLaunch: "Auto-launch",
  headlessMode: "Run in background",
  groupSubdomains: "Group subdomains",
  stagingEnabled: "File staging",
};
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

export function ControlImpact({
  nodes,
  profiles,
  clients,
  policies,
  cascadeRules,
  status,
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
        for (const k of Object.keys(labels) as Key[])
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
                  <p>Keep awake &middot; {resolveControls(state.controls).awake}</p>
                )}
                {before && JSON.stringify(before.grants) !== JSON.stringify(state.controls.grants) && (
                  <p>{grantText}</p>
                )}
                {profiles
                  .filter((p) => p.nodeId === machine)
                  .map((p) => {
                    const after = resolveControls(state.controls, p.id);
                    const old = before && resolveControls(before, p.id);
                    const changed = (Object.keys(labels) as Key[]).filter((k) => old?.[k] !== after[k]);
                    const rules = policies.filter(
                      (r) =>
                        r.nodeId === machine &&
                        r.profileId === p.id &&
                        !r.revokedAt &&
                        (!r.expiresAt || Date.parse(r.expiresAt) > Date.now()),
                    );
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
                        {changed.includes("stagingEnabled") &&
                          after.stagingEnabled &&
                          rules.map((r) => (
                            <p key={r.id}>
                              {clients.find((c) => c.id === r.clientId && c.nodeId === machine)?.name ??
                                r.clientId}{" "}
                              &middot; {r.origin} &middot;{" "}
                              {["upload", "download"]
                                .map((action) => {
                                  const matchingCascade = cascadeRules.filter(
                                    (rule) =>
                                      (!rule.nodeId || rule.nodeId === machine) &&
                                      (!rule.profileId || rule.profileId === p.id) &&
                                      (!rule.origin || rule.origin === r.origin || matchesPolicyOrigin(rule.origin, r.origin)) &&
                                      (!rule.actionCategory || rule.actionCategory === action),
                                  );
                                  const blocked = matchingCascade.some((rule) => rule.tier === "block");
                                  const asks = matchingCascade.some((rule) => rule.tier === "ask");
                                  const tier =
                                    r.actionRules?.[action] ??
                                    (r.interactMode === "allow"
                                      ? "auto"
                                      : r.interactMode === "approve"
                                        ? "ask"
                                        : "block");
                                  return (
                                    action +
                                    " " +
                                    (status.paused ||
                                    blocked ||
                                    p.isProtected ||
                                    !r.readAllowed ||
                                    tier === "block"
                                      ? "still blocked"
                                      : asks || tier === "ask" || r.grantedBy === "agent"
                                        ? "still asks"
                                        : "newly allowed")
                                  );
                                })
                                .join(", ")}
                            </p>
                          ))}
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

import { useMemo, useState } from "react";
import { OsIdentityIcon, PortalIcon } from "./Icons";
import { PortalModal } from "./Modals";
import { LANE_LABEL, defaultSelected, installKey, isSelectable, type PortalOutdatedNode, type UpdateEligibility } from "../utils/update-plan";

const PILL: Record<UpdateEligibility, { label: string; tone: "allow" | "warn" | "muted" }> = {
  ready: { label: "Ready", tone: "allow" },
  enable_managed: { label: "Turn on startup + update", tone: "warn" },
  offline: { label: "Offline", tone: "muted" },
  manual: { label: "Manual", tone: "muted" },
  opted_out: { label: "Startup off", tone: "warn" },
  unsupported: { label: "Unsupported", tone: "muted" },
  unknown: { label: "Can't confirm", tone: "muted" },
  unauthorized: { label: "Sign-in needed", tone: "muted" },
  mismatch: { label: "Channel mismatch", tone: "warn" },
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Initial checkbox state: every ready install, or just the one that opened the review. */
export const initialSelection = (items: readonly PortalOutdatedNode[], only?: string) =>
  items.filter((item) => (only ? installKey(item) === only && isSelectable(item) : defaultSelected(item))).map(installKey);

export function ReviewUpdates({ items, initial, busy, readOnly, onConfirm, onClose }: {
  items: readonly PortalOutdatedNode[];
  initial: readonly string[];
  busy: boolean;
  readOnly?: boolean;
  onConfirm: (selected: PortalOutdatedNode[]) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(() => [...initial]);
  const chosen = useMemo(() => items.filter((item) => selected.includes(installKey(item))), [items, selected]);
  const devices = useMemo(() => {
    const groups = new Map<string, PortalOutdatedNode[]>();
    for (const item of items) groups.set(item.deviceKey, [...(groups.get(item.deviceKey) ?? []), item]);
    return [...groups.values()];
  }, [items]);

  const chosenDevices = new Set(chosen.map((item) => item.deviceKey)).size;
  const byLane = new Map<string, PortalOutdatedNode[]>();
  for (const item of chosen) byLane.set(item.lane, [...(byLane.get(item.lane) ?? []), item]);
  const enabling = chosen.some((item) => item.eligibility === "enable_managed");
  const toggle = (key: string) => setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));

  return (
    <PortalModal open wide className="impact-sheet update-review" title="Review updates" icon="download"
      headerActions={<span className="impact-scope-chip">{plural(items.length, "install")}</span>} onClose={onClose}>
      <div className="modal-body impact-inspector">
        <section className="impact-delta-ribbon" aria-label="Changes">
          <div className="impact-delta-pill is-allow">
            <span className="impact-delta-icon" aria-hidden="true"><PortalIcon name="download" size={13} /></span>
            <span className="impact-delta-label">Updating</span>
            <strong className="impact-delta-transition">{plural(chosen.length, "install")} · {plural(chosenDevices, "device")}</strong>
          </div>
          {[...byLane].map(([lane, group]) => {
            const from = [...new Set(group.map((item) => item.currentVersion))];
            const to = [...new Set(group.map((item) => item.targetVersion))].join(" / ");
            return (
              <div key={lane} className="impact-delta-pill is-allow">
                <span className="impact-delta-label">{LANE_LABEL[lane as keyof typeof LANE_LABEL]}</span>
                <strong className="impact-delta-transition">{from.length === 1 ? `v${from[0]}` : plural(group.length, "install")} → v{to}</strong>
              </div>
            );
          })}
          <div className="impact-delta-pill is-muted">
            <span className="impact-delta-icon" aria-hidden="true"><PortalIcon name="clock" size={13} /></span>
            <span className="impact-delta-label">Restarts when idle</span>
          </div>
          {enabling && (
            <div className="impact-delta-pill is-warn">
              <span className="impact-delta-icon" aria-hidden="true"><PortalIcon name="zap" size={13} /></span>
              <span className="impact-delta-label">Startup at login</span>
              <strong className="impact-delta-transition">Turns on</strong>
            </div>
          )}
        </section>

        <div className="impact-topology">
          {devices.map((group) => {
            const first = group[0]!;
            const online = group.some((item) => item.status === "online");
            const selectedHere = group.filter((item) => selected.includes(installKey(item))).length;
            const eligible = group.filter(isSelectable).length;
            return (
              <section key={first.deviceKey} className={selectedHere ? "impact-topo-node is-flowing" : "impact-topo-node"} aria-label={first.nodeName}>
                <header className="impact-topo-node-head">
                  <div className="impact-device-title">
                    <span className="impact-device-icon" aria-hidden="true"><OsIdentityIcon platform={first.platform} size={14} decorative /></span>
                    <strong>{first.nodeName}</strong>
                  </div>
                  <div className="impact-device-meta">
                    {eligible > 0 && <span className="impact-device-count">{selectedHere} of {eligible} {eligible === 1 ? "install" : "installs"}</span>}
                    <span className={online ? "impact-device-status is-online" : "impact-device-status is-offline"}>
                      <span className="impact-status-dot" aria-hidden="true" />
                      {online ? "Online" : "Offline"}
                    </span>
                  </div>
                </header>
                <div className="impact-topo-rail">
                  <div className="impact-topo-group" role="group" aria-label={`${first.nodeName} installs`}>
                    {group.map((item) => {
                      const key = installKey(item);
                      const pill = PILL[item.eligibility];
                      const on = selected.includes(key);
                      const note = item.reason ?? [item.busy ? "Already updating" : "Restarts when idle",
                        item.activeTabs ? plural(item.activeTabs, "active tab") : ""].filter(Boolean).join(" · ");
                      const copy = (
                        <>
                          <span className="impact-topo-copy">
                            <strong className="impact-topo-name">{LANE_LABEL[item.lane]}</strong>
                            <span className={`impact-state-pill is-${pill.tone}`}>{pill.label}</span>
                          </span>
                          <span className="update-review-detail">
                            <span className="mono">v{item.currentVersion} → v{item.targetVersion}</span>
                            <small>{note}</small>
                          </span>
                        </>
                      );
                      const flow = isSelectable(item) ? (on ? "flowing" : "forked") : "settled";
                      return isSelectable(item) ? (
                        <div key={key} className={`impact-topo-branch is-${flow}`}>
                          <button type="button" role="checkbox" aria-checked={on} aria-label={`${first.nodeName} — ${LANE_LABEL[item.lane]} — ${pill.label}`}
                            className={`impact-topo-row is-interactive is-${flow} ${on ? "is-selected" : "is-unselected"} update-review-row`}
                            onClick={() => toggle(key)}>
                            <span className={`impact-branch-node is-${flow}`} aria-hidden="true" />
                            {copy}
                            <span className="impact-topo-right">
                              <span className="impact-topo-check" aria-hidden="true">{on && <PortalIcon name="check" size={11} />}</span>
                            </span>
                          </button>
                        </div>
                      ) : (
                        <div key={key} className="impact-topo-branch">
                          <div className="impact-topo-row is-static update-review-row" role="group" aria-label={`${first.nodeName} — ${LANE_LABEL[item.lane]} — ${pill.label}`}>
                            <span className="impact-branch-node is-locked" aria-hidden="true" />
                            {copy}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            );
          })}
        </div>

        <div className="impact-modal-actions">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" disabled={busy || readOnly || chosen.length === 0} onClick={() => onConfirm(chosen)}>
            {busy ? "Queuing…" : `Confirm & update (${chosen.length})`}
          </button>
        </div>
      </div>
    </PortalModal>
  );
}

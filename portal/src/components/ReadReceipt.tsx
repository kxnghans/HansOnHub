import { verifiedRead } from "../utils/access";
import type { PortalAuditEvent, PortalSnapshot } from "../types";
import { formatHost } from "../utils/workspace";
import { matchesPolicyOrigin } from "../utils/origin-scope";
import { PortalIcon } from "./Icons";
import { PortalModal } from "./Modals";
import { writeActions } from "../utils/site-policy";

type Props = Pick<PortalSnapshot, "nodes" | "profiles" | "clients" | "policies"> & {
  event: PortalAuditEvent;
  close: () => void;
};

// The event proves a past read. Current policy details may have changed since that read.
export function ReadReceipt({ event, close, nodes, profiles, clients, policies }: Props) {
  const node = nodes.find((n) => n.id === event.nodeId);
  const profile = profiles.find((p) => p.id === event.profileId && p.nodeId === event.nodeId);
  const client = clients.find((c) => c.id === event.clientId && c.nodeId === event.nodeId);
  const origin = event.origin;
  if (!origin || !verifiedRead(event)) return null;

  const active = policies.filter(
    (p) =>
      p.nodeId === event.nodeId &&
      p.profileId === event.profileId &&
      p.clientId === event.clientId &&
      !p.revokedAt &&
      (!p.expiresAt || Date.parse(p.expiresAt) > Date.now()) &&
      matchesPolicyOrigin(p.origin, origin)
  );
  const policy = active.find((p) => p.origin === origin) ?? active[0];
  const writes = policy
    ? new Set(
        writeActions.map(
          (key) =>
            policy.actionRules?.[key] ??
            (policy.interactMode === "approve" ? "ask" : policy.interactMode === "allow" ? "auto" : "block")
        )
      )
    : null;
  const writeLabel = !writes
    ? "Check Policies"
    : writes.size > 1
      ? "Custom"
      : writes.has("block")
        ? "Blocked"
        : writes.has("ask")
          ? "Ask"
          : "Auto";

  return (
    <PortalModal open icon="check" title="Read verified" onClose={close}>
      <div className="modal-body">
        <div className="modal-section-card">
          <div className="site-review-head">
            <div className="person">
              <strong className="mono">{formatHost(origin)}</strong>
              <small>{client?.name ?? "AI client"}</small>
            </div>
            <span className="badge is-good">
              <PortalIcon name="check" size={11} />
              Verified read
            </span>
          </div>

          <dl className="kv-list is-compact">
            <div className="kv-row">
              <dt className="kv-label">Read &amp; navigate</dt>
              <dd className="kv-value">Allowed</dd>
            </div>
            <div className="kv-row">
              <dt className="kv-label">Current write policy</dt>
              <dd className="kv-value">{writeLabel}</dd>
            </div>
            <div className="kv-row">
              <dt className="kv-label">Device</dt>
              <dd className="kv-value">{node?.name ?? "Device unavailable"}</dd>
            </div>
            <div className="kv-row">
              <dt className="kv-label">Profile</dt>
              <dd className="kv-value">{profile?.name ?? "Profile unavailable"}</dd>
            </div>
            <div className="kv-row">
              <dt className="kv-label">Verified at</dt>
              <dd className="kv-value mono">{new Date(event.ts).toLocaleString()}</dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="modal-footer-actions">
        <button type="button" className="btn-primary w-full" onClick={close}>
          Back to workspace
        </button>
      </div>
    </PortalModal>
  );
}

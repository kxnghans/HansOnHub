import { verifiedRead } from "../utils/access";
import type { PortalAuditEvent, PortalSnapshot } from "../types";
import { formatHost } from "../utils/workspace";
import { matchesPolicyOrigin } from "../utils/origin-scope";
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
        <p>The page opened on the selected browser profile.</p>
        <div className="line-row">
          <div className="person">
            <strong>{formatHost(origin)}</strong>
            <small>{client?.name ?? "AI client"}</small>
          </div>
          <span className="badge">Read-only</span>
        </div>
        <div className="line-row">
          Read &amp; navigate <strong>Allowed</strong>
        </div>
        <div className="line-row">
          Writes · current policy <strong>{writeLabel}</strong>
        </div>
        <details className="connection" open>
          <summary>View details</summary>
          <div className="line-row">
            {node?.name ?? "Device unavailable"}
            <span>{profile?.name ?? "Profile unavailable"}</span>
          </div>
          <small>{new Date(event.ts).toLocaleString()}</small>
        </details>
        <button type="button" className="btn-primary" onClick={close}>
          Back to workspace
        </button>
      </div>
    </PortalModal>
  );
}

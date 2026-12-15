import { useEffect, useState, type ReactNode } from "react";
import { BYO_TUNNELS } from "../data/catalog";
import type {
  CascadeLevel,
  PermissionTier,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalProfile,
} from "../types";
import { PortalIcon } from "./Icons";
import { McpConnectBox } from "./McpConnectBox";
import { SegmentedControl } from "./SegmentedControl";

export function PortalModal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <h3 className="card-title">{title}</h3>
          <button type="button" className="icon-btn" aria-label="Close dialog" onClick={onClose}>
            <PortalIcon name="close" size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function AddSiteModal({
  open,
  onClose,
  nodes,
  profiles,
  clients,
  defaultProfileKey,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  nodes: PortalNode[];
  profiles: PortalProfile[];
  clients: PortalClient[];
  defaultProfileKey: string;
  onSubmit: (input: {
    clientId: string;
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    nodeId?: string;
  }) => Promise<void>;
}) {
  const activeClients = clients.filter((c) => !c.revokedAt);
  const firstProfileKey = profiles[0] ? `${profiles[0].nodeId ?? ""}::${profiles[0].id}` : "";
  const [profileKey, setProfileKey] = useState(defaultProfileKey || firstProfileKey);
  const [clientId, setClientId] = useState(activeClients[0]?.id ?? "default");
  const [origin, setOrigin] = useState("https://");
  const [interactMode, setInteractMode] = useState<"allow" | "approve" | "deny">("approve");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      const nextKey = defaultProfileKey || firstProfileKey;
      setProfileKey(nextKey);
      const selected = profiles.find((p) => `${p.nodeId ?? ""}::${p.id}` === nextKey);
      const matchingClient =
        activeClients.find((c) => !selected?.nodeId || c.nodeId === selected.nodeId) ??
        activeClients[0];
      setClientId(matchingClient?.id ?? "default");
      setOrigin("https://");
      setInteractMode("approve");
    }
  }, [open, defaultProfileKey, firstProfileKey]);

  const nodeNameById = new Map(nodes.map((n) => [n.id, n.name]));

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = origin.trim();
    const selectedProfile = profiles.find((p) => `${p.nodeId ?? ""}::${p.id}` === profileKey);
    if (!trimmed || trimmed === "https://" || !selectedProfile) {
      return;
    }
    setSaving(true);
    try {
      await onSubmit({
        clientId: clientId || "default",
        profileId: selectedProfile.id,
        origin: trimmed,
        interactMode,
        nodeId: selectedProfile.nodeId,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <PortalModal open={open} title="Add site rule" onClose={onClose}>
      <form className="modal-body" onSubmit={handleSave}>
        <label className="field-group">
          <span className="field-label">Site origin</span>
          <input
            className="text-input mono"
            type="url"
            required
            placeholder="https://github.com"
            value={origin}
            onChange={(e) => setOrigin(e.target.value)}
          />
        </label>

        <div className="field-row-2">
          <label className="field-group">
            <span className="field-label">Browser profile</span>
            <select
              className="select-input"
              value={profileKey}
              onChange={(e) => setProfileKey(e.target.value)}
            >
              {profiles.map((p) => {
                const key = `${p.nodeId ?? ""}::${p.id}`;
                const machineName = p.nodeId ? nodeNameById.get(p.nodeId) : null;
                return (
                  <option key={key} value={key}>
                    {machineName && nodes.length > 1 ? `${p.name} (${machineName})` : p.name}
                  </option>
                );
              })}
            </select>
          </label>

          <label className="field-group">
            <span className="field-label">AI client</span>
            <select
              className="select-input"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            >
              {activeClients.length === 0 ? (
                <option value="default">All connected clients</option>
              ) : (
                activeClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))
              )}
            </select>
          </label>
        </div>

        <div className="field-group">
          <span className="field-label">Initial permission</span>
          <SegmentedControl
            ariaLabel="Initial permission"
            role="radiogroup"
            display="text-only"
            size="sm"
            equalWidth
            value={interactMode}
            onChange={setInteractMode}
            options={[
              { value: "allow", label: "Auto", tone: "allow" },
              { value: "approve", label: "Ask (Default)", tone: "approve" },
              { value: "deny", label: "Deny", tone: "deny" },
            ]}
          />
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving || profiles.length === 0}>
            {saving ? "Saving..." : "Save site rule"}
          </button>
        </div>
      </form>
    </PortalModal>
  );
}

export function AddCascadeRuleModal({
  open,
  onClose,
  nodes,
  profiles,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  nodes: PortalNode[];
  profiles: PortalProfile[];
  onSubmit: (input: {
    scopeLevel: CascadeLevel;
    nodeId?: string | null;
    profileId?: string | null;
    origin?: string | null;
    actionCategory?: string | null;
    tier: PermissionTier;
    locked: boolean;
    note?: string | null;
  }) => Promise<void>;
}) {
  const [scopeLevel, setScopeLevel] = useState<CascadeLevel>("origin");
  const [nodeId, setNodeId] = useState("");
  const [profileId, setProfileId] = useState("");
  const [origin, setOrigin] = useState("");
  const [actionCategory, setActionCategory] = useState("");
  const [tier, setTier] = useState<PermissionTier>("ask");
  const [locked, setLocked] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await onSubmit({
        scopeLevel,
        nodeId: scopeLevel === "node" && nodeId ? nodeId : null,
        profileId: scopeLevel === "profile" && profileId ? profileId : null,
        origin: (scopeLevel === "origin" || scopeLevel === "action") && origin.trim() ? origin.trim() : null,
        actionCategory: scopeLevel === "action" && actionCategory.trim() ? actionCategory.trim() : null,
        tier,
        locked,
        note: note.trim() || null,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <PortalModal open={open} title="Add cascade rule" onClose={onClose}>
      <form className="modal-body" onSubmit={handleSubmit}>
        <div className="field-row-2">
          <label className="field-group">
            <span className="field-label">Cascade level</span>
            <select
              className="select-input"
              value={scopeLevel}
              onChange={(e) => setScopeLevel(e.target.value as CascadeLevel)}
            >
              <option value="global_org">1 · Global</option>
              <option value="node">2 · Node</option>
              <option value="profile">3 · Profile</option>
              <option value="origin">4 · Domain</option>
              <option value="action">5 · Action</option>
            </select>
          </label>

          <label className="field-group">
            <span className="field-label">Permission tier</span>
            <select
              className="select-input"
              value={tier}
              onChange={(e) => setTier(e.target.value as PermissionTier)}
            >
              <option value="auto">Auto</option>
              <option value="ask">Ask</option>
              <option value="block">Block</option>
            </select>
          </label>
        </div>

        {scopeLevel === "node" && (
          <label className="field-group">
            <span className="field-label">Paired machine</span>
            <select className="select-input" value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
              <option value="">Select machine</option>
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {scopeLevel === "profile" && (
          <label className="field-group">
            <span className="field-label">Browser profile</span>
            <select
              className="select-input"
              value={profileId}
              onChange={(e) => setProfileId(e.target.value)}
            >
              <option value="">Select profile</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {(scopeLevel === "origin" || scopeLevel === "action") && (
          <label className="field-group">
            <span className="field-label">Origin pattern</span>
            <input
              className="text-input mono"
              placeholder="https://billing.stripe.com"
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
            />
          </label>
        )}

        {scopeLevel === "action" && (
          <label className="field-group">
            <span className="field-label">Action category</span>
            <input
              className="text-input mono"
              placeholder="form_submit, click_destructive, file_upload"
              value={actionCategory}
              onChange={(e) => setActionCategory(e.target.value)}
            />
          </label>
        )}

        <label className="field-group">
          <span className="field-label">Reason or note (optional)</span>
          <input
            className="text-input"
            placeholder="Require explicit tap before submitting billing forms"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={locked}
            onChange={(e) => setLocked(e.target.checked)}
          />
          <span>Lock rule (cannot be weakened by lower cascade levels)</span>
        </label>

        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? "Saving..." : "Save rule"}
          </button>
        </div>
      </form>
    </PortalModal>
  );
}

export function ConnectClientModal({
  open,
  onClose,
  mode,
  endpoint,
  onCopy,
  onCreateLocalClient,
}: {
  open: boolean;
  onClose: () => void;
  mode: PortalMode;
  endpoint: string;
  onCopy: (text: string, label: string) => void;
  onCreateLocalClient?: (name: string) => Promise<string | undefined>;
}) {
  const [clientName, setClientName] = useState("");
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const handleIssue = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onCreateLocalClient || !clientName.trim()) {
      return;
    }
    setCreating(true);
    try {
      const token = await onCreateLocalClient(clientName.trim());
      if (token) {
        setIssuedToken(token);
      }
      setClientName("");
    } finally {
      setCreating(false);
    }
  };

  return (
    <PortalModal open={open} title="Connect an AI client" onClose={onClose}>
      <div className="modal-body">
        <p className="card-sub">
          Point any MCP-compatible client at your HansOnHub gateway endpoint, or paste the setup prompt directly into your AI assistant.
        </p>

        <McpConnectBox endpoint={endpoint} onCopy={onCopy} />

        {mode === "local" && onCreateLocalClient && (
          <form className="local-token-form" onSubmit={handleIssue}>
            <span className="field-label">Issue a local bearer token</span>
            <div className="inline-form">
              <input
                className="text-input"
                placeholder="Client name (e.g. Claude Desktop)"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
              />
              <button type="submit" className="btn-primary btn-sm" disabled={creating}>
                {creating ? "Creating..." : "Create token"}
              </button>
            </div>
            {issuedToken && (
              <div className="inline-alert is-good">
                <span className="mono-truncate">{issuedToken}</span>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => onCopy(issuedToken, "Local client token")}
                >
                  Copy
                </button>
              </div>
            )}
          </form>
        )}
      </div>
    </PortalModal>
  );
}

export function ByoTunnelPanel({
  onCopy,
}: {
  onCopy: (text: string, label: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>(BYO_TUNNELS[0].id);
  const active = BYO_TUNNELS.find((item) => item.id === selectedId) ?? BYO_TUNNELS[0];

  return (
    <details className="disclosure-card">
      <summary className="disclosure-summary">
        <div>
          <strong>Self-hosted BYO tunnels</strong>
          <span className="card-sub">
            Tailscale, Cloudflare Tunnel, ngrok, or a custom HTTPS URL stay free and uncapped forever.
          </span>
        </div>
        <PortalIcon name="chevronDown" size={16} className="disclosure-caret" />
      </summary>
      <div className="disclosure-body">
        <SegmentedControl
          ariaLabel="BYO tunnel providers"
          role="tablist"
          display="text-only"
          size="sm"
          value={selectedId}
          onChange={setSelectedId}
          options={BYO_TUNNELS.map((tunnel) => ({
            value: tunnel.id,
            label: tunnel.name,
            tone: "accent",
          }))}
        />
        <div className="cmd-well">
          <code>{active.cmd}</code>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => onCopy(active.cmd, `${active.name} command`)}
          >
            <PortalIcon name="copy" size={14} />
            <span>Copy</span>
          </button>
        </div>
      </div>
    </details>
  );
}

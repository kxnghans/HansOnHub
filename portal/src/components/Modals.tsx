import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { BYO_TUNNELS } from "../data/catalog";
import type { CascadeLevel, PermissionTier, PortalMode, PortalNode, PortalProfile } from "../types";
import { formatPortalError } from "../utils/errors";
import { PortalIcon, type IconName } from "./Icons";
import { McpConnectBox } from "./McpConnectBox";
import { SegmentedControl } from "./SegmentedControl";

export function PortalModal({
  open,
  title,
  icon,
  wide,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  icon?: IconName;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) {
      return;
    }
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    dialog.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
      if (event.key !== "Tab" || !dialog.current) return;
      const items = Array.from(
        dialog.current.querySelectorAll<HTMLElement>(
          "button:enabled, input:enabled, select:enabled, textarea:enabled, summary, a[href]"
        )
      ).filter((el) => el.getClientRects().length);
      const first = items[0],
        last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      returnFocusRef.current?.focus?.();
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return createPortal(
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className={wide ? "modal-card modal-wide" : "modal-card"}
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-group">
            {icon && (
              <span className="modal-icon-bay" aria-hidden="true">
                <PortalIcon name={icon} size={15} />
              </span>
            )}
            <h3 id={titleId} className="card-title">
              {title}
            </h3>
          </div>
          <button type="button" className="icon-btn" aria-label="Close dialog" onClick={onClose}>
            <PortalIcon name="close" size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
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
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
    }
  }, [open]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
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
    } catch (err) {
      setError(formatPortalError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <PortalModal open={open} title="Add cascade rule" icon="shield" onClose={onClose}>
      <form className="modal-body" onSubmit={handleSubmit}>
        <div className="field-row-2">
          <label className="field-group">
            <span className="field-label">Cascade level</span>
            <div className="styled-select-shell">
              <select
                className="select-input"
                value={scopeLevel}
                onChange={(e) => setScopeLevel(e.target.value as CascadeLevel)}
              >
                <option value="global_org">1 · Global</option>
                <option value="node">2 · Machine</option>
                <option value="profile">3 · Profile</option>
                <option value="origin">4 · Site</option>
                <option value="action">5 · Action</option>
              </select>
              <PortalIcon name="chevronDown" size={14} className="select-chevron" />
            </div>
          </label>

          <label className="field-group">
            <span className="field-label">Permission tier</span>
            <div className="styled-select-shell">
              <select
                className="select-input"
                value={tier}
                onChange={(e) => setTier(e.target.value as PermissionTier)}
              >
                <option value="auto">Auto</option>
                <option value="ask">Ask</option>
                <option value="block">Block</option>
              </select>
              <PortalIcon name="chevronDown" size={14} className="select-chevron" />
            </div>
          </label>
        </div>

        {scopeLevel === "node" && (
          <label className="field-group">
            <span className="field-label">Paired machine</span>
            <div className="styled-select-shell">
              <select className="select-input" value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
                <option value="">Select machine</option>
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
              <PortalIcon name="chevronDown" size={14} className="select-chevron" />
            </div>
          </label>
        )}

        {scopeLevel === "profile" && (
          <label className="field-group">
            <span className="field-label">Browser profile</span>
            <div className="styled-select-shell">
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
              <PortalIcon name="chevronDown" size={14} className="select-chevron" />
            </div>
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
          <input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} />
          <span>Lock rule (cannot be weakened by lower cascade levels)</span>
        </label>

        {error && (
          <div className="inline-alert is-danger" role="alert">
            {error}
          </div>
        )}

        <div className="modal-footer">
          <button type="button" className="btn-ghost" onClick={onClose}>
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
    <PortalModal open={open} title="Connect an AI client" icon="terminal" onClose={onClose}>
      <div className="modal-body">
        <p className="card-sub">
          Point any MCP-compatible client at your HansOnHub gateway endpoint, or paste the setup prompt
          directly into your AI assistant.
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

export function ByoTunnelPanel({ onCopy }: { onCopy: (text: string, label: string) => void }) {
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
          className="byo-tunnel-seg"
          ariaLabel="BYO tunnel providers"
          role="tablist"
          display="text-only"
          size="sm"
          value={selectedId}
          onChange={setSelectedId}
          options={BYO_TUNNELS.map((tunnel) => ({
            value: tunnel.id,
            label: tunnel.shortLabel,
            title: tunnel.name,
            ariaLabel: tunnel.name,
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

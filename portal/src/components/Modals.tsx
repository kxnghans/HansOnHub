import { AgentPromptPreview } from "./AgentPromptPreview";
import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { buildCommandAgentPrompt, BYO_TUNNELS } from "../data/catalog";
import type { PortalMode } from "../types";
import { PortalIcon, type IconName } from "./Icons";
import { McpConnectBox } from "./McpConnectBox";
import { SegmentedControl } from "./SegmentedControl";

export function PortalModal({
  open,
  title,
  icon,
  wide,
  fullscreen,
  className,
  headerActions,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  icon?: IconName;
  wide?: boolean;
  fullscreen?: boolean;
  className?: string;
  headerActions?: ReactNode;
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
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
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
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      returnFocusRef.current?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) {
    return null;
  }

  const backdropClass = fullscreen ? "modal-backdrop is-fullscreen" : "modal-backdrop";
  const cardClass = [
    "modal-card",
    wide ? "modal-wide" : "",
    fullscreen ? "is-fullscreen" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return createPortal(
    <div className={backdropClass} onClick={onClose} role="presentation">
      <div
        className={cardClass}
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
          <div className="modal-header-actions">
            {headerActions}
            <button type="button" className="icon-btn" aria-label="Close dialog" onClick={onClose}>
              <PortalIcon name="close" size={16} />
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>,
    document.body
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
          Connect any MCP client to your endpoint, or paste the setup prompt into your assistant.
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
                {creating ? "Creating…" : "Create token"}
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
  const [viewMode, setViewMode] = useState<"cli" | "prompt">("cli");
  const active = BYO_TUNNELS.find((item) => item.id === selectedId) ?? BYO_TUNNELS[0];
  const tunnelAction = `Help me set up direct HansOnHub access through ${active.name}.`;
  const tunnelPrompt = buildCommandAgentPrompt(tunnelAction, active.cmd);

  return (
    <section className="panel-card" aria-labelledby="custom-tunnel-heading">
      <div>
        <h2 className="card-title" id="custom-tunnel-heading">Custom tunnel</h2>
        <p className="card-sub">Direct self-hosted access via Tailscale, Cloudflare, or ngrok.</p>
      </div>
      <details className="disclosure-card">
        <summary className="disclosure-summary">
          <strong>Set up network</strong>
          <PortalIcon name="chevronDown" size={16} className="disclosure-caret" />
        </summary>
        <div className="disclosure-body">
          <div className="byo-tunnel-controls">
            <SegmentedControl
              className="byo-tunnel-seg"
              ariaLabel="Custom tunnel providers"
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
            <SegmentedControl
              className="byo-mode-seg"
              ariaLabel="Custom tunnel format"
              role="tablist"
              display="icon-text"
              size="sm"
              equalWidth
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: "cli", label: "CLI", icon: "terminal", tone: "accent" },
                { value: "prompt", label: "Agent prompt", icon: "zap", tone: "accent" },
              ]}
            />
          </div>
          {viewMode === "cli" ? (
            <div key={`${selectedId}-cli`} className="cmd-well portal-swap-in">
              <code>{active.cmd}</code>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onCopy(active.cmd, active.name)}
              >
                <PortalIcon name="copy" size={14} />
                <span>Copy</span>
              </button>
            </div>
          ) : (
            <div key={`${selectedId}-prompt`} className="code-well mcp-prompt-well portal-swap-in">
              <AgentPromptPreview
                lead={`Help me set up direct HansOnHub access through ${active.name}:`}
                steps={[
                  {
                    title: "Verify target",
                    body: "Confirm the intended device and tunnel prerequisites first.",
                  },
                  {
                    title: "Run command",
                    body: <code className="prompt-inline-code">{active.cmd}</code>,
                  },
                  {
                    title: "Guardrails",
                    body: "Explain and ask approval before changing network or device permissions, and never ask for raw credentials or tokens.",
                  },
                ]}
              />
              <div className="code-well-actions">
                <button
                  type="button"
                  className="btn-primary btn-sm copy-corner"
                  onClick={() => onCopy(tunnelPrompt, `${active.name} agent prompt`)}
                >
                  <PortalIcon name="copy" size={14} />
                  <span>Copy prompt</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}

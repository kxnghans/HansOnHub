import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { BYO_TUNNELS } from "../data/catalog";
import type {
  CascadeLevel,
  PermissionTier,
  PortalAdapter,
  PortalClient,
  PresetSelection,
  PortalMode,
  PortalNode,
  PortalProfile,
} from "../types";
import { formatPortalError } from "../utils/errors";
import { deriveWildcardBaseOrigin, formatSiteDisplayHost } from "../utils/origin-scope";
import { getActiveHubClients, normalizeSiteOriginInput } from "../utils/workspace";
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

  useEffect(() => {
    if (!open) {
      return;
    }
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      returnFocusRef.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className={wide ? "modal-card modal-wide" : "modal-card"}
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
  adapter,
  onApplyPreset,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  nodes: PortalNode[];
  profiles: PortalProfile[];
  clients: PortalClient[];
  defaultProfileKey: string;
  adapter: PortalAdapter;
  onApplyPreset: (input: PresetSelection) => Promise<void>;
  onSubmit: (input: {
    clientIds: string[];
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    nodeId?: string;
  }) => Promise<void>;
}) {
  const firstProfileKey = profiles[0] ? `${profiles[0].nodeId ?? ""}::${profiles[0].id}` : "";
  const [profileKey, setProfileKey] = useState(defaultProfileKey || firstProfileKey);
  const [changingProfile, setChangingProfile] = useState(false);
  const [clientSelection, setClientSelection] = useState("__all__");
  const [hostInput, setHostInput] = useState("");
  const [scopeMode, setScopeMode] = useState<"exact" | "wildcard">("wildcard");
  const [mode, setMode] = useState<"site" | "pack">("site");
  const [presets, setPresets] = useState<readonly PresetSelection["preset"][]>([]);
  const [presetId, setPresetId] = useState("");
  const preset = presets.find((item) => item.id === presetId);
  const [interactMode, setInteractMode] = useState<"allow" | "approve" | "deny">("approve");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const originInputRef = useRef<HTMLInputElement | null>(null);

  const nodeNameById = useMemo(() => new Map(nodes.map((n) => [n.id, n.name])), [nodes]);
  const selectedProfile = useMemo(
    () => profiles.find((p) => `${p.nodeId ?? ""}::${p.id}` === profileKey) ?? profiles[0] ?? null,
    [profiles, profileKey]
  );

  /* Active non-revoked real AI clients scoped to the selected profile's machine. */
  const scopedClients = useMemo(
    () => getActiveHubClients(clients, selectedProfile?.nodeId),
    [clients, selectedProfile]
  );

  useEffect(() => {
    if (!open) return;
    const nextKey = defaultProfileKey || firstProfileKey;
    setProfileKey(nextKey);
    setChangingProfile(false);
    setClientSelection("__all__");
    setHostInput("");
    setScopeMode("wildcard");
    setMode("site");
    setPresetId("");
    setInteractMode("approve");
    setError(null);
    const timer = window.setTimeout(() => originInputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [open, defaultProfileKey, firstProfileKey]);

  /* Keep explicit single-client selections valid if the owning machine changes. */
  useEffect(() => {
    if (!open || clientSelection === "__all__") return;
    if (!scopedClients.some((c) => c.id === clientSelection)) {
      setClientSelection("__all__");
    }
  }, [open, scopedClients, clientSelection]);

  const parsedPreview = useMemo(() => {
    if (!hostInput.trim()) return null;
    return normalizeSiteOriginInput(hostInput);
  }, [hostInput]);

  const wildcardSuggestion = useMemo(() => {
    if (!parsedPreview?.ok || parsedPreview.isWildcard) return null;
    return deriveWildcardBaseOrigin(parsedPreview.origin);
  }, [parsedPreview]);

  useEffect(() => {
    if (!open || mode !== "pack") return;
    let current = true;
    void adapter.listPresets().then((catalog) => {
      if (!current) return;
      const packs = catalog.filter((item) => item.primaryOrigin.startsWith("https://*."));
      setPresets(packs);
      setPresetId((id) => packs.some((item) => item.id === id) ? id : packs[0]?.id ?? "");
      if (!packs.length) setError("No ecosystem packs available.");
    }).catch((err) => {
      if (current) setError(formatPortalError(err));
    });
    return () => { current = false; };
  }, [adapter, open, mode]);

  const selectedClients = clientSelection === "__all__"
    ? scopedClients : scopedClients.filter((client) => client.id === clientSelection);
  const hasTypedScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(hostInput.trim());

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedProfile) {
      setError("Select a browser profile before saving a site rule.");
      return;
    }
    if (mode === "pack" && (!preset || !selectedClients.length)) {
      setError("Select a pack and at least one active client.");
      return;
    }
    const selection = {
      clientIds: selectedClients.length ? selectedClients.map((client) => client.id) : ["default"],
      profileId: selectedProfile.id,
      nodeId: selectedProfile.nodeId,
      interactMode,
    };
    setError(null);
    setSaving(true);
    try {
      if (mode === "pack" && preset) {
        await onApplyPreset({ ...selection, preset });
      } else {
        const parsed = normalizeSiteOriginInput(hostInput);
        if (!parsed.ok) {
          setError(parsed.error);
          originInputRef.current?.focus();
          return;
        }
        const origin = scopeMode === "wildcard" && wildcardSuggestion ? wildcardSuggestion : parsed.origin;
        await onSubmit({ ...selection, origin });
      }
      onClose();
    } catch (err) {
      setError(formatPortalError(err));
    } finally {
      setSaving(false);
    }
  };

  const selectedMachineName = selectedProfile?.nodeId
    ? nodeNameById.get(selectedProfile.nodeId) ?? null
    : null;

  return (
    <PortalModal open={open} title="Add site rule" icon="globe" onClose={onClose}>
      <form className="modal-body" onSubmit={handleSave} noValidate>
        <SegmentedControl
          ariaLabel="Rule type"
          role="radiogroup"
          size="sm"
          equalWidth
          value={mode}
          onChange={(next) => {
            setMode(next);
            setInteractMode("approve");
            setError(null);
          }}
          options={[
            { value: "site", label: "Single site" },
            { value: "pack", label: "Ecosystem packs" },
          ]}
        />
        {mode === "pack" ? (
          <label className="field-group">
            <span className="field-label">Ecosystem pack</span>
            <select className="select-input" value={presetId} onChange={(e) => setPresetId(e.target.value)}>
              {presets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            {preset && (
              <span className="field-hint pack-preview">
                {[preset.primaryOrigin, ...preset.companionOrigins].map((origin) => (
                  <span key={origin} className="mono">{origin}<br /></span>
                ))}
                {preset.id === "google-apps" && "Google wildcards include user-hosted content."}
              </span>
            )}
          </label>
        ) : (
          <>
            <div className="field-group">
              <label className="field-label" htmlFor="add-site-origin-input">
                Site or domain
              </label>
              <div className={error ? "origin-well has-error" : "origin-well"}>
                {!hasTypedScheme && (
                  <span className="origin-prefix" aria-hidden="true">
                    https://
                  </span>
                )}
                <input
                  ref={originInputRef}
                  id="add-site-origin-input"
                  className="origin-well-input"
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="github.com or *.google.com"
                  value={hostInput}
                  onChange={(e) => {
                    setHostInput(e.target.value);
                    // Pasting a path on the same host must not widen an explicit exact choice.
                    const next = normalizeSiteOriginInput(e.target.value);
                    if (!next.ok || !parsedPreview?.ok || next.origin !== parsedPreview.origin) {
                      setScopeMode("wildcard");
                    }
                    if (error) setError(null);
                  }}
                />
              </div>
              {parsedPreview?.ok && parsedPreview.hadPath && (
                <span className="field-hint">
                  Applies to <strong className="mono">
                    {scopeMode === "wildcard" && wildcardSuggestion ? wildcardSuggestion : parsedPreview.origin}
                  </strong>
                </span>
              )}
            </div>

            {wildcardSuggestion && parsedPreview?.ok && (
              <div className="field-group">
                <span className="field-label">Domain scope</span>
                <SegmentedControl
                  className="scope-seg"
                  ariaLabel="Domain scope"
                  role="radiogroup"
                  display="text-only"
                  size="sm"
                  equalWidth
                  value={scopeMode}
                  onChange={setScopeMode}
                  options={[
                    { value: "wildcard", label: formatSiteDisplayHost(wildcardSuggestion), tone: "accent" },
                    { value: "exact", label: parsedPreview.host, tone: "accent" },
                  ]}
                />
              </div>
            )}
          </>
        )}

        <div className="field-group">
          <span className="field-label">Browser profile</span>
          {selectedProfile && !changingProfile ? (
            <div className="profile-context-row">
              <div className="profile-context-meta">
                <strong className="profile-context-name">{selectedProfile.name}</strong>
                {selectedMachineName && (
                  <span className="profile-context-machine">{selectedMachineName}</span>
                )}
              </div>
              {profiles.length > 1 && (
                <button
                  type="button"
                  className="profile-context-change"
                  onClick={() => setChangingProfile(true)}
                >
                  Change
                </button>
              )}
            </div>
          ) : (
            <div className="styled-select-shell">
              <select
                className="select-input"
                aria-label="Browser profile"
                value={profileKey}
                onChange={(e) => {
                  setProfileKey(e.target.value);
                  setChangingProfile(false);
                }}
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
              <PortalIcon name="chevronDown" size={14} className="select-chevron" />
            </div>
          )}
        </div>

        <label className="field-group">
          <span className="field-label">AI clients</span>
          <div className="styled-select-shell">
            <select
              className="select-input"
              value={clientSelection}
              onChange={(e) => setClientSelection(e.target.value)}
            >
              <option value="__all__">
                {scopedClients.length > 1
                  ? `All AI clients (${scopedClients.length})`
                  : "All AI clients"}
              </option>
              {scopedClients.map((c) => (
                <option key={c.id} value={c.id}>
                  Only {c.name}
                </option>
              ))}
            </select>
            <PortalIcon name="chevronDown" size={14} className="select-chevron" />
          </div>
        </label>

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
              { value: "approve", label: "Ask", tone: "approve" },
              { value: "deny", label: "Deny", tone: "deny" },
            ]}
          />
        </div>

        {mode === "pack" && (
          <div className="field-hint pack-preview" aria-live="polite">
            {selectedClients.length ? (
              <>
                <strong>{interactMode === "approve" ? "Ask" : interactMode === "allow" ? "Auto" : "Deny"}</strong>
                {" for "}{selectedClients.map((client) => client.name).join(", ")}. Existing rules stay unchanged.
              </>
            ) : "Connect an AI client to apply a pack."}
          </div>
        )}

        {error && (
          <div className="inline-alert is-danger" role="alert">
            {error}
          </div>
        )}

        <div className="modal-footer">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving || !profiles.length || (mode === "pack" && (!preset || !selectedClients.length))}>
            {saving ? "Saving…" : mode === "pack" ? "Apply pack" : "Save site rule"}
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
          <input
            type="checkbox"
            checked={locked}
            onChange={(e) => setLocked(e.target.checked)}
          />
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

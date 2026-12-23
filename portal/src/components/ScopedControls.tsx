import type { Scope } from "./ScopePicker";
import { SegmentedControl } from "./SegmentedControl";
import { PortalIcon } from "./Icons";
import type {
  PermissionsPreset,
  TriStatePermission,
  PortalSnapshot,
  PortalAdapter,
  ControlState,
} from "../types";
import { useEffect, useRef, useState } from "react";
import type { KeepAwakeMode, RunInBackgroundMode } from "../../../src/contracts/controls";
import { resolveControls } from "../../../src/contracts/resolve-controls";
import { ControlImpact } from "./ControlImpact";
import { agentActionsPreset, writeAgentActions, type AgentActionsPreset } from "../utils/agent-actions";
import { sanitizeControlsForDaemon, supportsExtendedControls } from "../utils/controls-compat";
import { jsonEqual } from "../utils/snapshot-diff";

const SLIDE_BEFORE_MODAL_MS = 220;

type PermissionBooleanKey =
  | "strictMode"
  | "read"
  | "write"
  | "files"
  | "submitAndDelete";

type Props = Pick<
  PortalSnapshot,
  "nodes" | "profiles" | "policies" | "clients" | "status"
> & {
  selection: Scope;
  adapter: PortalAdapter;
  onStrictModeChange?: (strictMode: boolean) => void;
  refresh: () => void;
};

interface PermissionBundle {
  strictMode: boolean;
  read: boolean;
  write: boolean;
  files: boolean;
  submitAndDelete: boolean;
}

const PRESET_BUNDLES: Record<Exclude<PermissionsPreset, "custom">, PermissionBundle> = {
  block: {
    strictMode: true,
    read: true,
    write: false,
    files: false,
    submitAndDelete: false,
  },
  ask: {
    strictMode: false,
    read: true,
    write: true,
    files: false,
    submitAndDelete: false,
  },
  allow: {
    strictMode: false,
    read: true,
    write: true,
    files: true,
    submitAndDelete: true,
  },
};

function matchesBundle(current: PermissionBundle, target: PermissionBundle): boolean {
  return (
    current.strictMode === target.strictMode &&
    current.read === target.read &&
    current.write === target.write &&
    current.files === target.files &&
    current.submitAndDelete === target.submitAndDelete
  );
}

function derivePreset(current: PermissionBundle, forcedCustom: boolean): PermissionsPreset {
  if (forcedCustom) return "custom";
  if (matchesBundle(current, PRESET_BUNDLES.block)) return "block";
  if (matchesBundle(current, PRESET_BUNDLES.ask)) return "ask";
  if (matchesBundle(current, PRESET_BUNDLES.allow)) return "allow";
  return "custom";
}

export function ScopedControls({
  selection,
  adapter,
  nodes,
  profiles,
  policies,
  clients,
  status,
  onStrictModeChange,
  refresh,
}: Props) {
  const { node: nodeId, profile: profileId, level: scope } = selection;
  const [states, setStates] = useState<Record<string, ControlState>>({});
  const [draft, setDraft] = useState<typeof states>();
  const [impactOpen, setImpactOpen] = useState(false);
  const impactTimerRef = useRef<number | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [generation, reload] = useState(0);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [agentDetailsOpen, setAgentDetailsOpen] = useState(false);
  const [agentCustomScope, setAgentCustomScope] = useState<string | null>(null);
  const [customActiveScope, setCustomActiveScope] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (impactTimerRef.current !== null) {
        window.clearTimeout(impactTimerRef.current);
      }
    };
  }, []);

  const node = nodes.find((n) => n.id === nodeId) ?? nodes[0];
  const local = adapter.mode === "local";
  const id = node?.id ?? "";
  const available = profiles.filter((p) => p.nodeId === id);
  const profile = available.find((p) => p.id === profileId);
  const key = nodes.map((n) => n.id).join(",");
  const pending = Object.values(states).some((s) => s.applied !== undefined && s.applied !== s.revision);
  const scopeExtKey =
    scope === "profile" && profile ? `profile:${id}:${profile.id}` : scope === "node" ? `node:${id}` : "hub";

  useEffect(() => {
    let current = true;
    if (!key) return;
    void Promise.all(
      key.split(",").map(async (nodeKey) => {
        const state = await adapter.readControls?.(nodeKey);
        const initial: ControlState = {
          revision: 0,
          controls: {
            hub: {},
            node: {},
            advanced: [],
            grants: [],
            profiles: Object.fromEntries(
              profiles
                .filter((p) => p.nodeId === nodeKey)
                .map((p) => [
                  p.id,
                  {
                    autoLaunch: !!p.autoLaunch,
                    files: !!p.stagingEnabled,
                  },
                ])
            ),
          },
        };
        return [nodeKey, state ?? initial] as const;
      })
    )
      .then((rows) => {
        if (!current) return;
        const nextStates = Object.fromEntries(rows);
        setStates((prev) => (jsonEqual(prev, nextStates) ? prev : nextStates));
      })
      .catch(() => {
        if (current) setMessage("Controls unavailable. Check device sync.");
      });
    const timer = pending ? window.setTimeout(() => reload((n) => n + 1), 5000) : undefined;
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [key, adapter, generation, pending]);

  const committedControls = states[id]?.controls;
  const controls = draft?.[id]?.controls ?? committedControls;
  const atScope = (c: ControlState["controls"]) =>
    scope === "profile" && profile
      ? resolveControls(c, { profileId: profile.id })
      : resolveControls(scope === "node" ? { ...c, profiles: {} } : { ...c, node: {}, profiles: {} });
  const effective = controls ? atScope(controls) : undefined;
  const committedEffective = committedControls ? atScope(committedControls) : undefined;

  useEffect(() => {
    if (committedEffective !== undefined) {
      onStrictModeChange?.(committedEffective.strictMode);
    }
  }, [committedEffective?.strictMode, onStrictModeChange]);

  if ((nodeId && nodeId !== id) || (scope === "profile" && !profile))
    return <p>Select a device and browser profile.</p>;
  if (!controls || !effective) return <p role="status">{message || "Waiting for device controls"}</p>;

  const parentEffective =
    scope === "profile"
      ? resolveControls({ ...controls, profiles: {} })
      : resolveControls({ ...controls, node: {}, profiles: {} });

  const agentSecretsSignIn: TriStatePermission = effective.agentSecretsSignIn;
  const autoLaunchMode: TriStatePermission = effective.autoLaunchBrowser;

  const currentPermissions: PermissionBundle = {
    strictMode: effective.strictMode,
    read: effective.read,
    write: effective.write,
    files: effective.files,
    submitAndDelete: effective.submitAndDelete,
  };

  const hubStates = scope === "hub" ? Object.values(draft ?? states) : [];
  const hubPermDrift =
    scope === "hub" &&
    hubStates.length > 1 &&
    new Set(
      hubStates.map((s) => {
        const eff = resolveControls({ ...s.controls, node: {}, profiles: {} });
        return derivePreset(
          {
            strictMode: eff.strictMode,
            read: eff.read,
            write: eff.write,
            files: eff.files,
            submitAndDelete: eff.submitAndDelete,
          },
          false,
        );
      }),
    ).size > 1;
  const hubAgentDrift =
    scope === "hub" &&
    hubStates.length > 1 &&
    new Set(
      hubStates.map((s) => agentActionsPreset(resolveControls({ ...s.controls, node: {}, profiles: {} }))),
    ).size > 1;

  const activePreset = hubPermDrift
    ? "custom"
    : derivePreset(currentPermissions, customActiveScope === scopeExtKey);
  const activeAgentPreset =
    hubAgentDrift || agentCustomScope === scopeExtKey ? "custom" : agentActionsPreset(effective);

  const clearDraftModal = () => {
    if (impactTimerRef.current !== null) {
      window.clearTimeout(impactTimerRef.current);
      impactTimerRef.current = null;
    }
    setImpactOpen(false);
    setDraft(undefined);
  };

  const change = (update: (c: ControlState["controls"]) => void, all = false) => {
    const next: typeof states = {};
    for (const target of all ? Object.keys(states) : [id]) {
      const state = states[target];
      if (state) {
        next[target] = structuredClone(state);
        update(next[target]!.controls);
      }
    }
    // Apply preview immediately so segmented controls slide smoothly BEFORE the confirmation modal opens.
    setDraft(next);
    setImpactOpen(false);
    if (impactTimerRef.current !== null) {
      window.clearTimeout(impactTimerRef.current);
    }
    impactTimerRef.current = window.setTimeout(() => {
      impactTimerRef.current = null;
      setImpactOpen(true);
    }, SLIDE_BEFORE_MODAL_MS);
  };

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try {
      await task();
      refresh();
      reload((n) => n + 1);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Please refresh and try again.");
    } finally {
      setBusy(false);
    }
  };

  const isProfileLocked = busy || (scope === "profile" && (!profile || profile.isProtected));

  const getLayer = (c: ControlState["controls"]) =>
    scope === "profile" && profile
      ? (c.profiles[profile.id] ??= {})
      : scope === "node"
        ? c.node
        : c.hub;

  const applyPermissionPreset = (preset: PermissionsPreset) => {
    if (preset === "custom") {
      setDetailsOpen(true);
      setCustomActiveScope(scopeExtKey);
      return;
    }

    const bundle = PRESET_BUNDLES[preset];
    setCustomActiveScope(null);
    change((c) => {
      const before = atScope(c);
      const target = getLayer(c);
      delete target.stagingEnabled;
      delete target.filesAndStaging;
      delete target.destructive;
      delete target.submitAndDestructive;
      target.strictMode = bundle.strictMode;
      target.read = bundle.read;
      target.write = bundle.write;
      target.files = bundle.files;
      target.submitAndDelete = bundle.submitAndDelete;
      // Do not set the legacy combined preset: it would change agent-action
      // defaults at this layer. Keep its effective agent values if materializing it.
      if (target.permissionsPreset && target.permissionsPreset !== "custom") {
        writeAgentActions(target, before);
      }
      delete target.permissionsPreset;
    }, scope === "hub");
  };

  const setPermissionBoolFlag = (field: PermissionBooleanKey, nextValue: boolean) => {
    setCustomActiveScope(null);
    change((c) => {
      const target = getLayer(c);
      if (field === "files") {
        delete target.stagingEnabled;
        delete target.filesAndStaging;
      }
      if (field === "submitAndDelete") {
        delete target.destructive;
        delete target.submitAndDestructive;
      }
      if (scope !== "hub" && nextValue === parentEffective[field] &&
          (!target.permissionsPreset || target.permissionsPreset === "custom")) {
        delete target[field];
      } else {
        target[field] = nextValue;
      }
    }, scope === "hub");
  };

  const setAgentPreset = (preset: AgentActionsPreset) => {
    if (preset === "custom") {
      setAgentDetailsOpen(true);
      setAgentCustomScope(scopeExtKey);
      return;
    }
    setAgentCustomScope(null);
    change((c) => writeAgentActions(getLayer(c), preset), scope === "hub");
  };

  const setAgentAction = <
    K extends "allowAgentsToAddSites" | "agentSecretsSignIn" | "systemManagement" | "securityConfig",
  >(
    field: K,
    value: K extends "allowAgentsToAddSites" ? boolean : TriStatePermission,
  ) => {
    setAgentCustomScope(scopeExtKey);
    change((c) => {
      const target = getLayer(c);
      delete target.agentActionsPreset;
      if (scope !== "hub" && value === parentEffective[field] &&
          (!target.permissionsPreset || target.permissionsPreset === "custom")) {
        delete target[field];
      } else if (field === "allowAgentsToAddSites" && typeof value === "boolean") {
        target.allowAgentsToAddSites = value;
      } else if (field === "agentSecretsSignIn" && typeof value === "string") {
        target.agentSecretsSignIn = value;
      } else if (field === "systemManagement" && typeof value === "string") {
        target.systemManagement = value;
      } else if (field === "securityConfig" && typeof value === "string") {
        target.securityConfig = value;
      }
    }, scope === "hub");
  };

  const setInternalPages = (mode: TriStatePermission) => {
    change((c) => {
      const target = getLayer(c);
      if (scope !== "hub" && mode === parentEffective.internalPages) {
        delete target.internalPages;
      } else {
        target.internalPages = mode;
      }
    }, scope === "hub");
  };

  const setAutoUpdate = (enabled: boolean) => {
    change((c) => {
      const target = scope === "node" ? c.node : c.hub;
      if (scope === "node" && parentEffective.autoUpdate === enabled) {
        delete target.autoUpdate;
      } else {
        target.autoUpdate = enabled;
      }
    }, scope === "hub");
  };

  const setAutoLaunchMode = (nextMode: TriStatePermission) => {
    const nextBool = nextMode === "allow";
    change((c) => {
      const target = getLayer(c);
      if (scope !== "hub" && nextMode === parentEffective.autoLaunchBrowser) {
        delete target.autoLaunchBrowser;
        delete target.autoLaunch;
      } else {
        target.autoLaunchBrowser = nextMode;
        target.autoLaunch = nextBool;
      }
    }, scope === "hub");
  };

  const setRunInBackground = (mode: RunInBackgroundMode) => {
    change((c) => {
      const target = getLayer(c);
      delete target.headlessMode;
      if (scope !== "hub" && mode === parentEffective.runInBackground) {
        delete target.runInBackground;
      } else {
        target.runInBackground = mode;
      }
    }, scope === "hub");
  };

  const setKeepAwake = (mode: KeepAwakeMode) => {
    change((c) => {
      const target = scope === "node" ? c.node : c.hub;
      delete target.awake;
      if (scope === "node" && parentEffective.keepAwake === mode) {
        delete target.keepAwake;
      } else {
        target.keepAwake = mode;
      }
    }, scope === "hub");
  };

  const permissionTiles: ReadonlyArray<{
    id: string;
    label: string;
    sub?: string;
    checked: boolean;
    onToggle: () => void;
    disabled?: boolean;
  }> = [
    {
      id: "strict-mode",
      label: "Strict mode",
      checked: effective.strictMode,
      onToggle: () => setPermissionBoolFlag("strictMode", !effective.strictMode),
      disabled: isProfileLocked,
    },
    {
      id: "read-default",
      label: "Read",
      checked: effective.read,
      onToggle: () => setPermissionBoolFlag("read", !effective.read),
      disabled: isProfileLocked,
    },
    {
      id: "write-default",
      label: "Write",
      checked: effective.write,
      onToggle: () => setPermissionBoolFlag("write", !effective.write),
      disabled: isProfileLocked,
    },
    {
      id: "files-default",
      label: "Files",
      checked: effective.files,
      onToggle: () => setPermissionBoolFlag("files", !effective.files),
      disabled: isProfileLocked,
    },
    {
      id: "submit-delete-default",
      label: "Submit & delete",
      checked: effective.submitAndDelete,
      onToggle: () => setPermissionBoolFlag("submitAndDelete", !effective.submitAndDelete),
      disabled: isProfileLocked,
    },
  ];

  return (
    <div className="scoped-controls">
      <h2 className="card-title">Hub controls</h2>

      {/* Permissions preset + bare Details disclosure */}
      <div className="hub-permissions-block" role="group" aria-label="Permissions">
        <div className="hub-permissions-head">
          <div className="hub-permissions-copy">
            <strong>Permissions</strong>
          </div>
          <div className="hub-permissions-controls">
            <SegmentedControl
              className="permissions-preset-seg"
              ariaLabel="Permissions preset"
              role="radiogroup"
              display="text-only"
              size="sm"
              equalWidth
              disabled={isProfileLocked}
              value={activePreset}
              onChange={applyPermissionPreset}
              options={[
                { value: "block", label: "Block", tone: "deny" },
                { value: "ask", label: "Ask", tone: "approve" },
                { value: "custom", label: "Custom", tone: "accent" },
                { value: "allow", label: "Allow", tone: "allow" },
              ]}
            />
            <button
              type="button"
              className="details-disclosure-btn"
              aria-expanded={detailsOpen}
              aria-controls="hub-permission-details"
              onClick={() => setDetailsOpen((prev) => !prev)}
            >
              <span>Details</span>
              <PortalIcon
                name="chevronRight"
                size={14}
                className={detailsOpen ? "details-disclosure-chevron is-open" : "details-disclosure-chevron"}
              />
            </button>
          </div>
        </div>

        {detailsOpen && (
          <div id="hub-permission-details" className="hub-permissions-details">
            <div className="hub-toggle-grid" role="group" aria-label="Granular permission controls">
              {permissionTiles.map((tile) => (
                <div
                  key={tile.id}
                  className="hub-toggle-tile"
                >
                  <div className="hub-toggle-copy">
                    <span className="hub-toggle-label">{tile.label}</span>
                    {tile.sub && <span className="hub-toggle-sub">{tile.sub}</span>}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={tile.checked}
                    aria-label={tile.label}
                    disabled={tile.disabled}
                    className={tile.checked ? "toggle-switch is-on" : "toggle-switch"}
                    onClick={tile.onToggle}
                  >
                    <span className="toggle-thumb" />
                  </button>
                </div>
              ))}

            </div>
            <section className="hub-advanced-rules" aria-labelledby="hub-advanced-rules-heading">
              <h3 className="hub-section-kicker" id="hub-advanced-rules-heading">Advanced rules</h3>
              <p className="card-sub">Global hard stops · Override all site and device policies</p>
              <div className="hub-runtime-row">
                <strong className="hub-toggle-label">Internal browser pages</strong>
                <SegmentedControl
                  className="compact-seg"
                  ariaLabel="Non-sensitive internal browser pages"
                  role="radiogroup"
                  display="text-only"
                  size="sm"
                  equalWidth
                  disabled={isProfileLocked}
                  value="block"
                  onChange={setInternalPages}
                  options={[
                    { value: "block", label: "Block", tone: "deny" },
                    { value: "ask", label: "Ask", tone: "approve", disabled: true, title: "Internal browser pages are blocked by the origin allowlist" },
                    { value: "allow", label: "Allow", tone: "allow", disabled: true, title: "Internal browser pages are blocked by the origin allowlist" },
                  ]}
                />
              </div>
              {["Password changes", "Account deletion"].map((label) => (
                <div className="hub-advanced-rule" key={label}>
                  <span>{label}</span>
                  <span className="badge is-danger">
                    <PortalIcon name="lock" size={12} />
                    Block · Locked
                  </span>
                </div>
              ))}
            </section>
          </div>
        )}
      </div>

      <section className="hub-permissions-block hub-agent-actions" aria-label="Agent Actions">
        <div className="hub-permissions-head">
          <div className="hub-permissions-copy">
            <strong>Agent Actions</strong>
          </div>
          <div className="hub-permissions-controls">
            <SegmentedControl
              className="permissions-preset-seg"
              ariaLabel="Agent Actions preset"
              role="radiogroup"
              display="text-only"
              size="sm"
              equalWidth
              disabled={isProfileLocked}
              value={activeAgentPreset}
              onChange={setAgentPreset}
              options={[
                { value: "block", label: "Block", tone: "deny" },
                { value: "ask", label: "Ask", tone: "approve" },
                { value: "custom", label: "Custom", tone: "accent" },
                { value: "allow", label: "Allow", tone: "allow" },
              ]}
            />
            <button
              type="button"
              className="details-disclosure-btn"
              aria-label="Agent Actions details"
              aria-expanded={agentDetailsOpen}
              aria-controls="hub-agent-actions-details"
              onClick={() => setAgentDetailsOpen((prev) => !prev)}
            >
              <span>Details</span>
              <PortalIcon
                name="chevronRight"
                size={14}
                className={agentDetailsOpen ? "details-disclosure-chevron is-open" : "details-disclosure-chevron"}
              />
            </button>
          </div>
        </div>
        {agentDetailsOpen && (
          <div className="hub-permissions-details" id="hub-agent-actions-details">
            <div className="hub-runtime-row">
              <strong className="hub-toggle-label">Add sites</strong>
              <SegmentedControl
                className="compact-seg"
                ariaLabel="Add sites"
                role="radiogroup"
                display="text-only"
                size="sm"
                equalWidth
                disabled={isProfileLocked}
                value={effective.allowAgentsToAddSites ? "on" : "off"}
                onChange={(value) => setAgentAction("allowAgentsToAddSites", value === "on")}
                options={[
                  { value: "off", label: "Off", tone: "deny" },
                  { value: "on", label: "On", tone: "allow" },
                ]}
              />
            </div>
            <div className="hub-runtime-row">
              <strong className="hub-toggle-label">Secrets &amp; sign-in</strong>
              <SegmentedControl
                className="compact-seg"
                ariaLabel="Secrets and sign-in"
                role="radiogroup"
                display="text-only"
                size="sm"
                equalWidth
                disabled={isProfileLocked}
                value={agentSecretsSignIn}
                onChange={(value) => setAgentAction("agentSecretsSignIn", value)}
                options={[
                  { value: "block", label: "Block", tone: "deny" },
                  { value: "ask", label: "Ask", tone: "approve" },
                  { value: "allow", label: "Allow", tone: "allow" },
                ]}
              />
            </div>
            <div className="hub-runtime-row">
              <strong className="hub-toggle-label">System management</strong>
              <SegmentedControl
                className="compact-seg"
                ariaLabel="System management"
                role="radiogroup"
                display="text-only"
                size="sm"
                equalWidth
                disabled={isProfileLocked}
                value={effective.systemManagement}
                onChange={(value) => setAgentAction("systemManagement", value)}
                options={[
                  { value: "block", label: "Block", tone: "deny" },
                  { value: "ask", label: "Ask", tone: "approve" },
                  { value: "allow", label: "Allow", tone: "allow" },
                ]}
              />
            </div>
            <div className="hub-runtime-row">
              <strong className="hub-toggle-label">Security config</strong>
              <SegmentedControl
                className="compact-seg"
                ariaLabel="Security config"
                role="radiogroup"
                display="text-only"
                size="sm"
                equalWidth
                disabled={isProfileLocked}
                value={effective.securityConfig === "allow" ? "ask" : effective.securityConfig}
                onChange={(value) => setAgentAction("securityConfig", value)}
                options={[
                  { value: "block", label: "Block", tone: "deny" },
                  { value: "ask", label: "Ask", tone: "approve" },
                  { value: "allow", label: "Allow", tone: "allow", disabled: true, title: "Security changes always require operator review" },
                ]}
              />
            </div>
            <div className="hub-advanced-rule">
              <span>Read-only daemon logs &amp; safe self-healing</span>
              <span className="badge is-good">Always on</span>
            </div>
          </div>
        )}
      </section>

      {/* Separate Runtime section unaffected by Permissions presets */}
      <div className="hub-runtime-stack" role="group" aria-label="Runtime">
        <div className="hub-section-kicker">Runtime</div>

        <div className="hub-runtime-row">
          <div className="hub-runtime-copy">
            <strong>Auto-launch browser</strong>
          </div>
          <SegmentedControl
            className="compact-seg"
            ariaLabel="Auto-launch browser"
            role="radiogroup"
            display="text-only"
            size="sm"
            equalWidth
            disabled={isProfileLocked}
            value={autoLaunchMode}
            onChange={setAutoLaunchMode}
            options={[
              { value: "block", label: "Block", tone: "deny" },
              { value: "ask", label: "Ask", tone: "approve" },
              { value: "allow", label: "Allow", tone: "allow" },
            ]}
          />
        </div>

        <div className="hub-runtime-row">
          <div className="hub-runtime-copy">
            <strong>Run in background</strong>
          </div>
          <SegmentedControl
            className="compact-seg"
            ariaLabel="Run in background"
            role="radiogroup"
            display="text-only"
            size="sm"
            equalWidth
            disabled={isProfileLocked}
            value={effective.runInBackground}
            onChange={setRunInBackground}
            options={[
              { value: "off", label: "Off", tone: "deny" },
              { value: "auto", label: "Auto", tone: "accent" },
              { value: "on", label: "On", tone: "allow" },
            ]}
          />
        </div>

        {scope !== "profile" && (
          <>
            <div className="hub-runtime-row">
              <div className="hub-runtime-copy">
                <strong>Keep awake</strong>
              </div>
              <SegmentedControl
                className="compact-seg keep-awake-seg"
                ariaLabel="Keep awake"
                role="radiogroup"
                display="text-only"
                size="sm"
                equalWidth
                disabled={busy}
                value={effective.keepAwake}
                onChange={setKeepAwake}
                options={[
                  { value: "off", label: "Off", tone: "deny" },
                  { value: "running", label: "While running", tone: "accent" },
                  { value: "always", label: "Always", tone: "allow" },
                ]}
              />
            </div>
            <div className="hub-runtime-row">
              <div className="hub-runtime-copy">
                <strong>Auto-update</strong>
              </div>
              <SegmentedControl
                className="compact-seg"
                ariaLabel="Auto-update"
                role="radiogroup"
                display="text-only"
                size="sm"
                equalWidth
                disabled={busy}
                value={effective.autoUpdate ? "on" : "off"}
                onChange={(value) => setAutoUpdate(value === "on")}
                options={[
                  { value: "off", label: "Off", tone: "deny" },
                  { value: "on", label: "On", tone: "allow" },
                ]}
              />
            </div>
          </>
        )}
      </div>

      {profile && !profile.isProtected && scope === "profile" && (
        <button
          className="btn-secondary"
          onClick={() =>
            change((c) => {
              delete c.profiles[profile.id];
            })
          }
        >
          Reset selected profile to inherit
        </button>
      )}
      {pending && <p className="amber">Pending sync</p>}
      {message && <p role="alert">{message}</p>}
      {draft && impactOpen && (
        <ControlImpact
          {...{ nodes, profiles, clients, policies, status, draft, states, scope, busy }}
          grantText="Updated agent access settings."
          close={clearDraftModal}
          save={(next) =>
            void run(async () => {
              if (!adapter.saveControls) return;
              try {
                for (const [machine, state] of Object.entries(next)) {
                  const targetNode = nodes.find((n) => n.id === machine);
                  const compatibleState = local || supportsExtendedControls(targetNode?.daemonVersion)
                    ? state
                    : {
                        ...state,
                        controls: sanitizeControlsForDaemon(state.controls, targetNode?.daemonVersion),
                      };
                  await adapter.saveControls(machine, compatibleState);
                }
                setStates(next);
                setMessage(local ? "Applied" : "");
              } finally {
                clearDraftModal();
                reload((n) => n + 1);
              }
            })
          }
        />
      )}
    </div>
  );
}

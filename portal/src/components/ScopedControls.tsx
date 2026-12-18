import type { Scope } from "./ScopePicker";
import { AgentAccess } from "./AgentAccess";
import { SegmentedControl } from "./SegmentedControl";
import { PortalIcon } from "./Icons";
import type {
  Navigate,
  PermissionsPreset,
  TriStatePermission,
  PortalSnapshot,
  PortalAdapter,
  ControlState,
} from "../types";
import { useEffect, useState } from "react";
import type { KeepAwakeMode, RunInBackgroundMode } from "../../../src/contracts/controls";
import { resolveControls } from "../../../src/contracts/resolve-controls";
import { ControlImpact } from "./ControlImpact";

type PermissionBooleanKey =
  | "strictMode"
  | "read"
  | "write"
  | "files"
  | "submitAndDelete"
  | "allowAgentsToAddSites";

type Props = Pick<
  PortalSnapshot,
  "nodes" | "profiles" | "policies" | "clients" | "cascadeRules" | "status"
> & {
  selection: Scope;
  navigate: Navigate;
  focusClient?: string;
  adapter: PortalAdapter;
  onStrictModeChange?: (strictMode: boolean) => void;
  onTogglePause: () => void;
  showPolicies: () => void;
  refresh: () => void;
};

interface ScopedExtPrefs {
  agentSecretsSignIn?: TriStatePermission;
  autoLaunchMode?: TriStatePermission;
  customActive?: boolean;
}

const EXT_STORAGE_KEY = "hansonhub.portal.controls.beta13";

function readExtMap(): Record<string, ScopedExtPrefs> {
  try {
    const raw = window.localStorage.getItem(EXT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, ScopedExtPrefs>) : {};
  } catch {
    return {};
  }
}

function writeExtPref(scopeKey: string, patch: Partial<ScopedExtPrefs>): Record<string, ScopedExtPrefs> {
  const map = readExtMap();
  const next = { ...map, [scopeKey]: { ...(map[scopeKey] ?? {}), ...patch } };
  try {
    window.localStorage.setItem(EXT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / privacy restrictions.
  }
  return next;
}

interface PermissionBundle {
  strictMode: boolean;
  read: boolean;
  write: boolean;
  files: boolean;
  submitAndDelete: boolean;
  allowAgentsToAddSites: boolean;
  agentSecretsSignIn: TriStatePermission;
}

const PRESET_BUNDLES: Record<Exclude<PermissionsPreset, "custom">, PermissionBundle> = {
  block: {
    strictMode: true,
    read: false,
    write: false,
    files: false,
    submitAndDelete: false,
    allowAgentsToAddSites: false,
    agentSecretsSignIn: "block",
  },
  ask: {
    strictMode: false,
    read: true,
    write: true,
    files: false,
    submitAndDelete: false,
    allowAgentsToAddSites: true,
    agentSecretsSignIn: "ask",
  },
  allow: {
    strictMode: false,
    read: true,
    write: true,
    files: true,
    submitAndDelete: true,
    allowAgentsToAddSites: true,
    agentSecretsSignIn: "allow",
  },
};

function matchesBundle(current: PermissionBundle, target: PermissionBundle): boolean {
  return (
    current.strictMode === target.strictMode &&
    current.read === target.read &&
    current.write === target.write &&
    current.files === target.files &&
    current.submitAndDelete === target.submitAndDelete &&
    current.allowAgentsToAddSites === target.allowAgentsToAddSites &&
    current.agentSecretsSignIn === target.agentSecretsSignIn
  );
}

function derivePreset(current: PermissionBundle, forcedCustom: boolean): PermissionsPreset {
  if (forcedCustom) return "custom";
  if (matchesBundle(current, PRESET_BUNDLES.block)) return "block";
  if (matchesBundle(current, PRESET_BUNDLES.ask)) return "ask";
  if (matchesBundle(current, PRESET_BUNDLES.allow)) return "allow";
  return "custom";
}

function readOptionalTriState(obj: unknown, key: string): TriStatePermission | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const val = (obj as Record<string, unknown>)[key];
  if (val === "block" || val === "ask" || val === "allow") return val;
  return undefined;
}

export function ScopedControls({
  selection,
  navigate,
  focusClient,
  showPolicies,
  adapter,
  nodes,
  profiles,
  policies,
  clients,
  cascadeRules,
  status,
  onStrictModeChange,
  onTogglePause,
  refresh,
}: Props) {
  const { node: nodeId, profile: profileId, level: scope } = selection;
  const [states, setStates] = useState<Record<string, ControlState>>({});
  const [draft, setDraft] = useState<typeof states>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [generation, reload] = useState(0);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [extMap, setExtMap] = useState<Record<string, ScopedExtPrefs>>(() => readExtMap());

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
        if (current) setStates(Object.fromEntries(rows));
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

  const controls = states[id]?.controls;
  const effective = controls
    ? scope === "profile" && profile
      ? resolveControls(controls, { profileId: profile.id })
      : scope === "node"
        ? resolveControls({ ...controls, profiles: {} })
        : resolveControls({ ...controls, node: {}, profiles: {} })
    : undefined;

  useEffect(() => {
    if (effective !== undefined) {
      onStrictModeChange?.(effective.strictMode);
    }
  }, [effective?.strictMode, onStrictModeChange]);

  if ((nodeId && nodeId !== id) || (scope === "profile" && !profile))
    return <p>Select a device and browser profile.</p>;
  if (!controls || !effective) return <p role="status">{message || "Waiting for device controls"}</p>;

  const parentEffective =
    scope === "profile"
      ? resolveControls({ ...controls, profiles: {} })
      : resolveControls({ ...controls, node: {}, profiles: {} });

  const scopedExt = extMap[scopeExtKey] ?? {};
  const hubExt = extMap["hub"] ?? {};
  const nodeExt = extMap[`node:${id}`] ?? {};

  const resolveScopedAgentSecrets = (): TriStatePermission => {
    const rawLayer =
      scope === "profile" && profile
        ? controls.profiles[profile.id]
        : scope === "node"
          ? controls.node
          : controls.hub;
    return (
      readOptionalTriState(rawLayer, "agentSecretsSignIn") ??
      scopedExt.agentSecretsSignIn ??
      (scope === "profile" ? nodeExt.agentSecretsSignIn : undefined) ??
      hubExt.agentSecretsSignIn ??
      "ask"
    );
  };

  const resolveScopedAutoLaunch = (): TriStatePermission => {
    const rawLayer =
      scope === "profile" && profile
        ? controls.profiles[profile.id]
        : scope === "node"
          ? controls.node
          : controls.hub;
    const wireTri = readOptionalTriState(rawLayer, "autoLaunchBrowser") ?? readOptionalTriState(rawLayer, "autoLaunchMode");
    if (wireTri) return wireTri;
    const stored =
      scopedExt.autoLaunchMode ??
      (scope === "profile" ? nodeExt.autoLaunchMode : undefined) ??
      hubExt.autoLaunchMode;
    if (stored === "ask" && effective.autoLaunch) return "ask";
    return effective.autoLaunchBrowser ?? (effective.autoLaunch ? "allow" : "block");
  };

  const agentSecretsSignIn = resolveScopedAgentSecrets();
  const autoLaunchMode = resolveScopedAutoLaunch();

  const currentPermissions: PermissionBundle = {
    strictMode: effective.strictMode,
    read: effective.read,
    write: effective.write,
    files: effective.files,
    submitAndDelete: effective.submitAndDelete,
    allowAgentsToAddSites: effective.allowAgentsToAddSites,
    agentSecretsSignIn,
  };

  const activePreset = derivePreset(currentPermissions, Boolean(scopedExt.customActive));

  const change = (update: (c: ControlState["controls"]) => void, all = false) => {
    const next: typeof states = {};
    for (const target of all ? Object.keys(states) : [id]) {
      const state = states[target];
      if (state) {
        next[target] = structuredClone(state);
        update(next[target]!.controls);
      }
    }
    setDraft(next);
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
      const base = PRESET_BUNDLES.ask;
      setExtMap(
        writeExtPref(scopeExtKey, {
          customActive: true,
          agentSecretsSignIn: activePreset === "custom" ? agentSecretsSignIn : base.agentSecretsSignIn,
        })
      );
      if (activePreset !== "ask" && activePreset !== "custom") {
        change((c) => {
          const target = getLayer(c);
          delete target.stagingEnabled;
          delete target.filesAndStaging;
          delete target.destructive;
          delete target.submitAndDestructive;
          target.strictMode = base.strictMode;
          target.read = base.read;
          target.write = base.write;
          target.files = base.files;
          target.submitAndDelete = base.submitAndDelete;
          target.allowAgentsToAddSites = base.allowAgentsToAddSites;
          target.agentSecretsSignIn = base.agentSecretsSignIn;
          target.permissionsPreset = "custom";
        }, scope === "hub");
      }
      return;
    }

    const bundle = PRESET_BUNDLES[preset];
    setExtMap(
      writeExtPref(scopeExtKey, {
        customActive: false,
        agentSecretsSignIn: bundle.agentSecretsSignIn,
      })
    );
    change((c) => {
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
      target.allowAgentsToAddSites = bundle.allowAgentsToAddSites;
      target.agentSecretsSignIn = bundle.agentSecretsSignIn;
      target.permissionsPreset = preset;
    }, scope === "hub");
  };

  const setPermissionBoolFlag = (field: PermissionBooleanKey, nextValue: boolean) => {
    setExtMap(writeExtPref(scopeExtKey, { customActive: true }));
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
      if (scope !== "hub" && nextValue === parentEffective[field]) {
        delete target[field];
      } else {
        target[field] = nextValue;
      }
      target.permissionsPreset = "custom";
    }, scope === "hub");
  };

  const setAgentSecretsMode = (nextMode: TriStatePermission) => {
    setExtMap(
      writeExtPref(scopeExtKey, {
        agentSecretsSignIn: nextMode,
        customActive: true,
      })
    );
    change((c) => {
      const target = getLayer(c);
      target.agentSecretsSignIn = nextMode;
      target.permissionsPreset = "custom";
    }, scope === "hub");
  };

  const setAutoLaunchMode = (nextMode: TriStatePermission) => {
    setExtMap(writeExtPref(scopeExtKey, { autoLaunchMode: nextMode }));
    const nextBool = nextMode === "allow";
    change((c) => {
      const target = getLayer(c);
      target.autoLaunchBrowser = nextMode;
      if (scope !== "hub" && nextBool === parentEffective.autoLaunch) {
        delete target.autoLaunch;
      } else {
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

  const handleToggleClientAdvanced = (clientNodeId: string, clientId: string, nextAdvanced: boolean) => {
    const state = states[clientNodeId];
    if (!state) return;
    const nextState = structuredClone(state);
    nextState.controls.advanced = nextState.controls.advanced.filter((x) => x !== clientId);
    if (nextAdvanced) nextState.controls.advanced.push(clientId);
    setDraft({ [clientNodeId]: nextState });
  };

  // Client-level Write override: Off makes the client read-only; Inherit drops the override.
  const handleSetClientWrite = (clientNodeId: string, clientId: string, writeOff: boolean) => {
    const state = states[clientNodeId];
    if (!state) return;
    const nextState = structuredClone(state);
    const clientsMap = (nextState.controls.clients ??= {});
    const entry = (clientsMap[clientId] ??= {});
    if (writeOff) entry.write = false;
    else delete entry.write;
    if (Object.keys(entry).length === 0) delete clientsMap[clientId];
    setDraft({ [clientNodeId]: nextState });
  };

  const handleToggleClientEnabled = (clientNodeId: string, clientId: string, nextEnabled: boolean) => {
    const state = states[clientNodeId];
    if (!state) return;
    const nextState = structuredClone(state);
    const clientsMap = (nextState.controls.clients ??= {});
    const entry = (clientsMap[clientId] ??= {});
    delete entry.enabled;
    if (nextEnabled) {
      delete entry.disabled;
      if (Object.keys(entry).length === 0) {
        delete clientsMap[clientId];
      }
    } else {
      entry.disabled = true;
    }
    setDraft({ [clientNodeId]: nextState });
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
      sub: effective.strictMode ? "Policy opt-in" : "Policy opt-out",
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
    {
      id: "allow-agents-add-sites",
      label: "Allow agents to add sites",
      sub: effective.strictMode
        ? "Queues requests to Policies (Allowed) · Max 5/hr"
        : "Queues exceptions to Policies (Blocked) · Max 5/hr",
      checked: effective.allowAgentsToAddSites,
      onToggle: () => setPermissionBoolFlag("allowAgentsToAddSites", !effective.allowAgentsToAddSites),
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
            <small>
              {activePreset === "block"
                ? "All agent actions blocked by default"
                : activePreset === "allow"
                  ? "Allow actions and vault autofill automatically"
                  : activePreset === "custom"
                    ? "Custom granular permission rules"
                    : "Ask before sensitive actions, secrets & sign-in"}
            </small>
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
                { value: "custom", label: "Custom", tone: "accent" },
                { value: "ask", label: "Ask", tone: "approve" },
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
                name={detailsOpen ? "chevronDown" : "chevronRight"}
                size={14}
                className="details-disclosure-chevron"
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
                  className={tile.id === "allow-agents-add-sites" ? "hub-toggle-tile is-full" : "hub-toggle-tile"}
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

              <div className="hub-toggle-tile is-full hub-tristate-tile">
                <div className="hub-toggle-copy">
                  <span className="hub-toggle-label">Agent secrets &amp; sign-in</span>
                  <span className="hub-toggle-sub">
                    Local vault autofill, API keys &amp; multi-account sign-in
                  </span>
                </div>
                <SegmentedControl
                  className="compact-seg"
                  ariaLabel="Agent secrets and sign-in"
                  role="radiogroup"
                  display="text-only"
                  size="sm"
                  equalWidth
                  disabled={isProfileLocked}
                  value={agentSecretsSignIn}
                  onChange={setAgentSecretsMode}
                  options={[
                    { value: "block", label: "Block", tone: "deny" },
                    { value: "ask", label: "Ask", tone: "approve" },
                    { value: "allow", label: "Allow", tone: "allow" },
                  ]}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Separate Runtime section unaffected by Permissions presets */}
      <div className="hub-runtime-stack" role="group" aria-label="Runtime">
        <div className="hub-section-kicker">Runtime</div>

        <div className="hub-runtime-row">
          <div className="hub-runtime-copy">
            <strong>Auto-launch browser</strong>
            <small>Launch stopped browser profiles on demand</small>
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
            <small>Auto = agent decides</small>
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
          <div className="hub-runtime-row">
            <div className="hub-runtime-copy">
              <strong>Keep awake</strong>
              <small>While an agent task runs</small>
            </div>
            <SegmentedControl
              className="compact-seg"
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
        )}
      </div>

      <AgentAccess
        {...{
          selection,
          states,
          nodes,
          profiles,
          clients,
          policies,
          navigate,
          status,
          focusClient,
          showPolicies,
          busy,
          onTogglePause,
          onToggleClientAdvanced: handleToggleClientAdvanced,
          onToggleClientEnabled: handleToggleClientEnabled,
          onSetClientWrite: handleSetClientWrite,
        }}
      />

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
      {draft && (
        <ControlImpact
          {...{ nodes, profiles, clients, policies, cascadeRules, status, draft, states, scope, busy }}
          grantText="Updated agent access settings."
          close={() => setDraft(undefined)}
          save={(next) =>
            void run(async () => {
              if (!adapter.saveControls) return;
              try {
                for (const [machine, state] of Object.entries(next))
                  await adapter.saveControls(machine, state);
                setMessage(local ? "Applied" : "");
              } finally {
                setDraft(undefined);
                reload((n) => n + 1);
              }
            })
          }
        />
      )}
    </div>
  );
}

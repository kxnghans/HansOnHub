import type { Scope } from "./ScopePicker";
import { AgentAccess } from "./AgentAccess";
import { SegmentedControl } from "./SegmentedControl";
import type { Navigate } from "../types";
import { useEffect, useState } from "react";
import type { KeepAwakeMode, RunInBackgroundMode } from "../../../src/contracts/controls";
import { resolveControls } from "../../../src/contracts/resolve-controls";
import type { PortalSnapshot, PortalAdapter, ControlState } from "../types";
import { ControlImpact } from "./ControlImpact";

type BooleanControlKey =
  | "autoLaunch"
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
  const node = nodes.find((n) => n.id === nodeId) ?? nodes[0];
  const local = adapter.mode === "local";
  const id = node?.id ?? "";
  const available = profiles.filter((p) => p.nodeId === id);
  const profile = available.find((p) => p.id === profileId);
  const key = nodes.map((n) => n.id).join(",");
  const pending = Object.values(states).some((s) => s.applied !== undefined && s.applied !== s.revision);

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

  const setBoolFlag = (field: BooleanControlKey, nextValue: boolean) => {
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

  const toggleTiles: ReadonlyArray<{
    id: string;
    label: string;
    sub?: string;
    checked: boolean;
    onToggle: () => void;
    disabled?: boolean;
  }> = [
    {
      id: "auto-launch",
      label: "Auto-launch",
      checked: effective.autoLaunch,
      onToggle: () => setBoolFlag("autoLaunch", !effective.autoLaunch),
      disabled: isProfileLocked,
    },
    {
      id: "strict-mode",
      label: "Strict mode",
      sub: effective.strictMode ? "Policy opt-in" : "Policy opt-out",
      checked: effective.strictMode,
      onToggle: () => setBoolFlag("strictMode", !effective.strictMode),
      disabled: isProfileLocked,
    },
    {
      id: "read-default",
      label: "Read",
      checked: effective.read,
      onToggle: () => setBoolFlag("read", !effective.read),
      disabled: isProfileLocked,
    },
    {
      id: "write-default",
      label: "Write",
      checked: effective.write,
      onToggle: () => setBoolFlag("write", !effective.write),
      disabled: isProfileLocked,
    },
    {
      id: "files-default",
      label: "Files",
      checked: effective.files,
      onToggle: () => setBoolFlag("files", !effective.files),
      disabled: isProfileLocked,
    },
    {
      id: "submit-delete-default",
      label: "Submit & delete",
      checked: effective.submitAndDelete,
      onToggle: () => setBoolFlag("submitAndDelete", !effective.submitAndDelete),
      disabled: isProfileLocked,
    },
  ];

  return (
    <div className="scoped-controls">
      <h2 className="card-title">Hub controls</h2>

      <div className="hub-toggle-grid" role="group" aria-label="Unified Hub Controls">
        {toggleTiles.map((tile) => (
          <div key={tile.id} className="hub-toggle-tile">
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

        <div className="hub-toggle-tile is-full">
          <div className="hub-toggle-copy">
            <span className="hub-toggle-label">Allow agents to add sites</span>
            <span className="hub-toggle-sub">
              {effective.strictMode
                ? "Queues requests to Policies (Allowed) · Max 5/hr"
                : "Queues exceptions to Policies (Blocked) · Max 5/hr"}
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={effective.allowAgentsToAddSites}
            aria-label="Allow agents to add sites"
            disabled={isProfileLocked}
            className={effective.allowAgentsToAddSites ? "toggle-switch is-on" : "toggle-switch"}
            onClick={() => setBoolFlag("allowAgentsToAddSites", !effective.allowAgentsToAddSites)}
          >
            <span className="toggle-thumb" />
          </button>
        </div>
      </div>

      <div className="hub-runtime-stack">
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

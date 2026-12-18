import type { Scope } from "./ScopePicker";
import { AgentAccess } from "./AgentAccess";
import { SegmentedControl } from "./SegmentedControl";
import type { Navigate } from "../types";
import { useEffect, useState } from "react";
import { defaults, resolveControls } from "../../../src/contracts/resolve-controls";
import type { PortalSnapshot, PortalAdapter, ControlState } from "../types";
import { ControlImpact } from "./ControlImpact";

type BackgroundMode = "off" | "auto" | "on";

interface LocalPolicyDefaults {
  read: boolean;
  write: boolean;
  files: boolean;
  submitDelete: boolean;
  allowAgentsAddSites: boolean;
  backgroundMode: BackgroundMode;
}

const DEFAULT_POLICY_TOGGLES: LocalPolicyDefaults = {
  read: true,
  write: true,
  files: false,
  submitDelete: false,
  allowAgentsAddSites: true,
  backgroundMode: "auto",
};

function loadLocalDefaults(storageKey: string): LocalPolicyDefaults {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return DEFAULT_POLICY_TOGGLES;
    return { ...DEFAULT_POLICY_TOGGLES, ...(JSON.parse(raw) as Partial<LocalPolicyDefaults>) };
  } catch {
    return DEFAULT_POLICY_TOGGLES;
  }
}

type Props = Pick<
  PortalSnapshot,
  "nodes" | "profiles" | "policies" | "clients" | "cascadeRules" | "status"
> & {
  selection: Scope;
  navigate: Navigate;
  focusClient?: string;
  adapter: PortalAdapter;
  strictMode: boolean;
  onToggleStrictMode: (next: boolean) => void;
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
  strictMode,
  onToggleStrictMode,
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

  const scopeStorageKey = `hansonhub.portal.hubControls.${scope}.${id || "global"}.${profile?.id || "all"}`;
  const [localPrefs, setLocalPrefs] = useState<LocalPolicyDefaults>(() => loadLocalDefaults(scopeStorageKey));

  useEffect(() => {
    setLocalPrefs(loadLocalDefaults(scopeStorageKey));
  }, [scopeStorageKey]);

  const updateLocalPref = <K extends keyof LocalPolicyDefaults>(field: K, value: LocalPolicyDefaults[K]) => {
    setLocalPrefs((prev) => {
      const next = { ...prev, [field]: value };
      try {
        window.localStorage.setItem(scopeStorageKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors in restricted browsers.
      }
      return next;
    });
  };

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
                    stagingEnabled: !!p.stagingEnabled,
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
  if ((nodeId && nodeId !== id) || (scope === "profile" && !profile))
    return <p>Select a device and browser profile.</p>;
  if (!controls) return <p role="status">{message || "Waiting for device controls"}</p>;

  const parentEffective =
    scope === "profile"
      ? resolveControls({ ...controls, profiles: {} })
      : resolveControls({ ...controls, node: {}, profiles: {} });
  const selected =
    scope === "profile"
      ? (controls.profiles[profile?.id ?? ""] ?? {})
      : scope === "node"
        ? controls.node
        : controls.hub;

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

  const autoLaunchOn = selected.autoLaunch ?? (scope === "hub" ? defaults.autoLaunch : parentEffective.autoLaunch);
  const headlessBool = selected.headlessMode ?? (scope === "hub" ? defaults.headlessMode : parentEffective.headlessMode);
  const backgroundValue: BackgroundMode = !headlessBool ? "off" : localPrefs.backgroundMode === "on" ? "on" : "auto";
  const awakeValue = scope === "node" ? resolveControls(controls).awake : (controls.hub.awake ?? "job");
  const isProfileLocked = busy || (scope === "profile" && (!profile || profile.isProtected));

  const setAutoLaunch = (v: boolean) => {
    change((c) => {
      const target =
        scope === "profile" && profile
          ? (c.profiles[profile.id] ??= {})
          : scope === "node"
            ? c.node
            : c.hub;
      if (scope !== "hub" && v === parentEffective.autoLaunch) delete target.autoLaunch;
      else target.autoLaunch = v;
    }, scope === "hub");
  };

  const setBackgroundMode = (mode: BackgroundMode) => {
    updateLocalPref("backgroundMode", mode);
    const nextHeadless = mode !== "off";
    if (nextHeadless !== headlessBool) {
      change((c) => {
        const target =
          scope === "profile" && profile
            ? (c.profiles[profile.id] ??= {})
            : scope === "node"
              ? c.node
              : c.hub;
        if (scope !== "hub" && nextHeadless === parentEffective.headlessMode) delete target.headlessMode;
        else target.headlessMode = nextHeadless;
      }, scope === "hub");
    }
  };

  const handleToggleClientAdvanced = (clientNodeId: string, clientId: string, nextAdvanced: boolean) => {
    const state = states[clientNodeId];
    if (!state) return;
    const nextState = structuredClone(state);
    nextState.controls.advanced = nextState.controls.advanced.filter((x) => x !== clientId);
    if (nextAdvanced) nextState.controls.advanced.push(clientId);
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
      checked: autoLaunchOn,
      onToggle: () => setAutoLaunch(!autoLaunchOn),
      disabled: isProfileLocked,
    },
    {
      id: "strict-mode",
      label: "Strict mode",
      sub: strictMode ? "Policy opt-in" : "Policy opt-out",
      checked: strictMode,
      onToggle: () => onToggleStrictMode(!strictMode),
      disabled: busy,
    },
    {
      id: "read-default",
      label: "Read",
      checked: localPrefs.read,
      onToggle: () => updateLocalPref("read", !localPrefs.read),
      disabled: isProfileLocked,
    },
    {
      id: "write-default",
      label: "Write",
      checked: localPrefs.write,
      onToggle: () => updateLocalPref("write", !localPrefs.write),
      disabled: isProfileLocked,
    },
    {
      id: "files-default",
      label: "Files",
      checked: localPrefs.files,
      onToggle: () => updateLocalPref("files", !localPrefs.files),
      disabled: isProfileLocked,
    },
    {
      id: "submit-delete-default",
      label: "Submit & delete",
      checked: localPrefs.submitDelete,
      onToggle: () => updateLocalPref("submitDelete", !localPrefs.submitDelete),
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
              {strictMode
                ? "Queues requests to Policies (Allowed) · Max 5/hr"
                : "Queues exceptions to Policies (Blocked) · Max 5/hr"}
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={localPrefs.allowAgentsAddSites}
            aria-label="Allow agents to add sites"
            disabled={isProfileLocked}
            className={localPrefs.allowAgentsAddSites ? "toggle-switch is-on" : "toggle-switch"}
            onClick={() => updateLocalPref("allowAgentsAddSites", !localPrefs.allowAgentsAddSites)}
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
            value={backgroundValue}
            onChange={setBackgroundMode}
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
              value={awakeValue}
              onChange={(v) =>
                change((c) => {
                  if (scope === "node" && parentEffective.awake === v) delete c.node.awake;
                  else c[scope === "node" ? "node" : "hub"].awake = v;
                }, scope === "hub")
              }
              options={[
                { value: "off", label: "Off", tone: "deny" },
                { value: "job", label: "While running", tone: "accent" },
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

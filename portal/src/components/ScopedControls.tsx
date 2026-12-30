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
import { PERMISSION_PRESET_CONFIGS, resolveControls, type ResolvedControls } from "../../../src/contracts/resolve-controls";
import { ControlImpact } from "./ControlImpact";
import { agentActionsPreset, writeAgentActions, type AgentActionsPreset } from "../utils/agent-actions";
import { sanitizeControlsForDaemon, supportsExtendedControls, supportsStagingAllowanceControls } from "../utils/controls-compat";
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
  readOnly?: boolean;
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

function toPermissionBundle(preset: Exclude<PermissionsPreset, "custom">): PermissionBundle {
  const cfg = PERMISSION_PRESET_CONFIGS[preset];
  return {
    strictMode: cfg.strictMode,
    read: cfg.read,
    write: cfg.write,
    files: cfg.files,
    submitAndDelete: cfg.submitAndDelete,
  };
}

const PRESET_BUNDLES: Record<Exclude<PermissionsPreset, "custom">, PermissionBundle> = {
  block: toPermissionBundle("block"),
  ask: toPermissionBundle("ask"),
  allow: toPermissionBundle("allow"),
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
  readOnly = false,
  adapter,
  nodes: rawNodes,
  profiles,
  policies,
  clients,
  status,
  onStrictModeChange,
  refresh,
}: Props) {
  const nodes = rawNodes.filter((n) => !n.isPeer);
  const { node: nodeId, profile: profileId, level: scope } = selection;
  const [states, setStates] = useState<Record<string, ControlState>>({});
  const [draft, setDraft] = useState<typeof states>();
  const [impactOpen, setImpactOpen] = useState(false);
  const [impactConflict, setImpactConflict] = useState<string | null>(null);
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
  const pendingNodes = nodes.filter((n) => {
    const st = states[n.id];
    return st && st.applied !== undefined && st.applied !== st.revision;
  });
  const pending = pendingNodes.length > 0;
  const offlinePendingCount = pendingNodes.filter((n) => n.status !== "online").length;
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
            profiles: {},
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

  const hubEntries =
    scope === "hub"
      ? Object.entries(draft ?? states).map(([nodeKey, s]) => ({
          nodeKey,
          online: nodes.find((n) => n.id === nodeKey)?.status === "online",
          extended: local || supportsExtendedControls(nodes.find((n) => n.id === nodeKey)?.daemonVersion),
          paymentsSupported: local || supportsStagingAllowanceControls(nodes.find((n) => n.id === nodeKey)?.daemonVersion),
          resolved: resolveControls({ ...s.controls, node: {}, profiles: {} }),
        }))
      : [];
  const hubDriftFor = <T,>(
    pick: (r: ReturnType<typeof resolveControls>) => T,
    options?: { extendedOnly?: boolean; paymentsOnly?: boolean },
  ): boolean => {
    if (scope !== "hub") return false;
    const pool = options?.paymentsOnly
      ? hubEntries.filter((e) => e.paymentsSupported)
      : options?.extendedOnly
        ? hubEntries.filter((e) => e.extended)
        : hubEntries;
    return pool.length > 1 && new Set(pool.map((e) => pick(e.resolved))).size > 1;
  };

  // Prefer capability-compatible nodes when checking Global permission drift so an offline or
  // older <= beta.16 node with stripped fields never locks the Global selector on "Custom".
  const capablePermEntries = hubEntries.filter((e) => e.paymentsSupported);
  const permDriftPool = capablePermEntries.length > 0 ? capablePermEntries : hubEntries;
  const hubPermDrift =
    scope === "hub" &&
    permDriftPool.length > 1 &&
    new Set(
      permDriftPool.map(({ resolved: eff }) =>
        derivePreset(
          {
            strictMode: eff.strictMode,
            read: eff.read,
            write: eff.write,
            files: eff.files,
            submitAndDelete: eff.submitAndDelete,
          },
          false,
        ),
      ),
    ).size > 1;
  const hubAgentDrift =
    scope === "hub" &&
    hubEntries.length > 1 &&
    new Set(
      hubEntries.map(({ extended, resolved: eff }) =>
        extended
          ? agentActionsPreset(eff)
          : !eff.allowAgentsToAddSites && eff.agentSecretsSignIn === "block"
            ? "block"
            : eff.allowAgentsToAddSites && eff.agentSecretsSignIn === "ask"
              ? "ask"
              : eff.allowAgentsToAddSites && eff.agentSecretsSignIn === "allow"
                ? "allow"
                : "custom",
      ),
    ).size > 1;
  const hubAddSitesDrift = hubDriftFor((eff) => eff.allowAgentsToAddSites);
  const hubSecretsDrift = hubDriftFor((eff) => eff.agentSecretsSignIn);
  const hubSysMgmtDrift = hubDriftFor((eff) => eff.systemManagement, { extendedOnly: true });
  const hubSecConfigDrift = hubDriftFor((eff) => eff.securityConfig, { extendedOnly: true });
  const hubPaymentsDrift = hubDriftFor((eff) => eff.agentPayments, { paymentsOnly: true });
  const hubAutoLaunchDrift = hubDriftFor((eff) => eff.autoLaunchBrowser);
  const hubRunInBgDrift = hubDriftFor((eff) => eff.runInBackground);
  const hubKeepAwakeDrift = hubDriftFor((eff) => eff.keepAwake);
  const hubAutoUpdateDrift = hubDriftFor((eff) => eff.autoUpdate, { extendedOnly: true });

  // Prefer an online, capability-current node as Global baseline so older/offline nodes never
  // force stripped post-beta.15/16 controls to stick on Custom.
  const primaryHubPerm =
    scope === "hub"
      ? (hubEntries.find((e) => e.paymentsSupported && e.online) ??
          hubEntries.find((e) => e.paymentsSupported) ??
          hubEntries.find((e) => e.online))?.resolved ?? effective
      : effective;
  const primaryHubExtended =
    scope === "hub"
      ? (hubEntries.find((e) => e.extended && e.online) ??
          hubEntries.find((e) => e.extended) ??
          hubEntries.find((e) => e.online))?.resolved ?? effective
      : effective;
  const displayedPermEffective = scope === "hub" ? primaryHubPerm : effective;
  const displayedAgentEffective = scope === "hub" ? primaryHubExtended : effective;
  const displayedPermissions: PermissionBundle = {
    strictMode: displayedPermEffective.strictMode,
    read: displayedPermEffective.read,
    write: displayedPermEffective.write,
    files: displayedPermEffective.files,
    submitAndDelete: displayedPermEffective.submitAndDelete,
  };

  const activePreset = hubPermDrift
    ? "custom"
    : derivePreset(displayedPermissions, customActiveScope === scopeExtKey);
  const activeAgentPreset =
    hubAgentDrift || agentCustomScope === scopeExtKey
      ? "custom"
      : agentActionsPreset(displayedAgentEffective);

  const clearDraftModal = () => {
    if (impactTimerRef.current !== null) {
      window.clearTimeout(impactTimerRef.current);
      impactTimerRef.current = null;
    }
    setImpactOpen(false);
    setImpactConflict(null);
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

  const cleanupEmptyProfileLayer = (c: ControlState["controls"]) => {
    if (scope === "profile" && profile && c.profiles[profile.id] && Object.keys(c.profiles[profile.id]!).length === 0) {
      delete c.profiles[profile.id];
    }
  };

  const applyPermissionPreset = (preset: PermissionsPreset) => {
    if (preset === "custom") {
      setDetailsOpen(true);
      setCustomActiveScope(scopeExtKey);
      return;
    }

    const bundle = PRESET_BUNDLES[preset];
    // If user only clicked Custom to peek at Details without changing anything (and no cross-node drift), exit Custom cleanly.
    if (!hubPermDrift && matchesBundle(currentPermissions, bundle)) {
      setCustomActiveScope(null);
      return;
    }

    change((c) => {
      const before = atScope(c);
      const target = getLayer(c);
      const parent =
        scope === "profile"
          ? resolveControls({ ...c, profiles: {} })
          : resolveControls({ ...c, node: {}, profiles: {} });
      delete target.stagingEnabled;
      delete target.filesAndStaging;
      delete target.destructive;
      delete target.submitAndDestructive;
      // Do not keep the legacy combined preset: it would alter agent-action defaults at this layer.
      if (target.permissionsPreset && target.permissionsPreset !== "custom") {
        writeAgentActions(target, before);
      }
      delete target.permissionsPreset;

      const permKeys: readonly PermissionBooleanKey[] = [
        "strictMode",
        "read",
        "write",
        "files",
        "submitAndDelete",
      ];
      for (const k of permKeys) {
        if (scope !== "hub" && bundle[k] === parent[k]) {
          delete target[k];
        } else {
          target[k] = bundle[k];
        }
      }
      cleanupEmptyProfileLayer(c);
    }, scope === "hub");
  };

  const setPermissionBoolFlag = (field: PermissionBooleanKey, nextValue: boolean) => {
    change((c) => {
      const before = atScope(c);
      const target = getLayer(c);
      const parent =
        scope === "profile"
          ? resolveControls({ ...c, profiles: {} })
          : resolveControls({ ...c, node: {}, profiles: {} });
      if (field === "files") {
        delete target.stagingEnabled;
        delete target.filesAndStaging;
      }
      if (field === "submitAndDelete") {
        delete target.destructive;
        delete target.submitAndDestructive;
      }
      // Materialize legacy combined preset before mutating an individual flag so sibling flags stay intact.
      if (target.permissionsPreset && target.permissionsPreset !== "custom") {
        writeAgentActions(target, before);
        const permKeys: readonly PermissionBooleanKey[] = [
          "strictMode",
          "read",
          "write",
          "files",
          "submitAndDelete",
        ];
        for (const k of permKeys) {
          if (k !== field) {
            if (scope !== "hub" && before[k] === parent[k]) delete target[k];
            else target[k] = before[k];
          }
        }
        delete target.permissionsPreset;
      }
      if (scope !== "hub" && nextValue === parent[field]) {
        delete target[field];
      } else {
        target[field] = nextValue;
      }
      cleanupEmptyProfileLayer(c);
    }, scope === "hub");
  };

  const setAgentPreset = (preset: AgentActionsPreset) => {
    if (preset === "custom") {
      setAgentDetailsOpen(true);
      setAgentCustomScope(scopeExtKey);
      return;
    }
    if (!hubAgentDrift && agentActionsPreset(displayedAgentEffective) === preset) {
      setAgentCustomScope(null);
      return;
    }
    change((c) => {
      const target = getLayer(c);
      const parent =
        scope === "profile"
          ? resolveControls({ ...c, profiles: {} })
          : resolveControls({ ...c, node: {}, profiles: {} });
      writeAgentActions(target, preset);
      if (scope !== "hub") {
        delete target.agentActionsPreset;
        if (target.allowAgentsToAddSites === parent.allowAgentsToAddSites) delete target.allowAgentsToAddSites;
        if (target.agentSecretsSignIn === parent.agentSecretsSignIn) delete target.agentSecretsSignIn;
        if (target.systemManagement === parent.systemManagement) delete target.systemManagement;
        if (target.securityConfig === parent.securityConfig) delete target.securityConfig;
      }
      cleanupEmptyProfileLayer(c);
    }, scope === "hub");
  };

  const setAgentAction = <
    K extends "allowAgentsToAddSites" | "agentSecretsSignIn" | "systemManagement" | "securityConfig" | "agentPayments",
  >(
    field: K,
    value: ResolvedControls[K],
  ) => {
    change((c) => {
      const before = atScope(c);
      const target = getLayer(c);
      const parent =
        scope === "profile"
          ? resolveControls({ ...c, profiles: {} })
          : resolveControls({ ...c, node: {}, profiles: {} });
      if (field !== "agentPayments") {
        if (target.agentActionsPreset && target.agentActionsPreset !== "custom") {
          writeAgentActions(target, before);
        }
        delete target.agentActionsPreset;
      }
      if (scope !== "hub" && value === parent[field] &&
          (field === "agentPayments" || !target.permissionsPreset || target.permissionsPreset === "custom")) {
        delete target[field];
      } else if (field === "allowAgentsToAddSites" && typeof value === "boolean") {
        target.allowAgentsToAddSites = value;
      } else if (field === "agentSecretsSignIn" && typeof value === "string") {
        target.agentSecretsSignIn = value as TriStatePermission;
      } else if (field === "systemManagement" && typeof value === "string") {
        target.systemManagement = value as TriStatePermission;
      } else if (field === "securityConfig" && (value === "block" || value === "ask")) {
        target.securityConfig = value;
      } else if (field === "agentPayments" && (value === "block" || value === "ask" || value === "allow")) {
        target.agentPayments = value;
      }
      cleanupEmptyProfileLayer(c);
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
              <div className="hub-advanced-rules-head">
                <h3 className="hub-section-kicker" id="hub-advanced-rules-heading">Locked guardrails</h3>
                <span className="card-sub">Always enforced across every scope</span>
              </div>
              <div className="hub-guardrails-list">
                {["Internal browser pages", "Password changes", "Account deletion"].map((label) => (
                  <div className="hub-advanced-rule" key={label}>
                    <span>{label}</span>
                    <span className="badge is-danger">
                      <PortalIcon name="lock" size={11} />
                      Block · Locked
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>

      <section className="hub-permissions-block hub-agent-actions" aria-labelledby="hub-agent-actions-heading">
        <div className="hub-permissions-head">
          <div className="hub-permissions-copy">
            <h3 id="hub-agent-actions-heading" className="text-[14px] font-semibold m-0">Agent Actions</h3>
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
                value={hubAddSitesDrift ? null : effective.allowAgentsToAddSites ? "on" : "off"}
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
                value={hubSecretsDrift ? null : agentSecretsSignIn}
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
                value={hubSysMgmtDrift ? null : displayedAgentEffective.systemManagement}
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
                value={hubSecConfigDrift ? null : displayedAgentEffective.securityConfig}
                onChange={(value) => {
                  if (value === "block" || value === "ask") {
                    setAgentAction("securityConfig", value);
                  }
                }}
                options={[
                  { value: "block", label: "Block", tone: "deny" },
                  { value: "ask", label: "Ask", tone: "approve" },
                  { value: "allow", label: "Allow", tone: "allow", disabled: true, title: "Security changes always require operator review" },
                ]}
              />
            </div>
            <div className="hub-runtime-row">
              <div className="hub-runtime-copy">
                <strong className="hub-toggle-label">Payments <span className="muted">(safe blind-fill)</span></strong>
              </div>
              <SegmentedControl
                className="compact-seg"
                ariaLabel="Payments"
                role="radiogroup"
                display="text-only"
                size="sm"
                equalWidth
                disabled={isProfileLocked}
                value={hubPaymentsDrift ? null : displayedAgentEffective.agentPayments}
                onChange={(value) => {
                  if (value === "block" || value === "ask" || value === "allow") {
                    setAgentAction("agentPayments", value);
                  }
                }}
                options={[
                  { value: "block", label: "Block", tone: "deny" },
                  { value: "ask", label: "Ask", tone: "approve" },
                  { value: "allow", label: "Allow", tone: "allow" },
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
            value={hubAutoLaunchDrift ? null : autoLaunchMode}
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
            value={hubRunInBgDrift ? null : effective.runInBackground}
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
                value={hubKeepAwakeDrift ? null : effective.keepAwake}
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
                <strong>Update notifications</strong>
              </div>
              <SegmentedControl
                className="compact-seg"
                ariaLabel="Update notifications"
                role="radiogroup"
                display="text-only"
                size="sm"
                equalWidth
                disabled={busy}
                value={hubAutoUpdateDrift ? null : displayedAgentEffective.autoUpdate ? "on" : "off"}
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
          type="button"
          className="btn-secondary"
          onClick={() =>
            change((c) => {
              delete c.profiles[profile.id];
            })
          }
        >
          <PortalIcon name="rotateCcw" size={14} />
          <span>Reset selected profile to inherit</span>
        </button>
      )}
      {pending && (
        <p className="inline-notice is-warn">
          {offlinePendingCount > 0
            ? `Saved · will sync to ${offlinePendingCount} offline ${offlinePendingCount === 1 ? "device" : "devices"} when online`
            : `Syncing to ${pendingNodes.length} ${pendingNodes.length === 1 ? "device" : "devices"}…`}
        </p>
      )}
      {message && (
        <p className={message === "Applied" ? "inline-notice" : "inline-notice is-danger"} role="alert">
          {message}
        </p>
      )}
      {draft && impactOpen && (
        <ControlImpact
          {...{ nodes, profiles, clients, policies, status, draft, states, scope, busy, readOnly }}
          scopeLabel={
            scope === "hub"
              ? "Global"
              : scope === "node"
                ? `Device · ${node?.name ?? id}`
                : `Profile · ${profile?.name ?? profileId}`
          }
          conflictError={impactConflict}
          onReloadLatest={() => {
            clearDraftModal();
            setMessage("");
            refresh();
            reload((n) => n + 1);
          }}
          grantText="Updated agent access settings."
          close={clearDraftModal}
          save={(next) =>
            void run(async () => {
              if (!adapter.saveControls && !adapter.saveHubControls) return;
              let keepModalOpen = false;
              setImpactConflict(null);
              try {
                const entries = Object.entries(next);
                // In cloud Global scope, persist canonically to operator_accounts + fan out atomically
                // across ALL online & offline devices in one RPC so offline devices catch up automatically.
                // Pick the capability-current node's edited hub (matching `primaryHubPerm`, never blindly
                // `entries[0]` which may be an older daemon with stripped keys) merged over the canonical
                // account hub from migration 0030, and pass optimistic revision concurrency.
                if (scope === "hub" && !local && adapter.saveHubControls && entries.length > 0) {
                  const preferredEntry =
                    hubEntries.find((e) => e.paymentsSupported && e.online && next[e.nodeKey]) ??
                    hubEntries.find((e) => e.paymentsSupported && next[e.nodeKey]) ??
                    hubEntries.find((e) => e.extended && e.online && next[e.nodeKey]) ??
                    hubEntries.find((e) => e.extended && next[e.nodeKey]) ??
                    hubEntries.find((e) => e.online && next[e.nodeKey]);
                  const chosenState = preferredEntry ? next[preferredEntry.nodeKey]! : entries[0]![1];
                  const canonicalHub = {
                    ...(status.accountHubControls ?? {}),
                    ...chosenState.controls.hub,
                  } as Record<string, unknown>;
                  for (const legacyKey of [
                    "stagingEnabled", "filesAndStaging", "autoLaunch", "headlessMode", "awake",
                    "submitDelete", "destructive", "submitAndDestructive",
                    "permissionsPreset", "agentActionsPreset",
                  ]) {
                    delete canonicalHub[legacyKey];
                  }
                  const fleetSaved = await adapter.saveHubControls(
                    canonicalHub as ControlState["controls"]["hub"],
                    status.accountHubControlsRevision,
                  );
                  if (fleetSaved !== null) {
                    const updated: Record<string, ControlState> = { ...states };
                    for (const [machine, state] of entries) {
                      updated[machine] = {
                        ...state,
                        controls: { ...state.controls, hub: canonicalHub as ControlState["controls"]["hub"] },
                        revision: state.revision + 1,
                      };
                    }
                    // Persist any ControlImpact node/profile override adoptions or exclusions alongside hub save,
                    // reading each device's post-fanout revision so optimistic concurrency never sends a stale rev.
                    const layerChanges = adapter.saveControls
                      ? entries.filter(([machine, state]) => {
                          const prev = states[machine]?.controls;
                          return (
                            JSON.stringify(prev?.node ?? {}) !== JSON.stringify(state.controls.node ?? {}) ||
                            JSON.stringify(prev?.profiles ?? {}) !== JSON.stringify(state.controls.profiles ?? {})
                          );
                        })
                      : [];
                    if (layerChanges.length > 0 && adapter.saveControls) {
                      const layerResults = await Promise.allSettled(
                        layerChanges.map(async ([machine, state]) => {
                          const targetNode = nodes.find((n) => n.id === machine);
                          const latest = adapter.readControls
                            ? await adapter.readControls(machine).catch(() => null)
                            : null;
                          const freshRevision =
                            latest && typeof latest.revision === "number" && Number.isFinite(latest.revision)
                              ? latest.revision
                              : state.revision + 1;
                          const mergedState: ControlState = {
                            ...state,
                            revision: freshRevision,
                            controls: {
                              ...state.controls,
                              hub: canonicalHub as ControlState["controls"]["hub"],
                            },
                          };
                          const compatibleState = supportsStagingAllowanceControls(targetNode?.daemonVersion)
                            ? mergedState
                            : {
                                ...mergedState,
                                controls: sanitizeControlsForDaemon(mergedState.controls, targetNode?.daemonVersion),
                              };
                          const res = await adapter.saveControls!(machine, compatibleState);
                          const nextRevision =
                            typeof res === "number" && Number.isFinite(res)
                              ? res
                              : res && typeof res === "object" && "revision" in res && typeof (res as { revision?: unknown }).revision === "number"
                                ? (res as { revision: number }).revision
                                : freshRevision + 1;
                          return [machine, { ...compatibleState, revision: nextRevision }] as const;
                        }),
                      );
                      let failedCount = 0;
                      let firstError: unknown;
                      for (const result of layerResults) {
                        if (result.status === "fulfilled") {
                          const [machine, savedState] = result.value;
                          updated[machine] = savedState;
                        } else {
                          failedCount += 1;
                          firstError ??= result.reason;
                        }
                      }
                      setStates(updated);
                      setCustomActiveScope(null);
                      setAgentCustomScope(null);
                      if (failedCount > 0) {
                        const errMsg =
                          firstError instanceof Error
                            ? firstError.message
                            : "Some devices could not save node or profile overrides. Please refresh and try again.";
                        const isRevisionConflict = /revision|conflict|stale|VALIDATION_ERROR|409/i.test(errMsg);
                        if (isRevisionConflict) {
                          keepModalOpen = true;
                          setImpactConflict(
                            "These controls changed on another session before your save finished. Reload the latest controls to review and retry.",
                          );
                        }
                        throw firstError instanceof Error ? firstError : new Error(errMsg);
                      }
                      setMessage("");
                      return;
                    }
                    setStates(updated);
                    setCustomActiveScope(null);
                    setAgentCustomScope(null);
                    setMessage("");
                    return;
                  }
                }
                if (!adapter.saveControls) return;
                const results = await Promise.allSettled(
                  entries.map(async ([machine, state]) => {
                    const targetNode = nodes.find((n) => n.id === machine);
                    const compatibleState = local || supportsStagingAllowanceControls(targetNode?.daemonVersion)
                      ? state
                      : {
                          ...state,
                          controls: sanitizeControlsForDaemon(state.controls, targetNode?.daemonVersion),
                        };
                    const res = await adapter.saveControls!(machine, compatibleState);
                    const nextRevision =
                      typeof res === "number" && Number.isFinite(res)
                        ? res
                        : res && typeof res === "object" && "revision" in res && typeof (res as { revision?: unknown }).revision === "number"
                          ? (res as { revision: number }).revision
                          : state.revision + 1;
                    return [machine, { ...compatibleState, revision: nextRevision }] as const;
                  })
                );
                const updated: Record<string, ControlState> = { ...states };
                let failedCount = 0;
                let firstError: unknown;
                for (const result of results) {
                  if (result.status === "fulfilled") {
                    const [machine, savedState] = result.value;
                    updated[machine] = savedState;
                  } else {
                    failedCount += 1;
                    firstError ??= result.reason;
                  }
                }
                setStates(updated);
                setCustomActiveScope(null);
                setAgentCustomScope(null);
                if (failedCount > 0) {
                  const errMsg =
                    firstError instanceof Error
                      ? firstError.message
                      : "Some devices could not save controls. Please refresh and try again.";
                  const isRevisionConflict = /revision|conflict|stale|VALIDATION_ERROR|409/i.test(errMsg);
                  if (isRevisionConflict) {
                    keepModalOpen = true;
                    setImpactConflict(
                      "These controls changed on another session before your save finished. Reload the latest controls to review and retry.",
                    );
                  }
                  throw firstError instanceof Error ? firstError : new Error(errMsg);
                }
                setMessage(local ? "Applied" : "");
              } finally {
                if (!keepModalOpen) {
                  clearDraftModal();
                  reload((n) => n + 1);
                }
              }
            })
          }
        />
      )}
    </div>
  );
}

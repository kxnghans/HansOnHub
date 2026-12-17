import { Binary, type Scope } from "./ScopePicker";
import { AgentAccess } from "./AgentAccess";
import type { Navigate } from "../types";
import { useEffect, useState } from "react";
import { defaults, resolveControls } from "../../../src/contracts/resolve-controls";
import type { Flags } from "../../../src/contracts/controls";
import type { PortalSnapshot, PortalAdapter, ControlState } from "../types";
import { ControlImpact, labels } from "./ControlImpact";

type Key = keyof Flags;
type Props = Pick<
  PortalSnapshot,
  "nodes" | "profiles" | "policies" | "clients" | "cascadeRules" | "status"
> & {
  selection: Scope;
  navigate: Navigate;
  focusClient?: string;
  adapter: PortalAdapter;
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
  refresh,
}: Props) {
  const { node: nodeId, profile: profileId, level: scope } = selection;
  const [states, setStates] = useState<Record<string, ControlState>>({});
  const [draft, setDraft] = useState<typeof states>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [minutes, setMinutes] = useState(30);
  const [count, setCount] = useState(1);
  const [generation, reload] = useState(0);
  const node = nodes.find((n) => n.id === nodeId) ?? nodes[0];
  const local = adapter.mode === "local";
  const id = node?.id ?? "";
  const available = profiles.filter((p) => p.nodeId === id);
  const profile = available.find((p) => p.id === profileId);
  const [clientId, setClient] = useState(focusClient ?? "");
  const active = clients.filter((c) => !c.revokedAt && c.nodeId === id);
  const client = active.find((c) => c.id === clientId) ?? active[0];
  const key = nodes.map((n) => n.id).join(",");
  const pending = Object.values(states).some((s) => s.applied !== undefined && s.applied !== s.revision);

  useEffect(() => {
    let current = true;
    if (!key) return;
    void Promise.all(
      key.split(",").map(async (node) => {
        const state = await adapter.readControls?.(node);
        const initial: ControlState = {
          revision: 0,
          controls: {
            hub: {},
            node: {},
            advanced: [],
            grants: [],
            profiles: Object.fromEntries(
              profiles
                .filter((p) => p.nodeId === node)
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
        return [node, state ?? initial] as const;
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
  const grant = controls.grants.find(
    (g) =>
      g.profileId === profile?.id &&
      g.clientId === client?.id &&
      g.remaining &&
      Date.parse(g.until) > Date.now()
  );
  return (
    <div className="scoped-controls">
      <h2 className="card-title">Hub controls</h2>
      {(Object.keys(labels) as Key[]).map((k) => (
        <div key={k}>
          <Binary
            label={labels[k]}
            on={selected[k] ?? (scope === "hub" ? defaults[k] : parentEffective[k])}
            disabled={busy || (scope === "profile" && (!profile || profile.isProtected))}
            change={(v) =>
              change((c) => {
                const target =
                  scope === "profile" && profile
                    ? (c.profiles[profile.id] ??= {})
                    : scope === "node"
                      ? c.node
                      : c.hub;
                if (scope !== "hub" && v === parentEffective[k]) delete target[k];
                else target[k] = v;
              }, scope === "hub")
            }
          />
        </div>
      ))}
      {scope !== "profile" && (
        <div className="line-row">
          <span>Keep awake</span>
          <div className="switch-set">
            {(["job", "off", "always"] as const).map((v) => (
              <button
                key={v}
                disabled={busy}
                aria-pressed={
                  (scope === "node" ? resolveControls(controls).awake : (controls.hub.awake ?? "job")) === v
                }
                onClick={() =>
                  change((c) => {
                    if (scope === "node" && parentEffective.awake === v) delete c.node.awake;
                    else c[scope === "node" ? "node" : "hub"].awake = v;
                  }, scope === "hub")
                }
              >
                {v === "job" ? "While a job runs" : v === "off" ? "Off" : "Always"}
              </button>
            ))}
          </div>
        </div>
      )}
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
      {client && scope === "profile" && !profile?.isProtected && (
        <details>
          <summary>Advanced tools &amp; site additions</summary>
          <div className="control-fields">
            <label>
              Client
              <select className="select-input" value={client.id} onChange={(e) => setClient(e.target.value)}>
                {active.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-toggle">
              <input
                type="checkbox"
                checked={controls.advanced.includes(client.id)}
                onChange={(e) =>
                  change((c) => {
                    c.advanced = c.advanced.filter((x) => x !== client.id);
                    if (e.target.checked) c.advanced.push(client.id);
                  })
                }
              />{" "}
              Advanced tools
            </label>
            {profile && !profile.isProtected && controls.advanced.includes(client.id) && (
              <>
                <label>
                  Minutes
                  <input
                    className="select-input"
                    type="number"
                    min={1}
                    max={1440}
                    value={minutes}
                    onChange={(e) => setMinutes(+e.target.value)}
                  />
                </label>
                <label>
                  Site limit
                  <input
                    className="select-input"
                    type="number"
                    min={1}
                    max={100}
                    value={count}
                    onChange={(e) => setCount(+e.target.value)}
                  />
                </label>
                <button
                  className="btn-secondary"
                  disabled={
                    !grant &&
                    (minutes < 1 ||
                      minutes > 1440 ||
                      count < 1 ||
                      count > 100 ||
                      !Number.isInteger(count) ||
                      status.paused)
                  }
                  onClick={() =>
                    change((c) => {
                      c.grants = c.grants.filter(
                        (g) => g.profileId !== profile.id || g.clientId !== client.id
                      );
                      if (!grant)
                        c.grants.push({
                          profileId: profile.id,
                          clientId: client.id,
                          remaining: count,
                          until: new Date(Date.now() + minutes * 60000).toISOString(),
                        });
                    })
                  }
                >
                  {grant ? "Revoke site additions" : "Allow agent to add sites"}
                </button>
              </>
            )}
          </div>
        </details>
      )}
      {pending && <p className="amber">Pending sync</p>}
      {message && <p role="alert">{message}</p>}
      {draft && (
        <ControlImpact
          {...{ nodes, profiles, clients, policies, cascadeRules, status, draft, states, scope, busy }}
          grantText={
            client?.name +
            " on " +
            profile?.name +
            " / " +
            (grant
              ? "Stop adding sites"
              : "Allow up to " + count + " sites for " + minutes + " minutes. Writes still ask.")
          }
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

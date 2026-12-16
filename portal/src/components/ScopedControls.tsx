import { useEffect, useState } from "react";
import { defaults, resolveControls } from "../../../src/contracts/resolve-controls";
import type { Flags } from "../../../src/contracts/controls";
import type { PortalSnapshot, PortalAdapter, ControlState } from "../types";
import { ControlImpact, labels } from "./ControlImpact";

type Key = keyof Flags;
type Props = Pick<
  PortalSnapshot,
  "nodes" | "profiles" | "policies" | "clients" | "cascadeRules" | "status"
> & { adapter: PortalAdapter; refresh: () => void };

export function ScopedControls({
  adapter,
  nodes,
  profiles,
  policies,
  clients,
  cascadeRules,
  status,
  refresh,
}: Props) {
  const focus = new URLSearchParams(location.search).get("focus")?.split(":");
  const [site, setSite] = useState("");
  const [nodeId, setNode] = useState("");
  const [profileId, setProfile] = useState(focus?.[0] === "takeover" ? focus[1] : "");
  const [clientId, setClient] = useState("");
  const [scope, setScope] = useState("hub");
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
  const profile = available.find((p) => p.id === profileId) ?? available[0];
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
                ]),
            ),
          },
        };
        return [node, state ?? initial] as const;
      }),
    )
      .then((rows) => {
        if (current) setStates(Object.fromEntries(rows));
      })
      .catch(() => {
        if (current) setMessage("Controls unavailable. Check node sync.");
      });
    const timer = pending ? window.setTimeout(() => reload((n) => n + 1), 5000) : undefined;
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [key, adapter, generation, pending]);
  const controls = states[id]?.controls;
  if (!controls) return <p role="status">{message || "Waiting for node controls"}</p>;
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
  const sites = policies.filter(
    (p) =>
      p.nodeId === id &&
      p.profileId === profile?.id &&
      !p.revokedAt &&
      p.readAllowed &&
      !p.origin.includes("*") &&
      p.origin.startsWith("https://"),
  );
  const siteOptions = [
    ...new Set([
      ...(profile?.recovery?.origin ? [profile.recovery.origin] : []),
      ...sites.map((p) => p.origin),
    ]),
  ];
  const origin =
    (profile?.recovery?.pending && profile.recovery.origin) ||
    (siteOptions.includes(site) ? site : siteOptions[0]);
  const grant = controls.grants.find(
    (g) =>
      g.profileId === profile?.id &&
      g.clientId === client?.id &&
      g.remaining &&
      Date.parse(g.until) > Date.now(),
  );
  return (
    <div className="scoped-controls">
      <div className="control-fields">
        <label>
          Scope
          <select className="select-input" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="hub">Hub defaults</option>
            <option value="node">Node override</option>
            <option value="profile" disabled={!profile || profile.isProtected}>
              Profile override
            </option>
          </select>
        </label>
        <label>
          Machine
          <select
            className="select-input"
            value={id}
            onChange={(e) => {
              setNode(e.target.value);
              setScope("node");
            }}
          >
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </label>
        {profile && (
          <label>
            Profile
            <select className="select-input" value={profile.id} onChange={(e) => setProfile(e.target.value)}>
              {available.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="control-fields">
        {(Object.keys(labels) as Key[]).map((k) => (
          <label key={k}>
            {labels[k]}
            <select
              className="select-input"
              disabled={busy || (scope === "profile" && (!profile || profile.isProtected))}
              value={String(selected[k] ?? (scope === "hub" ? defaults[k] : "inherit"))}
              onChange={(e) =>
                change((c) => {
                  const target =
                    scope === "profile" && profile
                      ? (c.profiles[profile.id] ??= {})
                      : scope === "node"
                        ? c.node
                        : c.hub;
                  if (e.target.value === "inherit") delete target[k];
                  else target[k] = e.target.value === "true";
                }, scope === "hub")
              }
            >
              {scope !== "hub" && <option value="inherit">Inherit ({parentEffective[k] ? "On" : "Off"})</option>}
              <option value="true">On</option>
              <option value="false">Off</option>
            </select>
          </label>
        ))}
        {scope !== "profile" && (
          <label>
            Keep awake
            <select
              className="select-input"
              value={(scope === "node" ? controls.node.awake : (controls.hub.awake ?? "job")) ?? ""}
              onChange={(e) =>
                change((c) => {
                  const target = scope === "node" ? c.node : c.hub;
                  const v = e.target.value;
                  if (v === "always" || v === "job" || v === "off") target.awake = v;
                  else delete target.awake;
                }, scope === "hub")
              }
            >
              {scope === "node" && <option value="">Inherit</option>}
              <option value="job">While a job runs</option>
              <option value="off">Off</option>
              <option value="always">Always</option>
            </select>
          </label>
        )}
      </div>
      {profile && scope === "profile" && (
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
      {client && (
        <details>
          <summary>Agent access</summary>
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
                        (g) => g.profileId !== profile.id || g.clientId !== client.id,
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
      {profile && local && (
        <div className="control-fields">
          {origin && (
            <label>
              Sign-in site
              <select className="select-input" value={origin} onChange={(e) => setSite(e.target.value)}>
                {siteOptions.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </label>
          )}
          <button
            className="btn-secondary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                if (profile.recovery?.paused) {
                  if (
                    profile.recovery.pending &&
                    !confirm("The last write may have succeeded. Have you checked the site?")
                  )
                    return;
                  await adapter.takeover?.(profile.id, "resume", {
                    origin: profile.recovery.pending ? (profile.recovery.origin ?? origin) : origin,
                    pending: profile.recovery.pending,
                  });
                } else {
                  if (
                    !confirm(
                      "Pause all clients on " +
                        profile.name +
                        "? An active job may be interrupted. Open a visible browser on this machine.",
                    )
                  )
                    return;
                  await adapter.takeover?.(profile.id, "takeover", { origin, confirm: true });
                }
              })
            }
          >
            {profile.recovery?.paused ? "Done, check login" : "Take over"}
          </button>
          {profile.recovery?.paused && (
            <button
              className="btn-secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await adapter.takeover?.(profile.id, "takeover", { origin, confirm: true });
                })
              }
            >
              Open visible browser
            </button>
          )}
          {profile.recovery?.paused && origin && origin === profile.loginOrigin && (
            <button
              className="btn-secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await adapter.takeover?.(profile.id, "autofill", { origin });
                  setMessage("Finish sign-in on this machine, then select Done.");
                })
              }
            >
              Autofill locally
            </button>
          )}
          {profile.recovery?.pending && <strong>Unknown outcome. Check the site before retrying.</strong>}
        </div>
      )}
      {!local && <p>Sign in on the machine running Chrome. {pending ? "Pending sync" : ""}</p>}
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
                for (const [machine, state] of Object.entries(next)) await adapter.saveControls(machine, state);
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

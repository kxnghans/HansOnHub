import * as Tabs from "@radix-ui/react-tabs";
import { useCallback, useEffect, useState } from "react";
import { BrandMark } from "./components/BrandMark";
import type {
  CascadeLevel,
  ClientScopeMode,
  PermissionTier,
  PortalAdapter,
  PortalSnapshot,
} from "./types";

const MCP_SNIPPETS = (endpoint: string) => [
  { label: "Executor", code: `apps.importCustom({ url: "${endpoint}", name: "HansOnHub" })` },
  {
    label: "Claude",
    code: JSON.stringify({ mcpServers: { hansonhub: { type: "http", url: endpoint } } }, null, 2),
  },
  {
    label: "Cursor",
    code: JSON.stringify({ mcpServers: { hansonhub: { url: endpoint } } }, null, 2),
  },
  { label: "Codex", code: `[mcp_servers.hansonhub]\nurl = "${endpoint}"` },
  {
    label: "T3 Code",
    code: JSON.stringify({ name: "hansonhub", transport: "http", url: endpoint }, null, 2),
  },
];

const BYO_TUNNELS = [
  { name: "Tailscale", cmd: "hansonhub up --tunnel tailscale" },
  { name: "Cloudflare Tunnel", cmd: "hansonhub up --tunnel cloudflared" },
  { name: "ngrok", cmd: "hansonhub up --tunnel ngrok" },
];

export function App({ adapter }: { adapter: PortalAdapter }) {
  const [snapshot, setSnapshot] = useState<PortalSnapshot | null>(null);
  const [tab, setTab] = useState<string>("sites");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  // Form states
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newProfileName, setNewProfileName] = useState("");
  const [newClientName, setNewClientName] = useState("");
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [grantOriginVal, setGrantOriginVal] = useState("");
  const [grantInteract, setGrantInteract] = useState<"deny" | "approve" | "allow">("approve");
  const [cascadeLevel, setCascadeLevel] = useState<CascadeLevel>("origin");
  const [cascadeOrigin, setCascadeOrigin] = useState("");
  const [cascadeAction, setCascadeAction] = useState("");
  const [cascadeTier, setCascadeTier] = useState<PermissionTier>("ask");
  const [cascadeLocked, setCascadeLocked] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const refresh = useCallback(async () => {
    try {
      const next = await adapter.loadSnapshot();
      setSnapshot(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load portal data.");
    }
  }, [adapter]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 10_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const runAction = async (fn: () => Promise<void>, successMessage: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setNotice(successMessage);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  const copySnippet = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`Copied ${label} config to clipboard.`);
    } catch {
      setNotice(`Clipboard unavailable. Copy manually: ${text}`);
    }
  };

  if (!snapshot) {
    return (
      <div className="portal-shell">
        <main className="portal-main">
          <div className="portal-panel">
            <p className="muted">Connecting to HansOnHub...</p>
          </div>
        </main>
      </div>
    );
  }

  const pendingApprovals = snapshot.approvals.filter((a) => a.status === "pending");
  const pendingProposals = snapshot.proposals.filter((p) => p.status === "pending");
  const pendingTotal = pendingApprovals.length + pendingProposals.length;

  return (
    <div className="portal-shell">
      <header className="portal-header">
        <div className="portal-header-inner">
          <a className="portal-brand" href={adapter.mode === "cloud" ? "/" : "/"}>
            <BrandMark size={28} />
            <span>HansOnHub {adapter.mode === "local" ? "Guest Console" : "Control Portal"}</span>
          </a>

          <div className="portal-header-actions">
            <span
              className={`status-pill mono ${
                snapshot.status.paused
                  ? "warn"
                  : snapshot.status.connected
                    ? "good"
                    : "danger"
              }`}
              data-testid="connected-ping"
            >
              <span className="status-dot" />
              {snapshot.status.paused
                ? "Paused"
                : snapshot.status.connected
                  ? "Connected"
                  : "Offline"}
            </span>

            {!snapshot.auth.requiresSignIn && (
              <button
                type="button"
                className={`btn ${snapshot.status.paused ? "primary" : "warn"}`}
                disabled={busy}
                onClick={() =>
                  void runAction(
                    () => adapter.setPaused(!snapshot.status.paused),
                    snapshot.status.paused ? "Nodes resumed." : "All nodes paused."
                  )
                }
              >
                {snapshot.status.paused ? "Resume All Nodes" : "Pause All Nodes"}
              </button>
            )}

            <button
              type="button"
              className="btn"
              onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
            >
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>

            {adapter.mode === "cloud" && !snapshot.auth.requiresSignIn && adapter.signOut && (
              <button
                type="button"
                className="btn"
                onClick={() => void runAction(() => adapter.signOut!(), "Signed out.")}
              >
                Sign out
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="portal-main">
        {notice && (
          <div className="banner good" role="status" aria-live="polite">
            {notice}
          </div>
        )}
        {error && (
          <div className="banner danger" role="alert">
            {error}
          </div>
        )}

        {snapshot.auth.requiresSignIn ? (
          <section className="portal-panel signin-wrap" aria-labelledby="signin-title">
            <div className="portal-row">
              <h1 id="signin-title">Sign in to HansOnHub</h1>
              {adapter.switchEnv && (
                <select
                  aria-label="Control plane environment"
                  value={snapshot.auth.env}
                  onChange={(e) => {
                    adapter.switchEnv!(e.target.value === "qa" ? "qa" : "prod");
                    void refresh();
                  }}
                >
                  <option value="prod">Production</option>
                  <option value="qa">QA</option>
                </select>
              )}
            </div>
            <p className="muted">
              Manage paired machines, 5-level policy cascades, remote approvals, and billing.
              Cookies and passwords always remain on your machine.
            </p>

            <div className="portal-stack">
              {snapshot.auth.githubEnabled && adapter.startOAuth && (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => adapter.startOAuth!("github")}
                >
                  Continue with GitHub
                </button>
              )}
              {snapshot.auth.googleEnabled && adapter.startOAuth && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => adapter.startOAuth!("google")}
                >
                  Continue with Google
                </button>
              )}
            </div>

            <form
              className="portal-stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (!adapter.signInWithPassword) return;
                void runAction(
                  () => adapter.signInWithPassword!(email.trim(), password),
                  "Signed in."
                );
              }}
            >
              <div className="field">
                <label htmlFor="portal-email">Email</label>
                <input
                  id="portal-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                />
              </div>
              <div className="field">
                <label htmlFor="portal-password">Password</label>
                <input
                  id="portal-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <button type="submit" className="btn primary" disabled={busy}>
                Sign in with Email
              </button>
            </form>
          </section>
        ) : (
          <Tabs.Root value={tab} onValueChange={setTab}>
            <Tabs.List className="portal-tabs-list" aria-label="Control Portal sections">
              <Tabs.Trigger className="portal-tab-trigger" value="sites">
                Sites &amp; Nodes ({snapshot.profiles.length})
              </Tabs.Trigger>
              <Tabs.Trigger className="portal-tab-trigger" value="cascade">
                5-Level Policy Cascade ({snapshot.cascadeRules.length})
              </Tabs.Trigger>
              <Tabs.Trigger className="portal-tab-trigger" value="clients">
                AI Clients &amp; MCP ({snapshot.clients.length})
              </Tabs.Trigger>
              <Tabs.Trigger className="portal-tab-trigger" value="approvals">
                Approvals &amp; Proposals {pendingTotal > 0 ? `(${pendingTotal})` : ""}
              </Tabs.Trigger>
              <Tabs.Trigger className="portal-tab-trigger" value="privacy">
                Data &amp; Privacy
              </Tabs.Trigger>
            </Tabs.List>

            {/* Tab 1: Connected Sites, Blocked Origins 1-Click Allow, Profiles & Nodes */}
            <Tabs.Content value="sites" className="portal-stack">
              {snapshot.blockedOrigins.length > 0 && (
                <section className="portal-panel" aria-label="Blocked origins quick allow">
                  <h2>Blocked attempts (1-click Allow domain)</h2>
                  <div className="portal-grid">
                    {snapshot.blockedOrigins.map((b) => (
                      <div
                        key={`${b.clientId}-${b.profileId}-${b.origin}`}
                        className="portal-card"
                      >
                        <div className="portal-row">
                          <strong className="mono">{b.origin}</strong>
                          <span className="status-pill warn mono">{b.count} hits</span>
                        </div>
                        <p className="muted">
                          Client <span className="mono">{b.clientId}</span> · Profile{" "}
                          <span className="mono">{b.profileId}</span>
                        </p>
                        <button
                          type="button"
                          className="btn primary"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () =>
                                adapter.grantOrigin({
                                  clientId: b.clientId,
                                  profileId: b.profileId,
                                  origin: b.origin,
                                  interactMode: "approve",
                                  nodeId: b.nodeId,
                                }),
                              `Allowed ${b.origin} (read + ask on writes).`
                            )
                          }
                        >
                          Allow domain
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section className="portal-panel">
                <div className="portal-row">
                  <h2>Browser profiles &amp; origin grants</h2>
                  <span className="muted mono">{snapshot.status.endpoint}</span>
                </div>

                {adapter.createProfile && (
                  <form
                    className="field-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newProfileName.trim()) return;
                      void runAction(async () => {
                        await adapter.createProfile!(newProfileName.trim());
                        setNewProfileName("");
                      }, "Profile created.");
                    }}
                  >
                    <div className="field">
                      <label htmlFor="new-profile-name">New browser profile</label>
                      <input
                        id="new-profile-name"
                        value={newProfileName}
                        onChange={(e) => setNewProfileName(e.target.value)}
                        placeholder="Work or Personal"
                      />
                    </div>
                    <button type="submit" className="btn primary" disabled={busy}>
                      Add profile
                    </button>
                  </form>
                )}

                <div className="portal-grid">
                  {snapshot.profiles.map((p) => (
                    <div key={`${p.nodeId ?? "local"}-${p.id}`} className="portal-card">
                      <div className="portal-row">
                        <strong>{p.name}</strong>
                        <span className="status-pill mono">{p.healthStatus}</span>
                      </div>
                      <p className="muted mono">ID: {p.id}</p>
                    </div>
                  ))}
                  {snapshot.profiles.length === 0 && (
                    <p className="muted">No profiles registered yet.</p>
                  )}
                </div>

                <h3>Active origin allowlists</h3>
                {snapshot.clients.length > 0 && snapshot.profiles.length > 0 && (
                  <form
                    className="field-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!grantOriginVal.trim()) return;
                      const client = snapshot.clients[0];
                      const profile = snapshot.profiles[0];
                      void runAction(async () => {
                        await adapter.grantOrigin({
                          clientId: client.id,
                          profileId: profile.id,
                          origin: grantOriginVal.trim(),
                          interactMode: grantInteract,
                          nodeId: profile.nodeId ?? snapshot.nodes[0]?.id,
                        });
                        setGrantOriginVal("");
                      }, `Granted ${grantOriginVal.trim()}.`);
                    }}
                  >
                    <div className="field">
                      <label htmlFor="grant-origin-input">Allow canonical origin</label>
                      <input
                        id="grant-origin-input"
                        value={grantOriginVal}
                        onChange={(e) => setGrantOriginVal(e.target.value)}
                        placeholder="https://linear.app"
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="grant-interact-mode">Write mode</label>
                      <select
                        id="grant-interact-mode"
                        value={grantInteract}
                        onChange={(e) =>
                          setGrantInteract(e.target.value as "deny" | "approve" | "allow")
                        }
                      >
                        <option value="deny">Read-only (Block writes)</option>
                        <option value="approve">Ask on writes (1-tap)</option>
                        <option value="allow">Auto (Hands-off)</option>
                      </select>
                    </div>
                    <button type="submit" className="btn primary" disabled={busy}>
                      Grant origin
                    </button>
                  </form>
                )}

                <div className="portal-stack">
                  {snapshot.policies
                    .filter((pol) => !pol.revokedAt)
                    .map((pol) => (
                      <div key={pol.id} className="portal-card">
                        <div className="portal-row">
                          <div className="portal-stack">
                            <strong className="mono">{pol.origin}</strong>
                            <span className="muted mono">
                              Client {pol.clientId} · Profile {pol.profileId}
                            </span>
                          </div>
                          <div className="portal-row">
                            <span className="status-pill mono">{pol.interactMode}</span>
                            <button
                              type="button"
                              className="btn danger"
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  () => adapter.revokePolicy(pol.id),
                                  `Revoked ${pol.origin}.`
                                )
                              }
                            >
                              Revoke
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              </section>

              <section className="portal-panel">
                <h2>Nodes &amp; zero lock-in BYO tunnels</h2>
                <div className="portal-grid">
                  {snapshot.nodes.map((node) => (
                    <div key={node.id} className="portal-card">
                      <div className="portal-row">
                        <strong>{node.name}</strong>
                        <span className={`status-pill mono ${node.status === "online" ? "good" : "warn"}`}>
                          {node.status}
                        </span>
                      </div>
                      <p className="muted mono">
                        {node.transport} · v{node.daemonVersion}
                      </p>
                    </div>
                  ))}
                  {BYO_TUNNELS.map((t) => (
                    <div key={t.name} className="portal-card">
                      <div className="portal-row">
                        <strong>{t.name}</strong>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => void copySnippet(t.cmd, t.name)}
                        >
                          Copy command
                        </button>
                      </div>
                      <pre className="code-block">
                        <code>{t.cmd}</code>
                      </pre>
                    </div>
                  ))}
                </div>
              </section>
            </Tabs.Content>

            {/* Tab 2: 5-Level Deny-Wins Policy Cascade */}
            <Tabs.Content value="cascade" className="portal-stack">
              <section className="portal-panel">
                <h2>5-level deny-wins policy cascade</h2>
                <p className="muted">
                  Evaluates Global/Org -&gt; Node -&gt; Profile -&gt; Domain/Origin -&gt; Action.
                  Locked Block rules at any parent level cannot be loosened by narrower rules.
                </p>

                <form
                  className="field-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runAction(async () => {
                      await adapter.upsertCascadeRule({
                        scopeLevel: cascadeLevel,
                        origin: cascadeOrigin.trim() || null,
                        actionCategory: cascadeAction || null,
                        tier: cascadeTier,
                        locked: cascadeLocked,
                      });
                      setCascadeOrigin("");
                    }, "Policy cascade rule saved.");
                  }}
                >
                  <div className="field">
                    <label htmlFor="cascade-level">Scope level</label>
                    <select
                      id="cascade-level"
                      value={cascadeLevel}
                      onChange={(e) => setCascadeLevel(e.target.value as CascadeLevel)}
                    >
                      <option value="global_org">1. Global / Org</option>
                      <option value="node">2. Node</option>
                      <option value="profile">3. Profile</option>
                      <option value="origin">4. Domain / Origin</option>
                      <option value="action">5. Action</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="cascade-origin">Origin (optional)</label>
                    <input
                      id="cascade-origin"
                      value={cascadeOrigin}
                      onChange={(e) => setCascadeOrigin(e.target.value)}
                      placeholder="https://chase.com"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="cascade-action">Action (optional)</label>
                    <select
                      id="cascade-action"
                      value={cascadeAction}
                      onChange={(e) => setCascadeAction(e.target.value)}
                    >
                      <option value="">All actions</option>
                      <option value="read">read</option>
                      <option value="click">click</option>
                      <option value="fill">fill</option>
                      <option value="submit">submit</option>
                      <option value="upload">upload</option>
                      <option value="download">download</option>
                      <option value="password_change">password_change</option>
                      <option value="account_delete">account_delete</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="cascade-tier">Tier</label>
                    <select
                      id="cascade-tier"
                      value={cascadeTier}
                      onChange={(e) => setCascadeTier(e.target.value as PermissionTier)}
                    >
                      <option value="auto">Auto</option>
                      <option value="ask">Ask</option>
                      <option value="block">Block</option>
                    </select>
                  </div>
                  <label className="status-pill">
                    <input
                      type="checkbox"
                      checked={cascadeLocked}
                      onChange={(e) => setCascadeLocked(e.target.checked)}
                    />
                    Locked
                  </label>
                  <button type="submit" className="btn primary" disabled={busy}>
                    Save rule
                  </button>
                </form>

                <div className="portal-stack">
                  {snapshot.cascadeRules.map((rule) => (
                    <div key={rule.id} className="portal-card">
                      <div className="portal-row">
                        <span className="status-pill mono">{rule.scopeLevel}</span>
                        <span
                          className={`status-pill mono ${
                            rule.tier === "block"
                              ? "danger"
                              : rule.tier === "ask"
                                ? "warn"
                                : "good"
                          }`}
                        >
                          {rule.tier.toUpperCase()} {rule.locked ? "(LOCKED)" : ""}
                        </span>
                        <span className="mono">{rule.origin || "All origins"}</span>
                        <span className="muted mono">{rule.actionCategory || "All actions"}</span>
                        <button
                          type="button"
                          className="btn danger"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () => adapter.revokeCascadeRule(rule.id),
                              "Cascade rule revoked."
                            )
                          }
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                  {snapshot.cascadeRules.length === 0 && (
                    <p className="muted">
                      No custom cascade rules yet. Built-in hard blocks on password changes and
                      account deletions remain active.
                    </p>
                  )}
                </div>
              </section>
            </Tabs.Content>

            {/* Tab 3: AI Clients, Scope Selector (HC-01), and 1-Click MCP Config Copy */}
            <Tabs.Content value="clients" className="portal-stack">
              <section className="portal-panel">
                <h2>1-click MCP client config</h2>
                <p className="muted">
                  Drop your endpoint into Executor, Claude, Cursor, Codex, or T3 Code.
                </p>
                <div className="portal-row">
                  {MCP_SNIPPETS(snapshot.status.endpoint).map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      className="btn"
                      onClick={() => void copySnippet(item.code, item.label)}
                    >
                      Copy {item.label}
                    </button>
                  ))}
                </div>
              </section>

              <section className="portal-panel">
                <h2>Connected AI clients &amp; scopes</h2>
                {adapter.createClient && (
                  <form
                    className="field-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newClientName.trim()) return;
                      void runAction(async () => {
                        const res = await adapter.createClient!(newClientName.trim());
                        setCreatedToken(res.token ?? null);
                        setNewClientName("");
                      }, "AI client token created.");
                    }}
                  >
                    <div className="field">
                      <label htmlFor="new-client-name">Create local AI client</label>
                      <input
                        id="new-client-name"
                        value={newClientName}
                        onChange={(e) => setNewClientName(e.target.value)}
                        placeholder="Claude Code or Cursor"
                      />
                    </div>
                    <button type="submit" className="btn primary" disabled={busy}>
                      Create token
                    </button>
                  </form>
                )}

                {createdToken && (
                  <div className="banner good">
                    <p>Save this one-time bearer token now:</p>
                    <pre className="code-block">
                      <code>{createdToken}</code>
                    </pre>
                  </div>
                )}

                <div className="portal-stack">
                  {snapshot.clients.map((c) => (
                    <div key={`${c.nodeId ?? "local"}-${c.id}`} className="portal-card">
                      <div className="portal-row">
                        <div>
                          <strong>{c.name}</strong>{" "}
                          <span className="muted mono">({c.tokenPrefix || c.id})</span>
                        </div>
                        <div className="portal-row">
                          <select
                            aria-label={`Scope for ${c.name}`}
                            disabled={busy || Boolean(c.revokedAt)}
                            value={c.scopeMode}
                            onChange={(e) =>
                              void runAction(
                                () =>
                                  adapter.setClientScope(
                                    c.id,
                                    e.target.value as ClientScopeMode,
                                    c.nodeId
                                  ),
                                `Updated scope for ${c.name}.`
                              )
                            }
                          >
                            <option value="none">Scope: None (Explicit grants only)</option>
                            <option value="some">Scope: Some</option>
                            <option value="all_non_protected">Scope: All non-protected reads</option>
                          </select>
                          {!c.revokedAt ? (
                            <button
                              type="button"
                              className="btn danger"
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  () => adapter.revokeClient(c.id, c.nodeId),
                                  `Revoked ${c.name}.`
                                )
                              }
                            >
                              Revoke
                            </button>
                          ) : (
                            <span className="status-pill danger mono">Revoked</span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </Tabs.Content>

            {/* Tab 4: Pending Write Approvals, request_policy_change Proposals & Audit Feed */}
            <Tabs.Content value="approvals" className="portal-stack">
              <section className="portal-panel">
                <h2>Pending policy change proposals (request_policy_change)</h2>
                {pendingProposals.length === 0 ? (
                  <p className="muted">No pending agent policy proposals.</p>
                ) : (
                  pendingProposals.map((pr) => (
                    <div key={pr.id} className="portal-card">
                      <div className="portal-row">
                        <strong className="mono">{pr.origin}</strong>
                        <span className="status-pill warn mono">
                          {pr.actionCategory || "origin"} -&gt; {pr.requestedTier.toUpperCase()}
                        </span>
                      </div>
                      <p className="muted">{pr.reason}</p>
                      <div className="portal-row">
                        <button
                          type="button"
                          className="btn primary"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () => adapter.decideProposal(pr.id, "approved"),
                              `Approved policy proposal for ${pr.origin}.`
                            )
                          }
                        >
                          Approve proposal
                        </button>
                        <button
                          type="button"
                          className="btn danger"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () => adapter.decideProposal(pr.id, "denied"),
                              `Denied policy proposal for ${pr.origin}.`
                            )
                          }
                        >
                          Deny proposal
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </section>

              <section className="portal-panel">
                <h2>Pending write approvals</h2>
                {pendingApprovals.length === 0 ? (
                  <p className="muted">No pending write approvals.</p>
                ) : (
                  pendingApprovals.map((a) => (
                    <div key={a.id} className="portal-card">
                      <div className="portal-row">
                        <strong className="mono">{a.origin}</strong>
                        <span className="status-pill warn mono">{a.actionType}</span>
                      </div>
                      <p className="muted">{a.targetSummary}</p>
                      <div className="portal-row">
                        <button
                          type="button"
                          className="btn primary"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () => adapter.decideApproval(a.id, "approved"),
                              `Approved ${a.actionType} on ${a.origin}.`
                            )
                          }
                        >
                          Approve once
                        </button>
                        <button
                          type="button"
                          className="btn danger"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () => adapter.decideApproval(a.id, "denied"),
                              `Denied ${a.actionType} on ${a.origin}.`
                            )
                          }
                        >
                          Deny
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </section>

              <section className="portal-panel">
                <h2>Recent metadata audit feed</h2>
                <div className="portal-stack">
                  {snapshot.audit.slice(0, 15).map((e) => (
                    <div key={e.id} className="portal-row">
                      <span className="mono">{e.action}</span>
                      <span className="muted mono">{e.origin || "local"}</span>
                      <span
                        className={`status-pill mono ${
                          e.decision === "allow"
                            ? "good"
                            : e.decision === "pending_approval"
                              ? "warn"
                              : "danger"
                        }`}
                      >
                        {e.reasonCode}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </Tabs.Content>

            {/* Tab 5: Data & Privacy + Usage & Billing */}
            <Tabs.Content value="privacy" className="portal-stack">
              {adapter.mode === "cloud" && (
                <section className="portal-panel">
                  <div className="portal-row">
                    <h2>Usage &amp; billing</h2>
                    <span className="status-pill mono">
                      Plan: {snapshot.status.planTier || "free"}
                    </span>
                  </div>
                  <p className="muted mono">
                    Hosted relay calls: {snapshot.status.monthlyCallsUsed ?? 0} /{" "}
                    {snapshot.status.monthlyCallCap ?? 1000} this cycle
                  </p>
                  <div className="portal-row">
                    {adapter.openBillingCheckout && (
                      <button
                        type="button"
                        className="btn primary"
                        disabled={busy}
                        onClick={() =>
                          void runAction(async () => {
                            const url = await adapter.openBillingCheckout!();
                            window.location.assign(url);
                          }, "Opening Stripe Checkout...")
                        }
                      >
                        Get HansOn Relay ($15/mo)
                      </button>
                    )}
                    {adapter.openBillingPortal && snapshot.status.stripeStatus && (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() =>
                          void runAction(async () => {
                            const url = await adapter.openBillingPortal!();
                            window.location.assign(url);
                          }, "Opening Billing Portal...")
                        }
                      >
                        Manage billing
                      </button>
                    )}
                  </div>
                </section>
              )}

              <section className="portal-panel">
                <h2>Data &amp; privacy controls</h2>
                <p className="muted">
                  Zero cookies, passwords, or webpage HTML ever leave your machine. Inspect synced
                  metadata counts, opt out of analytics, export JSON, or wipe all control data in
                  one click.
                </p>

                <div className="portal-grid">
                  <div className="portal-card">
                    <strong>Stored metadata summary</strong>
                    <p className="muted mono">
                      Nodes: {snapshot.nodes.length} · Profiles: {snapshot.profiles.length} ·
                      Policies: {snapshot.policies.length} · Cascade rules:{" "}
                      {snapshot.cascadeRules.length} · Audit rows: {snapshot.audit.length}
                    </p>
                  </div>

                  <div className="portal-card">
                    <strong>Privacy-first analytics</strong>
                    <p className="muted">
                      {adapter.mode === "local"
                        ? "Guest Mode always makes zero outbound analytics requests."
                        : "Cookieless, IP-discarded event counts with zero URLs or PII."}
                    </p>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          () => adapter.setTelemetryEnabled(!snapshot.status.telemetryEnabled),
                          snapshot.status.telemetryEnabled
                            ? "Analytics opted out."
                            : "Privacy-first analytics enabled."
                        )
                      }
                    >
                      {snapshot.status.telemetryEnabled
                        ? "Opt out of analytics"
                        : "Enable privacy-first analytics"}
                    </button>
                  </div>
                </div>

                <div className="portal-row">
                  <button
                    type="button"
                    className="btn primary"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        const data = await adapter.exportPrivacyData();
                        const blob = new Blob([JSON.stringify(data, null, 2)], {
                          type: "application/json",
                        });
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement("a");
                        link.href = url;
                        link.download = "hansonhub-privacy-export.json";
                        link.click();
                        URL.revokeObjectURL(url);
                      }, "Exported privacy metadata JSON.")
                    }
                  >
                    Export JSON metadata
                  </button>

                  {!confirmPurge ? (
                    <button
                      type="button"
                      className="btn danger"
                      disabled={busy}
                      onClick={() => setConfirmPurge(true)}
                    >
                      {adapter.mode === "local"
                        ? "Reset Guest Data"
                        : "Wipe Cloud Control Data"}
                    </button>
                  ) : (
                    <div className="portal-row">
                      <button
                        type="button"
                        className="btn danger"
                        disabled={busy}
                        onClick={() =>
                          void runAction(async () => {
                            await adapter.purgeOrResetData();
                            setConfirmPurge(false);
                          }, "Control data wiped cleanly.")
                        }
                      >
                        Confirm permanent wipe
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setConfirmPurge(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </section>
            </Tabs.Content>
          </Tabs.Root>
        )}
      </main>
    </div>
  );
}

import { useState } from "react";
import { PortalModal } from "./Modals";
import type { PortalAdapter, PortalSnapshot } from "../types";
import { normalizeSiteOriginInput } from "../utils/workspace";

interface Props {
  adapter: PortalAdapter;
  snapshot: PortalSnapshot;
  close: () => void;
  connect: () => void;
  refresh: () => Promise<unknown>;
}

export function SetupWizardModal({ adapter, snapshot, close, connect, refresh }: Props) {
  const [name, setName] = useState(snapshot.account.displayName);
  const [username, setUsername] = useState(snapshot.account.username);
  const [routine, setRoutine] = useState(false);
  const [host, setHost] = useState("");
  const [clientId, setClient] = useState("");
  const [profileId, setProfile] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const clients = snapshot.clients.filter((c) => !c.revokedAt);
  const client = clients.find((c) => c.id === clientId) ?? clients[0];
  const profiles = snapshot.profiles.filter((p) => p.nodeId === client?.nodeId && !p.isProtected);
  const profile = profiles.find((p) => p.id === profileId) ?? profiles[0];
  const [task, setTask] = useState<{ origin: string; start: number }>();
  const complete =
    task &&
    snapshot.audit.some(
      (a) =>
        a.origin === task.origin &&
        a.clientId === client?.id &&
        Date.parse(a.ts) >= task.start &&
        a.decision === "allow" &&
        (a.action === "mcp.read_page" || a.action.startsWith("mcp.interact.")),
    );
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      if (adapter.updateAccountProfile)
        await adapter.updateAccountProfile({
          displayName: name.trim(),
          username: username.replace(/^@/, "").trim(),
        });
      else
        localStorage.setItem(
          "hansonhub.operator",
          JSON.stringify({ displayName: name.trim(), username: username.trim() }),
        );
      if (!client) {
        connect();
        return;
      }
      if (!profile) {
        await adapter.createProfile?.("Personal");
        await refresh();
        return;
      }
      const site = normalizeSiteOriginInput(host);
      if (!site.ok || site.isWildcard) throw new Error("Enter one exact site.");
      if (
        snapshot.policies.some(
          (p) =>
            p.nodeId === profile.nodeId &&
            p.clientId === client.id &&
            p.profileId === profile.id &&
            p.origin === site.origin,
        )
      ) {
        throw new Error("This site already has a rule. Review it in the workspace.");
      }
      await adapter.grantOrigin({
        clientId: client.id,
        profileId: profile.id,
        nodeId: profile.nodeId,
        origin: site.origin,
        interactMode: "approve",
        ...(!routine
          ? {
              actionRules: {
                click: "block",
                press: "block",
                fill: "block",
                select: "block",
                submit: "block",
                dialog: "block",
                upload: "block",
                download: "block",
              },
            }
          : {}),
      });
      setTask({ origin: site.origin, start: Date.now() });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save setup.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <PortalModal open title="Your first task" icon="globe" onClose={close}>
      <div className="modal-body">
        {!task ? (
          <>
            <strong>Operator Pass</strong>
            <div className="control-fields">
              <label>
                Display name
                <input className="select-input" value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                @username
                <input
                  className="select-input"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>
            </div>
            <label>
              Starting permissions
              <select
                className="select-input"
                value={routine ? "routine" : "read"}
                onChange={(e) => setRoutine(e.target.value === "routine")}
              >
                <option value="read">Read only</option>
                <option value="routine">Approved routine</option>
              </select>
            </label>
            <p>
              {routine
                ? "Review writes before they run. Remember only the actions you approve."
                : "Your agent can read this site. Writes stay blocked."}
            </p>
            {client && (
              <label>
                Agent
                <select
                  className="select-input"
                  value={client.id}
                  onChange={(e) => setClient(e.target.value)}
                >
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {profile && (
              <>
                <label>
                  Profile
                  <select
                    className="select-input"
                    value={profile.id}
                    onChange={(e) => setProfile(e.target.value)}
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Website
                  <input
                    className="select-input"
                    placeholder="example.com"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                  />
                </label>
              </>
            )}
            <button
              className="btn-primary"
              disabled={busy || !name.trim() || !username.trim() || (!!client && !profile && !adapter.createProfile)}
              onClick={submit}
            >
              {!client
                ? "Connect one agent"
                : profile
                  ? "Allow this site"
                  : adapter.createProfile
                    ? "Create personal profile"
                    : "Pair a node first"}
            </button>
          </>
        ) : (
          <>
            <p>
              Ask {client?.name} to open {task.origin} and summarize the page.
            </p>
            <button className="btn-primary" onClick={complete ? close : () => void refresh()}>
              {complete ? "Finish setup" : "Check task progress"}
            </button>
          </>
        )}
        {error && <div role="alert">{error}</div>}
        <button className="btn-secondary" onClick={close}>
          Open workspace
        </button>
      </div>
    </PortalModal>
  );
}

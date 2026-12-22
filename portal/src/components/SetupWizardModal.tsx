import { CommandSetupActions } from "./CommandSetupActions";
import { LAUNCH_COMMAND } from "../data/catalog";
import { verifiedRead } from "../utils/access";
import { matchesPolicyOrigin } from "../utils/origin-scope";
import { siteRules } from "../utils/site-policy";
import { useState } from "react";
import { Select } from "@hansonhub/ui";
import { PortalModal } from "./Modals";
import type { PortalAdapter, PortalSnapshot } from "../types";
import { normalizeSiteOriginInput } from "../utils/workspace";

interface Props {
  adapter: PortalAdapter;
  snapshot: PortalSnapshot;
  close: () => void;
  connect: () => void;
  onCopy: (text: string, label: string) => void;
  refresh: () => Promise<unknown>;
}

export function SetupWizardModal({ adapter, snapshot, close, connect, onCopy, refresh }: Props) {
  const [host, setHost] = useState("hansonhub.dev");
  const [clientId, setClient] = useState("");
  const [profileId, setProfile] = useState("");
  const [checkedProfile, setCheckedProfile] = useState("");
  const [secure, setSecure] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const clients = snapshot.clients.filter((c) => !c.revokedAt);
  const clientKey = (c: PortalSnapshot["clients"][number]) => c.nodeId + "::" + c.id;
  const client = clients.find((c) => clientKey(c) === clientId) ?? clients[0];
  const profiles = snapshot.profiles.filter((p) => p.nodeId === client?.nodeId && !p.isProtected);
  const profile = profiles.find((p) => p.id === profileId) ?? profiles[0];
  const selectedKey = profile ? profile.nodeId + "::" + profile.id : "";
  const needsCheck = !!profile && profile.isProtected === undefined && selectedKey !== checkedProfile;
  const [task, setTask] = useState<{
    origin: string;
    start: number;
    client: string;
    profile: string;
    node?: string;
  }>();
  const complete =
    task &&
    client?.id === task.client &&
    profile?.id === task.profile &&
    client.nodeId === task.node &&
    snapshot.audit.some(
      (a) =>
        a.origin === task.origin &&
        a.clientId === client?.id &&
        a.profileId === profile?.id &&
        (adapter.mode === "local" || a.nodeId === client?.nodeId) &&
        Date.parse(a.ts) >= task.start &&
        verifiedRead(a)
    );
  const submit = async () => {
    if (needsCheck) return;
    setBusy(true);
    setError("");
    try {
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
      if (!site.ok || site.isWildcard || !site.origin.startsWith("https://"))
        throw new Error("Enter one exact HTTPS site.");
      if (
        snapshot.policies.some(
          (p) =>
            p.nodeId === profile.nodeId &&
            p.clientId === client.id &&
            p.profileId === profile.id &&
            !p.revokedAt &&
            matchesPolicyOrigin(p.origin, site.origin)
        )
      ) {
        throw new Error("This site already has a policy. Review it in the workspace.");
      }
      await adapter.grantOrigin({
        clientId: client.id,
        profileId: profile.id,
        nodeId: profile.nodeId,
        origin: site.origin,
        interactMode: "approve",
        actionRules: siteRules(false, false),
      });
      setTask({
        origin: site.origin,
        start: Date.now(),
        client: client.id,
        profile: profile.id,
        node: client.nodeId,
      });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save setup.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <PortalModal open title={complete ? "Read verified" : "Run your first task"} icon="globe" onClose={close}>
      <div className="modal-body">
        {!task ? (
          <>
            <p className="card-sub">Pair a device, connect a client, and run a read-only check.</p>
            <div className="line-row">
              1 · Pair device{" "}
              <strong>
                {(snapshot.nodes.find((n) => n.id === client?.nodeId) ?? snapshot.nodes[0])?.name ??
                  "Pending"}
              </strong>
            </div>
            {!snapshot.nodes.length && (
              <div className="cmd-well">
                <code>{LAUNCH_COMMAND}</code>
                <CommandSetupActions command={LAUNCH_COMMAND} label="HansOnHub launch"
                  action="Help me pair the intended device with HansOnHub." onCopy={onCopy} />
              </div>
            )}
            <div className="line-row">
              2 · Connect an AI client <strong>{client?.name ?? "Pending"}</strong>
            </div>
            <strong>{secure ? "Secure read · Optional" : "3 · Try a read-only task"}</strong>
            {secure && (
              <p className="card-sub">
                Use a signed-in session on your device. Sign in via vault or Takeover if prompted.
              </p>
            )}
            <p className="card-sub">Read is allowed. Writes and files stay blocked.</p>
            {client && (
              <label className="field-group">
                <span className="field-label">AI client</span>
                <Select
                  className="select-input"
                  value={clientKey(client)}
                  onChange={(e) => setClient(e.target.value)}
                >
                  {clients.map((c) => (
                    <option key={clientKey(c)} value={clientKey(c)}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {profile && (
              <>
                <label className="field-group">
                  <span className="field-label">Profile</span>
                  <Select
                    className="select-input"
                    value={profile.id}
                    onChange={(e) => setProfile(e.target.value)}
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="field-group">
                  <span className="field-label">Website</span>
                  <input
                    className="text-input"
                    placeholder="example.com"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                  />
                </label>
              </>
            )}
            {profile && profile.isProtected === undefined && (
              <label className="inline-toggle">
                <input
                  type="checkbox"
                  checked={!needsCheck}
                  onChange={(e) => setCheckedProfile(e.target.checked ? selectedKey : "")}
                />
                Confirmed this profile is unprotected.
              </label>
            )}
            <button
              className="btn-primary"
              disabled={busy || needsCheck || (!!client && !profile && !adapter.createProfile)}
              onClick={submit}
            >
              {!client
                ? "Connect an AI client"
                : profile
                  ? "Prepare test read"
                  : adapter.createProfile
                    ? "Create personal profile"
                    : "Pair a device first"}
            </button>
          </>
        ) : (
          <>
            {complete ? (
              <>
                <strong>{task.origin}</strong>
                <div className="line-row">
                  Read &amp; navigate <span>Allowed</span>
                </div>
                <div className="line-row">
                  Writes <span>Blocked</span>
                </div>
                <div className="line-row">
                  Files &amp; staging <span>Blocked</span>
                </div>
                <details>
                  <summary>View details</summary>
                  {snapshot.nodes.find((n) => n.id === task.node)?.name} · {profile?.name} · {client?.name}
                </details>
                {task.origin === "https://hansonhub.dev" && (
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      setSecure(true);
                      setHost("");
                      setTask(undefined);
                    }}
                  >
                    Try a secure read
                  </button>
                )}
              </>
            ) : (
              <p className="card-sub">
                Ask {client?.name} to open {task.origin} and summarize the page.
              </p>
            )}
            <button className="btn-primary" onClick={complete ? close : () => void refresh()}>
              {complete ? "Finish setup" : "Check task progress"}
            </button>
          </>
        )}
        {error && <div role="alert">{error}</div>}
        <button className="btn-secondary" onClick={close}>
          {secure ? "Skip & finish" : "Open workspace"}
        </button>
      </div>
    </PortalModal>
  );
}

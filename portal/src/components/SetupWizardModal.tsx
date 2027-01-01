import { useState } from "react";
import { resolvePortalOrigin } from "@hansonhub/contracts/relay";
import { Select } from "@hansonhub/ui";
import { CommandSetupActions } from "./CommandSetupActions";
import { OtherPortalLink } from "./OtherPortalLink";
import { loginCommand } from "../data/catalog";
import { verifiedRead } from "../utils/access";
import { matchesPolicyOrigin } from "../utils/origin-scope";
import { getFallbackRuntimeConfig } from "../utils/runtime-config";
import { siteRules } from "../utils/site-policy";
import { PortalIcon } from "./Icons";
import { PortalModal } from "./Modals";
import type { PortalAdapter, PortalSnapshot } from "../types";
import { getActiveHubClients, formatHost, normalizeSiteOriginInput } from "../utils/workspace";

type VaultSetupChoice = "none" | "bitwarden" | "1password" | "infisical" | "keepassxc";

function resolveWizardPortalOrigin(env: PortalSnapshot["auth"]["env"]): string {
  const runtimeOverride =
    typeof window !== "undefined" ? window.location.origin : getFallbackRuntimeConfig(env).portalOrigin;
  return resolvePortalOrigin(runtimeOverride);
}

interface Props {
  adapter: PortalAdapter;
  snapshot: PortalSnapshot;
  close: () => void;
  connect: () => void;
  onCopy: (text: string, label: string) => void;
  refresh: () => Promise<unknown>;
}

export function SetupWizardModal({ adapter, snapshot, close, connect, onCopy, refresh }: Props) {
  const portalOrigin = resolveWizardPortalOrigin(snapshot.auth.env);
  const portalHost = formatHost(portalOrigin);
  const [host, setHost] = useState(portalHost);
  const [vaultChoice, setVaultChoice] = useState<VaultSetupChoice>("none");
  const [clientId, setClient] = useState("");
  const [profileId, setProfile] = useState("");
  const [checkedProfile, setCheckedProfile] = useState("");
  const [secure, setSecure] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const clients = getActiveHubClients(snapshot.clients);
  const clientKey = (c: PortalSnapshot["clients"][number]) => c.nodeId + "::" + c.id;
  const client = clients.find((c) => clientKey(c) === clientId) ?? clients[0];
  const profiles = snapshot.profiles.filter((p) => p.nodeId === client?.nodeId && !p.isProtected);
  const profile = profiles.find((p) => p.id === profileId) ?? profiles[0];
  const selectedKey = profile ? profile.nodeId + "::" + profile.id : "";
  const needsCheck = !!profile && profile.isProtected === undefined && selectedKey !== checkedProfile;
  const pairedNode = snapshot.nodes.find((n) => n.id === client?.nodeId) ?? snapshot.nodes[0];

  const [task, setTask] = useState<{
    origin: string;
    start: number;
    client: string;
    profile: string;
    node?: string;
  }>();

  const complete = Boolean(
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
      )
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
      if (!site.ok || site.isWildcard || !site.origin.startsWith("https://")) {
        throw new Error("Enter one exact HTTPS site.");
      }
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
    <PortalModal
      open
      wide
      title={complete ? "Read verified" : "Quick setup"}
      icon={complete ? "check" : "sliders"}
      onClose={close}
    >
      <div className="modal-body">
        {!task ? (
          <>
            <p className="card-sub">
              {snapshot.status.mode === "cloud" ? <>
                {pairedNode ? "Run setup on the new device." : `No devices paired with ${snapshot.auth.env === "qa" ? "Beta" : "Stable"}.`}{" "}
                Pairing replaces the device’s current connection. <OtherPortalLink env={snapshot.auth.env} />
              </> : "Connect an AI client and verify your first browser read."}
            </p>

            <ol className="wizard-stepper">
              <li className={pairedNode ? "wizard-step is-done" : "wizard-step is-active"}>
                <span className="wizard-step-badge" aria-hidden="true">
                  {pairedNode ? <PortalIcon name="check" size={12} /> : "1"}
                </span>
                <div className="wizard-step-body">
                  <div className="wizard-step-head">
                    <strong>{pairedNode && snapshot.status.mode === "cloud" ? "Pair another device" : "Pair a device"}</strong>
                    {pairedNode && <small>{pairedNode.name}</small>}
                  </div>
                  {snapshot.status.mode === "cloud" && (
                    <div className="cmd-well">
                      <code>{loginCommand(snapshot.auth.env)}</code>
                      <CommandSetupActions
                        command={loginCommand(snapshot.auth.env)}
                        label="HansOnHub launch"
                        action="Help me pair the intended device with HansOnHub."
                        onCopy={onCopy}
                      />
                    </div>
                  )}
                </div>
              </li>

              <li className={client ? "wizard-step is-done" : pairedNode ? "wizard-step is-active" : "wizard-step"}>
                <span className="wizard-step-badge" aria-hidden="true">
                  {client ? <PortalIcon name="check" size={12} /> : "2"}
                </span>
                <div className="wizard-step-body">
                  <div className="wizard-step-head">
                    <strong>Connect an AI client</strong>
                    {client && <small>{client.name}</small>}
                  </div>
                </div>
              </li>

              <li className={client ? "wizard-step is-active" : "wizard-step"}>
                <span className="wizard-step-badge" aria-hidden="true">3</span>
                <div className="wizard-step-body">
                  <div className="wizard-step-head">
                    <strong>{secure ? "Verify a signed-in site" : "Run a read-only check"}</strong>
                  </div>
                  <p className="card-sub">
                    {secure
                      ? "Test a signed-in session on your device. Sign in via vault or live takeover if prompted."
                      : "Adds a scoped read-only test policy for this site. Global Read & Write defaults stay intact."}
                  </p>
                </div>
              </li>
            </ol>

            {client && (
              <div className="modal-section-card">
                <label className="field-group">
                  <span className="field-label">Password vault</span>
                  <Select
                    className="select-input"
                    aria-label="Password vault choice"
                    value={vaultChoice}
                    onChange={(e) => setVaultChoice(e.target.value as VaultSetupChoice)}
                  >
                    <option value="none">No vault (browser session only)</option>
                    <option value="bitwarden">Bitwarden</option>
                    <option value="1password">1Password</option>
                    <option value="infisical">Infisical</option>
                    <option value="keepassxc">KeePassXC</option>
                  </Select>
                  <small className="card-sub">
                    {vaultChoice === "none"
                      ? "Use live sign-in and existing browser sessions — no external vault required."
                      : `Connect ${vaultChoice} in Account settings after pairing to enable origin-bound autofill.`}
                  </small>
                </label>

                <div className="field-row-2">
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

                  {profile && (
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
                  )}
                </div>

                {profile && (
                  <label className="field-group">
                    <span className="field-label">Test site</span>
                    <input
                      className="text-input mono"
                      placeholder="example.com"
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                    />
                  </label>
                )}

                {profile && profile.isProtected === undefined && (
                  <label className="inline-toggle">
                    <input
                      type="checkbox"
                      checked={!needsCheck}
                      onChange={(e) => setCheckedProfile(e.target.checked ? selectedKey : "")}
                    />
                    <span>Confirm this profile is unprotected</span>
                  </label>
                )}
              </div>
            )}
          </>
        ) : complete ? (
          <div className="modal-section-card">
            <div className="site-review-head">
              <strong className="mono">{formatHost(task.origin)}</strong>
              <span className="badge is-good">Verified</span>
            </div>
            <dl className="kv-list is-compact">
              <div className="kv-row">
                <dt className="kv-label">Read &amp; navigate</dt>
                <dd className="kv-value">Allowed</dd>
              </div>
              <div className="kv-row">
                <dt className="kv-label">Test site writes</dt>
                <dd className="kv-value">Scoped off</dd>
              </div>
              <div className="kv-row">
                <dt className="kv-label">Session</dt>
                <dd className="kv-value">
                  {[snapshot.nodes.find((n) => n.id === task.node)?.name, profile?.name, client?.name]
                    .filter(Boolean)
                    .join(" · ")}
                </dd>
              </div>
            </dl>
            {task.origin === portalOrigin && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => {
                  setSecure(true);
                  setHost("");
                  setTask(undefined);
                }}
              >
                Try a signed-in site
              </button>
            )}
          </div>
        ) : (
          <div className="modal-section-card">
            <strong>Waiting for {client?.name}</strong>
            <p className="card-sub">
              Ask {client?.name} to open <code className="mono">{task.origin}</code> and summarize the page, then check progress below.
            </p>
          </div>
        )}

        {error && (
          <div className="inline-alert is-danger" role="alert">
            <span>{error}</span>
          </div>
        )}
      </div>

      <div className="modal-footer-actions setup-wizard-actions">
        <button type="button" className="btn-secondary" onClick={close}>
          {secure ? "Skip & finish" : "Open workspace"}
        </button>
        {!task ? (
          <button
            type="button"
            className="btn-primary"
            disabled={busy || needsCheck || (!!client && !profile && !adapter.createProfile)}
            onClick={() => void submit()}
          >
            {!client
              ? "Connect an AI client"
              : profile
                ? "Prepare test read"
                : adapter.createProfile
                  ? "Create personal profile"
                  : "Pair a device first"}
          </button>
        ) : (
          <button type="button" className="btn-primary" onClick={complete ? close : () => void refresh()}>
            {complete ? "Finish setup" : "Check progress"}
          </button>
        )}
      </div>
    </PortalModal>
  );
}

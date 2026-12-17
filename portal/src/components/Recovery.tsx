import { useEffect, useState } from "react";
import type { PortalSnapshot, PortalAdapter } from "../types";
import { PortalModal } from "./Modals";
import { SiteFavicon } from "./SiteFavicon";
import { matchesPolicyOrigin } from "../utils/origin-scope";
import { formatHost, normalizeSiteOriginInput } from "../utils/workspace";
type Props = Pick<PortalSnapshot, "profiles" | "clients" | "nodes" | "policies"> & {
  focus?: string;
  manual?: string;
  adapter: PortalAdapter;
  refresh: () => void;
};
export function Recovery({ focus, manual, profiles, clients, nodes, policies, adapter, refresh }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [destination, setDestination] = useState("");
  const [takeover, setTakeover] = useState(false);
  const p =
    profiles.find((p) => p.id === focus) ??
    profiles.find((p) => p.recovery?.pending) ??
    profiles.find(
      (p) => p.recovery?.paused || ["waiting_for_login", "needs_reauth"].includes(p.healthStatus)
    ) ??
    profiles.find((p) => p.id === manual);
  const activeProfileKey = p ? `${p.nodeId}:${p.id}` : "";
  useEffect(() => {
    setDestination("");
    setTakeover(false);
    setError("");
  }, [activeProfileKey]);
  if (!p) return null;
  const pending = p.recovery?.pending;
  const optional =
    !pending && !p.recovery?.paused && !["waiting_for_login", "needs_reauth"].includes(p.healthStatus);
  const readable = policies.filter(
    (r) => r.profileId === p.id && r.nodeId === p.nodeId && r.readAllowed &&
      !r.revokedAt && (!r.expiresAt || Date.parse(r.expiresAt) > Date.now()) &&
      r.origin.startsWith("https://") && r.actionRules?.read !== "block"
  );
  const sites = [...new Set(readable.filter((r) => !r.origin.includes("*")).map((r) => r.origin))];
  // Wildcard grants authorize hosts, but the operator must choose a concrete login origin.
  const wildcard = readable.some((r) => r.origin.includes("*"));
  const parsed = normalizeSiteOriginInput(destination);
  const selected = parsed.ok && !parsed.isWildcard && readable.some((r) => matchesPolicyOrigin(r.origin, parsed.origin))
    ? parsed.origin : undefined;
  const origin = (pending || p.recovery?.paused ? p.recovery?.origin : undefined) ??
    (destination ? selected : p.loginOrigin ?? sites[0]);
  const invalidSite = !pending && !p.recovery?.paused && !!destination && !selected;
  const device = nodes.find((n) => n.id === p.nodeId);
  const matches = policies.filter(
    (r) => r.nodeId === p.nodeId && r.profileId === p.id && r.origin === origin && !r.revokedAt
  );
  const client =
    matches.length === 1
      ? clients.find((c) => c.nodeId === p.nodeId && c.id === matches[0]?.clientId)
      : undefined;
  const local = adapter.mode === "local" && !!adapter.takeover;
  const action = async (kind: "takeover" | "resume" | "autofill") => {
    setBusy(true);
    setError("");
    try {
      await adapter.takeover?.(p.id, kind, { origin, pending, confirm: true });
      setTakeover(kind !== "resume");
      setOpen(kind !== "resume");
      refresh();
    } catch {
      setError("Couldn't verify the browser state. Check the device before continuing.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel-card sign-strip">
      <div className="line-row">
        <div className="person">
          <strong>
            {pending ? "Verify outcome" : optional ? "Browser session" : "Sign in"}
            {client && " · " + client.name}
          </strong>
          <small>
            {origin && <SiteFavicon originOrHost={origin} mode={adapter.mode} size={14} />}{" "}
            {origin ? formatHost(origin) : p.name}
          </small>
        </div>
        <button className="btn-secondary" onClick={() => setOpen(true)}>
          {pending ? "Check site" : "Take over"}
        </button>
        <button className="link-action" onClick={() => setOpen(true)}>
          Details
        </button>
      </div>
      <PortalModal
        icon="key"
        open={open}
        onClose={() => setOpen(false)}
        title={pending ? "Check before retrying" : takeover ? "Sign in on your device" : "Sign-in required"}
      >
        <div className="modal-body">
          <strong>{origin ? formatHost(origin) : "Browser sign-in"}</strong>
          <div className="line-row">
            {device?.name} <span>{p.name}</span>
          </div>
          {local && !pending && !p.recovery?.paused && wildcard && (
            <label>
              Approved site
              <input className="text-input" list="login-sites" placeholder="Enter an approved host"
                value={destination} onChange={(e) => setDestination(e.target.value)} />
              <datalist id="login-sites">
                {sites.map((site) => <option key={site} value={site} />)}
              </datalist>
              {invalidSite && <small>Choose an exact HTTPS site covered by this profile.</small>}
            </label>
          )}
          {local && !pending && !p.recovery?.paused && !wildcard && sites.length > 1 && (
            <label>
              Approved site
              <select
                className="select-input"
                value={origin}
                onChange={(e) => setDestination(e.target.value)}
              >
                {sites.map((site) => (
                  <option key={site} value={site}>
                    {formatHost(site)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {pending ? (
            <>
              <p>The last action may have succeeded. Check the site before requesting a new approval.</p>
              <div className="line-row">
                Outcome <strong>Unknown</strong>
              </div>
              <div className="line-row">
                Automatic retry <strong>Off</strong>
              </div>
            </>
          ) : (
            <p>
              Finish signing in on the browser device. Taking over pauses all clients on this profile.
            </p>
          )}
          {!pending && !takeover && (
            <details className="connection">
              <summary>Other reasons a page may stop</summary>
              <p>
                For a blocked resource, review background assets under Pending. If the page didn't become
                ready, check the browser on the device.
              </p>
            </details>
          )}
          {local ? (
            <>
              {takeover && (
                <p>
                  Your browser opens here. Sign in there, then return here to verify before continuing.
                </p>
              )}
              <button className="btn-secondary" disabled={busy || invalidSite} onClick={() => void action("takeover")}>
                {takeover ? "Show browser again" : "Open visible browser"}
              </button>
              {p.recovery?.paused && origin && origin === p.loginOrigin && !pending && (
                <button className="btn-secondary" disabled={busy} onClick={() => void action("autofill")}>
                  Autofill locally
                </button>
              )}
              {p.recovery?.paused && (
                <button className="btn-primary" disabled={busy} onClick={() => void action("resume")}>
                  {pending ? "I checked the site · Resume" : "I've signed in"}
                </button>
              )}
            </>
          ) : (
            <p>This screen shows status. Open the local portal on your device to continue.</p>
          )}
          {pending && (
            <details>
              <summary>After checking the site</summary>
              <p>
                If the action completed, resume without repeating it. Otherwise resume and request a new
                approval.
              </p>
            </details>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      </PortalModal>
    </section>
  );
}

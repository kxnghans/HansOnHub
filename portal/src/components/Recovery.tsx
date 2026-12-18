import { useEffect, useState } from "react";
import type { PortalSnapshot, PortalAdapter } from "../types";
import { PortalModal } from "./Modals";
import { PortalIcon } from "./Icons";
import { SiteFavicon } from "./SiteFavicon";
import { matchesPolicyOrigin } from "../utils/origin-scope";
import { formatHost, normalizeSiteOriginInput } from "../utils/workspace";

type Props = Pick<PortalSnapshot, "profiles" | "clients" | "nodes" | "policies"> & {
  focus?: string;
  manual?: string;
  adapter: PortalAdapter;
  refresh: () => void;
};

interface TakeoverResponse {
  frame?: string;
  screenshot?: string;
  url?: string;
  status?: string;
}

export function Recovery({ focus, manual, profiles, clients, nodes, policies, adapter, refresh }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [destination, setDestination] = useState("");
  const [takeover, setTakeover] = useState(false);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);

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
    setFrameUrl(null);
    setStatusNote("");
    setError("");
  }, [activeProfileKey]);

  if (!p) return null;

  const pending = p.recovery?.pending;
  const optional =
    !pending && !p.recovery?.paused && !["waiting_for_login", "needs_reauth"].includes(p.healthStatus);
  const readable = policies.filter(
    (r) =>
      r.profileId === p.id &&
      r.nodeId === p.nodeId &&
      r.readAllowed &&
      !r.revokedAt &&
      (!r.expiresAt || Date.parse(r.expiresAt) > Date.now()) &&
      r.origin.startsWith("https://") &&
      r.actionRules?.read !== "block"
  );
  const sites = [...new Set(readable.filter((r) => !r.origin.includes("*")).map((r) => r.origin))];
  const wildcard = readable.some((r) => r.origin.includes("*"));
  const parsed = normalizeSiteOriginInput(destination);
  const selected =
    parsed.ok && !parsed.isWildcard && readable.some((r) => matchesPolicyOrigin(r.origin, parsed.origin))
      ? parsed.origin
      : undefined;
  const origin =
    (pending || p.recovery?.paused ? p.recovery?.origin : undefined) ??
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
  const canTakeover = Boolean(adapter.takeover);

  const runAction = async (
    kind: "takeover" | "resume" | "autofill",
    event?: { type: "click" | "key"; x?: number; y?: number; key?: string }
  ) => {
    if (!adapter.takeover) return;
    setBusy(true);
    setError("");
    setStatusNote("");
    try {
      const res = (await adapter.takeover(p.id, kind, {
        nodeId: p.nodeId,
        origin,
        pending,
        confirm: true,
        event,
      })) as TakeoverResponse | undefined;
      const nextFrame = res?.frame || res?.screenshot || null;
      if (nextFrame) {
        setFrameUrl(nextFrame.startsWith("data:") ? nextFrame : `data:image/jpeg;base64,${nextFrame}`);
      }
      if (kind === "autofill") {
        setStatusNote("Local vault autofill dispatched to device.");
      } else if (kind === "takeover") {
        setTakeover(true);
      } else if (kind === "resume") {
        setTakeover(false);
        setOpen(false);
      }
      refresh();
    } catch {
      setError("Couldn't reach the remote browser viewport. Verify the device is online and try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleViewportClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!takeover || busy) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * 1280);
    const y = Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * 800);
    void runAction("takeover", { type: "click", x, y });
  };

  return (
    <section className="panel-card sign-strip">
      <div className="line-row">
        <div className="person">
          <strong>
            {pending ? "Verify outcome" : optional ? "Browser session" : "Sign-in required"}
            {client && " · " + client.name}
          </strong>
          <small>
            {origin && <SiteFavicon originOrHost={origin} mode={adapter.mode} size={14} />}{" "}
            {origin ? formatHost(origin) : p.name}
          </small>
        </div>
        <button
          type="button"
          className="btn-primary btn-sm"
          onClick={() => {
            setOpen(true);
            if (!takeover && canTakeover) {
              void runAction("takeover");
            }
          }}
        >
          {pending ? "Check site" : "Take over"}
        </button>
      </div>

      <PortalModal
        icon="monitor"
        open={open}
        onClose={() => setOpen(false)}
        title={pending ? "Check before retrying" : "Remote Interactive Takeover"}
      >
        <div className="modal-body">
          <div className="line-row">
            <strong>{origin ? formatHost(origin) : "Browser sign-in"}</strong>
            <small>
              {device?.name ? `${device.name} · ` : ""}
              {p.name}
            </small>
          </div>

          {!pending && !p.recovery?.paused && wildcard && (
            <label>
              Approved site
              <input
                className="text-input"
                list="login-sites"
                placeholder="Enter an approved host"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
              />
              <datalist id="login-sites">
                {sites.map((site) => (
                  <option key={site} value={site} />
                ))}
              </datalist>
              {invalidSite && <small>Choose an exact HTTPS site covered by this profile.</small>}
            </label>
          )}
          {!pending && !p.recovery?.paused && !wildcard && sites.length > 1 && (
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

          <div className="takeover-viewport" aria-label="Remote Chrome CDP screencast viewport">
            <div className="takeover-viewport-bar">
              <span className="takeover-live-badge">
                <span className="takeover-live-dot" aria-hidden="true" />
                <span>Live · Remote Chrome</span>
              </span>
              <span className="mono">{origin ? formatHost(origin) : p.name}</span>
            </div>
            <div className="takeover-stage" onClick={handleViewportClick}>
              {frameUrl ? (
                <img src={frameUrl} alt={`Live remote Chrome viewport for ${origin ?? p.name}`} />
              ) : (
                <div className="takeover-stage-placeholder">
                  <PortalIcon name="monitor" size={24} />
                  <span>
                    {busy
                      ? "Connecting to Remote Chrome CDP screencast…"
                      : "CDP screencast ready. Click Start live view or autofill from your local vault."}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    disabled={busy || invalidSite || !canTakeover}
                    onClick={(e) => {
                      e.stopPropagation();
                      void runAction("takeover");
                    }}
                  >
                    {takeover ? "Refresh live view" : "Start live view"}
                  </button>
                </div>
              )}
            </div>
          </div>

          {pending ? (
            <p>
              The last action may have succeeded. Inspect the live viewport before resuming or requesting a new
              approval.
            </p>
          ) : (
            <p>
              Sign in directly via the live viewport or dispatch local vault autofill. Agent clients stay paused
              on this profile until you resume.
            </p>
          )}

          <div className="takeover-actions">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy || !canTakeover}
              onClick={() => void runAction("autofill")}
            >
              <PortalIcon name="key" size={14} />
              <span>Autofill locally</span>
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy || !canTakeover}
              onClick={() => void runAction("resume")}
            >
              <PortalIcon name="check" size={14} />
              <span>{pending ? "I checked the site · Resume" : "I've signed in"}</span>
            </button>
          </div>

          {statusNote && <p role="status">{statusNote}</p>}
          {error && <p role="alert">{error}</p>}
        </div>
      </PortalModal>
    </section>
  );
}

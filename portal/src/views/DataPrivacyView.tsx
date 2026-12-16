import { useState } from "react";
import type { PortalMode, PortalSnapshot } from "../types";
import { PortalIcon } from "../components/Icons";

interface DataPrivacyViewProps {
  mode: PortalMode;
  snapshot: PortalSnapshot;
  busy: boolean;
  onToggleTelemetry: (enabled: boolean) => Promise<void>;
  onExportData: () => Promise<void>;
  onPurgeData: () => Promise<void>;
}

type StatArtworkKind = "nodes" | "profiles" | "policies" | "cascade" | "audit";

/* Subtle monochrome vector architectural watermarks anchored in the corner of each summary card. */
function StatCardIllustration({ kind }: { kind: StatArtworkKind }) {
  if (kind === "nodes") {
    return (
      <svg className="stat-art" viewBox="0 0 120 84" fill="none" aria-hidden="true">
        <circle cx="88" cy="46" r="28" stroke="currentColor" strokeWidth="1" strokeDasharray="3 4" />
        <circle cx="88" cy="46" r="15" stroke="currentColor" strokeWidth="1.2" />
        <circle cx="88" cy="46" r="4" className="stat-art-accent" fill="currentColor" />
        <circle cx="60" cy="46" r="3.5" stroke="currentColor" strokeWidth="1.2" />
        <circle cx="104" cy="24" r="3" stroke="currentColor" strokeWidth="1.2" />
        <line x1="63.5" y1="46" x2="73" y2="46" stroke="currentColor" strokeWidth="1.1" />
        <line x1="97" y1="34" x2="102" y2="27" stroke="currentColor" strokeWidth="1.1" />
      </svg>
    );
  }
  if (kind === "profiles") {
    return (
      <svg className="stat-art" viewBox="0 0 120 84" fill="none" aria-hidden="true">
        <rect x="44" y="16" width="66" height="48" rx="6" stroke="currentColor" strokeWidth="1.1" />
        <line x1="44" y1="28" x2="110" y2="28" stroke="currentColor" strokeWidth="1" />
        <circle cx="52" cy="22" r="1.8" fill="currentColor" />
        <circle cx="58" cy="22" r="1.8" fill="currentColor" />
        <rect x="52" y="36" width="24" height="18" rx="3" stroke="currentColor" strokeWidth="1" />
        <path d="M88 37l10 4v6c0 5-4 8-10 10-6-2-10-5-10-10v-6l10-4z" className="stat-art-accent" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }
  if (kind === "policies") {
    return (
      <svg className="stat-art" viewBox="0 0 120 84" fill="none" aria-hidden="true">
        <rect x="46" y="18" width="62" height="12" rx="6" stroke="currentColor" strokeWidth="1.1" />
        <circle cx="96" cy="24" r="4" className="stat-art-accent" fill="currentColor" />
        <rect x="46" y="38" width="62" height="12" rx="6" stroke="currentColor" strokeWidth="1.1" />
        <circle cx="77" cy="44" r="4" stroke="currentColor" strokeWidth="1.2" />
        <rect x="46" y="58" width="62" height="12" rx="6" stroke="currentColor" strokeWidth="1.1" />
        <circle cx="58" cy="64" r="4" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }
  if (kind === "cascade") {
    return (
      <svg className="stat-art" viewBox="0 0 120 84" fill="none" aria-hidden="true">
        <path d="M78 14L112 28L78 42L44 28L78 14Z" className="stat-art-accent" stroke="currentColor" strokeWidth="1.2" />
        <path d="M44 41L78 55L112 41" stroke="currentColor" strokeWidth="1.1" />
        <path d="M44 53L78 67L112 53" stroke="currentColor" strokeWidth="1.1" />
        <path d="M44 65L78 79L112 65" stroke="currentColor" strokeWidth="1" strokeDasharray="3 3" />
      </svg>
    );
  }
  return (
    <svg className="stat-art" viewBox="0 0 120 84" fill="none" aria-hidden="true">
      <line x1="46" y1="68" x2="112" y2="68" stroke="currentColor" strokeWidth="1" />
      <rect x="52" y="44" width="8" height="24" rx="2" stroke="currentColor" strokeWidth="1.1" />
      <rect x="66" y="30" width="8" height="38" rx="2" stroke="currentColor" strokeWidth="1.1" />
      <rect x="80" y="38" width="8" height="30" rx="2" stroke="currentColor" strokeWidth="1.1" />
      <rect x="94" y="20" width="8" height="48" rx="2" className="stat-art-accent" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export function DataPrivacyView({
  mode,
  snapshot,
  busy,
  onToggleTelemetry,
  onExportData,
  onPurgeData,
}: DataPrivacyViewProps) {
  const [confirmPurge, setConfirmPurge] = useState(false);

  const telemetryOn = snapshot.status.telemetryEnabled;

  const stats: ReadonlyArray<{ label: string; value: number; art: StatArtworkKind }> = [
    { label: "Paired Machines", value: snapshot.nodes.length, art: "nodes" },
    { label: "Browser Profiles", value: snapshot.profiles.length, art: "profiles" },
    { label: "Site Policies", value: snapshot.policies.filter((p) => !p.revokedAt).length, art: "policies" },
    { label: "Cascade Rules", value: snapshot.cascadeRules.length, art: "cascade" },
    { label: "Audit Rows", value: snapshot.audit.length, art: "audit" },
  ];

  const handleConfirmPurge = async () => {
    await onPurgeData();
    setConfirmPurge(false);
  };

  return (
    <div className="page-stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">Data &amp; Privacy</h1>
          <p className="page-sub">
            See what stays local, what syncs to the cloud, and export or wipe your data.
          </p>
        </div>
      </div>

      <section className="panel-card boundary-hero has-bg-art">
        <svg className="card-bg-art is-boundary" viewBox="0 0 280 140" fill="none" aria-hidden="true">
          <circle cx="215" cy="70" r="56" stroke="currentColor" strokeWidth="1" strokeDasharray="4 5" />
          <circle cx="215" cy="70" r="36" stroke="currentColor" strokeWidth="1.1" />
          <path d="M215 48l20 8v13c0 12-8 20-20 24-12-4-20-12-20-24V56l20-8z" className="stat-art-accent" stroke="currentColor" strokeWidth="1.3" />
          <line x1="120" y1="70" x2="174" y2="70" stroke="currentColor" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="120" cy="70" r="4" stroke="currentColor" strokeWidth="1.2" />
        </svg>

        <div className="boundary-main">
          <div className="boundary-head">
            <div className="icon-bay-lg" aria-hidden="true">
              <PortalIcon name="shield" size={22} />
            </div>
            <div>
              <h2 className="card-title">Local-first data boundary</h2>
              <p className="card-sub">
                Your browser session stays on your machine. Hosted relay traffic is never stored.
              </p>
            </div>
          </div>

          <div className="boundary-ledger">
            <div className="boundary-col">
              <span className="badge is-good">Stays on localhost</span>
              <ul className="privacy-bullets">
                <li>Chromium profiles &amp; cookies</li>
                <li>Raw Chromium error output stays on this node.</li>
                <li>Saved logins, passwords &amp; autofill</li>
                <li>Page HTML, text &amp; screenshots</li>
              </ul>
            </div>
            <div className="boundary-col">
              <span className="badge is-muted">Synced metadata only</span>
              <ul className="privacy-bullets">
                <li>Machine, profile &amp; AI client names</li>
                <li>Site rules, cascade locks &amp; pending requests</li>
                <li>Audit timestamps, origins &amp; decisions</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="stat-strip" aria-label="Stored metadata summary">
        {stats.map((stat) => (
          <div key={stat.label} className="stat-tile has-bg-art">
            <StatCardIllustration kind={stat.art} />
            <strong className="stat-value tabular-nums">{stat.value.toLocaleString()}</strong>
            <span className="stat-label">{stat.label}</span>
          </div>
        ))}
      </section>

      <section className="privacy-grid">
        <article className="panel-card has-bg-art">
          <svg className="card-bg-art is-corner" viewBox="0 0 160 110" fill="none" aria-hidden="true">
            <path d="M24 82 Q 52 54, 78 66 T 136 32" className="stat-art-accent" stroke="currentColor" strokeWidth="1.4" />
            <path d="M24 94 Q 56 72, 84 80 T 136 56" stroke="currentColor" strokeWidth="1" strokeDasharray="3 4" />
            <circle cx="136" cy="32" r="3.5" className="stat-art-accent" fill="currentColor" />
          </svg>
          <div className="switch-header-row">
            <h2 className="card-title">Product analytics</h2>
            <button
              type="button"
              role="switch"
              aria-checked={telemetryOn}
              aria-label="Product analytics"
              disabled={busy}
              className={telemetryOn ? "toggle-switch is-on" : "toggle-switch"}
              onClick={() => onToggleTelemetry(!telemetryOn)}
            >
              <span className="toggle-thumb" />
            </button>
          </div>
          <p className="card-sub">
            {mode === "local"
              ? "Guest Mode sends zero outbound calls. Applies only if you pair with HansOn Cloud."
              : "Cookieless, IP-stripped UI events via /api/t. Usage & Billing charts stay intact when off."}
          </p>
          <div className="pill-meta-group">
            <div className="pill-meta-row">
              <span className="badge is-muted">Sent</span>
              <span>Allowlisted event names, route, tier, decision &amp; app version</span>
            </div>
            <div className="pill-meta-row">
              <span className="badge is-good">Never sent</span>
              <span>IPs, cookies, URLs, domains, credentials, HTML, or prompts</span>
            </div>
            <div className="pill-meta-row">
              <span className="badge is-muted">Honors</span>
              <span>DNT, Sec-GPC, DO_NOT_TRACK=1 &amp; HANSONHUB_TELEMETRY=0</span>
            </div>
          </div>
        </article>

        <article className="panel-card has-bg-art">
          <svg className="card-bg-art is-corner" viewBox="0 0 160 110" fill="none" aria-hidden="true">
            <path d="M62 24h-10a6 6 0 0 0-6 6v18a6 6 0 0 1-6 6 6 6 0 0 1 6 6v18a6 6 0 0 0 6 6h10" stroke="currentColor" strokeWidth="1.3" />
            <path d="M118 24h10a6 6 0 0 1 6 6v18a6 6 0 0 0 6 6 6 6 0 0 0-6 6v18a6 6 0 0 1-6 6h-10" stroke="currentColor" strokeWidth="1.3" />
            <line x1="72" y1="42" x2="108" y2="42" className="stat-art-accent" stroke="currentColor" strokeWidth="1.3" />
            <line x1="72" y1="54" x2="98" y2="54" stroke="currentColor" strokeWidth="1.1" />
            <line x1="72" y1="66" x2="104" y2="66" stroke="currentColor" strokeWidth="1.1" />
          </svg>
          <div className="switch-header-row">
            <h2 className="card-title">Export your data</h2>
            <PortalIcon name="download" size={18} className="muted-icon" />
          </div>
          <p className="card-sub">
            Download a portable JSON snapshot of your control-plane metadata (token hashes excluded).
          </p>
          <ul className="privacy-bullets">
            <li>Account, machines, profiles &amp; AI clients</li>
            <li>Active site rules, cascade locks &amp; audit rows</li>
          </ul>
          <div className="card-spacer-foot">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={onExportData}
            >
              <PortalIcon name="download" size={15} />
              <span>Export JSON</span>
            </button>
          </div>
        </article>
      </section>

      <section className="panel-card danger-card">
        <div className="danger-head">
          <div>
            <h2 className="card-title">Danger Zone</h2>
            <p className="card-sub">
              {mode === "cloud"
                ? "Delete all synced machines, profiles, policies, and audit rows in the cloud. Local browser profiles stay untouched."
                : "Reset local Guest Console policies, paired clients, and audit history on this machine."}
            </p>
          </div>
          {!confirmPurge ? (
            <button
              type="button"
              className="btn-danger-outline"
              disabled={busy}
              onClick={() => setConfirmPurge(true)}
            >
              <PortalIcon name="trash" size={15} />
              <span>{mode === "cloud" ? "Wipe cloud data" : "Reset guest data"}</span>
            </button>
          ) : (
            <div className="row-actions">
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => setConfirmPurge(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger btn-sm"
                disabled={busy}
                onClick={handleConfirmPurge}
              >
                Yes, wipe permanently
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

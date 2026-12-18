import { useState } from "react";
import type { PortalMode, PortalSnapshot } from "../types";
import { PortalIcon } from "../components/Icons";
import { SegmentedControl } from "../components/SegmentedControl";

interface DataPrivacyViewProps {
  mode: PortalMode;
  snapshot: PortalSnapshot;
  busy: boolean;
  onToggleTelemetry: (enabled: boolean) => Promise<void>;
  onExportData: (format: "json" | "csv") => Promise<void>;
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
        <path
          d="M88 37l10 4v6c0 5-4 8-10 10-6-2-10-5-10-10v-6l10-4z"
          className="stat-art-accent"
          stroke="currentColor"
          strokeWidth="1.2"
        />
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
        <path
          d="M78 14L112 28L78 42L44 28L78 14Z"
          className="stat-art-accent"
          stroke="currentColor"
          strokeWidth="1.2"
        />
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
      <rect
        x="94"
        y="20"
        width="8"
        height="48"
        rx="2"
        className="stat-art-accent"
        stroke="currentColor"
        strokeWidth="1.2"
      />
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

  const [format, setFormat] = useState<"json" | "csv">("json");
  const telemetryOn = snapshot.status.telemetryEnabled;

  const stats: ReadonlyArray<{ label: string; value: number; art: StatArtworkKind }> = [
    { label: "Paired Devices", value: snapshot.nodes.length, art: "nodes" },
    { label: "Browser Profiles", value: snapshot.profiles.length, art: "profiles" },
    { label: "Site Policies", value: snapshot.policies.filter((p) => !p.revokedAt).length, art: "policies" },
    { label: "Clients", value: snapshot.clients.filter((c) => !c.revokedAt).length, art: "cascade" },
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

      <section className="panel-card boundary-hero hoh-hero-grid">
        <svg className="card-bg-art is-boundary" viewBox="0 0 280 140" fill="none" aria-hidden="true">
          <circle cx="215" cy="70" r="56" stroke="currentColor" strokeWidth="1" strokeDasharray="4 5" />
          <circle cx="215" cy="70" r="36" stroke="currentColor" strokeWidth="1.1" />
          <path
            d="M215 48l20 8v13c0 12-8 20-20 24-12-4-20-12-20-24V56l20-8z"
            className="stat-art-accent"
            stroke="currentColor"
            strokeWidth="1.3"
          />
          <line
            x1="120"
            y1="70"
            x2="174"
            y2="70"
            stroke="currentColor"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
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
                Your browser session stays on your device. Hosted relay traffic is never stored.
              </p>
            </div>
          </div>

          {[
            ["Stays on device", "Cookies, passwords, profiles, HTML"],
            ["Relay transit", "Encrypted pass-through, never stored"],
            ["Cloud sync", "Names, policies, audit metadata"],
            ["Analytics", "Optional cookieless /api/t counts"],
          ].map(([label, value]) => (
            <div className="line-row" key={label}>
              <strong>{label}</strong>
              <span>{value}</span>
            </div>
          ))}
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
            <path
              d="M24 82 Q 52 54, 78 66 T 136 32"
              className="stat-art-accent"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            <path
              d="M24 94 Q 56 72, 84 80 T 136 56"
              stroke="currentColor"
              strokeWidth="1"
              strokeDasharray="3 4"
            />
            <circle cx="136" cy="32" r="3.5" className="stat-art-accent" fill="currentColor" />
          </svg>
          <div className="switch-header-row">
            <h2 className="card-title">Allow telemetry</h2>
            <button
              type="button"
              role="switch"
              aria-checked={telemetryOn}
              aria-label="Allow telemetry"
              disabled={busy}
              className={telemetryOn ? "toggle-switch is-on" : "toggle-switch"}
              onClick={() => onToggleTelemetry(!telemetryOn)}
            >
              <span className="toggle-thumb" />
            </button>
          </div>
          <p className="card-sub">
            {mode === "local"
              ? "Guest Mode sends no outbound calls. Applies only if you pair a device."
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

        <article className="panel-card">
          <div className="line-row">
            <h2 className="card-title">Export your data</h2>
            <SegmentedControl className="compact-seg" ariaLabel="Export format" role="radiogroup" display="text-only" size="sm" equalWidth value={format} onChange={setFormat} options={[{ value: "json", label: "JSON", tone: "accent" }, { value: "csv", label: "CSV", tone: "accent" }]} />
            <button
              className="btn-primary"
              aria-label={"Download " + format}
              disabled={busy}
              onClick={() => onExportData(format)}
            >
              <PortalIcon name="download" />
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
                ? "Delete all synced devices, profiles, policies, and audit rows in the cloud. Local browser profiles stay untouched."
                : "Wipes local managed profiles, clients, policies, and audit history on this device."}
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
              <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirmPurge(false)}>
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

import { useState } from "react";
import { PageHeading } from "../components/PageHeading";
import { Badge, Button, Card } from "@hansonhub/ui";
import type { PortalMode, PortalSnapshot } from "../types";
import { PortalIcon } from "../components/Icons";
import { SegmentedControl } from "../components/SegmentedControl";
import { getActiveHubClients } from "../utils/workspace";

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

  const activeNodeCount = new Set(
    snapshot.nodes.filter((n) => n.status !== "revoked").map((n) => n.id),
  ).size;
  const activeClientCount = new Set(
    getActiveHubClients(snapshot.clients).map((c) => `${c.nodeId ?? ""}::${c.id}`),
  ).size;
  const stats: ReadonlyArray<{ label: string; value: number; art: StatArtworkKind }> = [
    { label: mode === "local" ? "Devices" : "Paired Devices", value: activeNodeCount, art: "nodes" },
    { label: "Browser Profiles", value: snapshot.profiles.length, art: "profiles" },
    { label: "Site Policies", value: snapshot.policies.filter((p) => !p.revokedAt).length, art: "policies" },
    { label: "Clients", value: activeClientCount, art: "cascade" },
    { label: "Audit Rows", value: snapshot.audit.length, art: "audit" },
  ];

  const handleConfirmPurge = async () => {
    await onPurgeData();
    setConfirmPurge(false);
  };

  return (
    <div className="page-stack">
      <PageHeading title="Data &amp; Privacy" />

      <Card heroGrid className="boundary-hero gap-4">
        <div className="boundary-main">
          <div className="boundary-head">
            <div className="icon-bay-lg" aria-hidden="true">
              <PortalIcon name="shield" size={22} />
            </div>
            <div>
              <h2 className="card-title">Local-first data boundary</h2>
            </div>
          </div>

          <div className="privacy-ledger">
            {[
            ["Stays on device", "Cookies, secrets, profiles, HTML"],
            ["Relay transit", "In-memory pass-through, never stored"],
            ["Cloud sync", "Names, policies, audit metadata"],
            ["Analytics", "Optional usage counts"],
          ].map(([label, value]) => (
            <div className="line-row" key={label}>
              <strong>{label}</strong>
              <span>{value}</span>
            </div>
          ))}
          </div>
        </div>
      </Card>

      <section className="stat-strip privacy-stat-strip" aria-label="Stored metadata summary">
        {stats.map((stat) => (
          <div key={stat.label} className="stat-tile has-bg-art">
            <StatCardIllustration kind={stat.art} />
            <strong className="stat-value tabular-nums">{stat.value.toLocaleString()}</strong>
            <span className="stat-label">{stat.label}</span>
          </div>
        ))}
      </section>

      <section className="privacy-grid">
        <Card className="gap-3.5 min-w-0">
          <div className="switch-header-stack">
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
                ? "Applies after you pair a device."
                : "Optional analytics. Turning them off keeps your usage charts."}
            </p>
          </div>
          <div className="pill-meta-group privacy-ledger">
            <div className="pill-meta-row">
              <Badge tone="good" className="border-0">Sent</Badge>
              <span>Allowlisted event names, route, tier, decision &amp; app version</span>
            </div>
            <div className="pill-meta-row">
              <Badge tone="danger" className="border-0">Never sent</Badge>
              <span>IPs, cookies, URLs, secrets, screenshots, HTML, or prompts</span>
            </div>
            <div className="pill-meta-row">
              <Badge tone="neutral">Honors</Badge>
              <span>DNT, Sec-GPC, and host TELEMETRY=0</span>
            </div>
          </div>
        </Card>

        <Card className="gap-3.5 min-w-0">
          <div className="export-row">
            <div>
              <h2 className="card-title">Export your data</h2>
              <p className="card-sub">Download stored workspace metadata as JSON or CSV.</p>
            </div>
            <div className="export-controls">
              <SegmentedControl className="compact-seg" ariaLabel="Export format" role="radiogroup" display="text-only" size="sm" equalWidth value={format} onChange={setFormat} options={[{ value: "json", label: "JSON", tone: "accent" }, { value: "csv", label: "CSV", tone: "accent" }]} />
              <Button
                variant="primary"
                aria-label={"Download " + format.toUpperCase()}
                disabled={busy}
                onClick={() => onExportData(format)}
              >
                <PortalIcon name="download" size={14} />
                <span>Download</span>
              </Button>
            </div>
          </div>
        </Card>
      </section>

      <Card className="gap-3.5 min-w-0">
        <div className="danger-head">
          <div>
            <h2 className="card-title">Danger Zone</h2>
            <p className="card-sub">
              {mode === "cloud"
                ? "Deletes synced cloud metadata and audit rows. Local browser profiles stay untouched."
                : "Wipes local managed profiles, clients, policies, and audit history."}
            </p>
          </div>
          {!confirmPurge ? (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => setConfirmPurge(true)}
            >
              <PortalIcon name="trash" size={15} />
              <span>{mode === "cloud" ? "Wipe cloud data" : "Reset guest data"}</span>
            </Button>
          ) : (
            <div className="row-actions">
              <Button variant="secondary" size="sm" onClick={() => setConfirmPurge(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                className="border-danger bg-danger text-accent-ink hover:brightness-105"
                disabled={busy}
                onClick={handleConfirmPurge}
              >
                Yes, wipe permanently
              </Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

import { useState } from "react";
import type { PortalSnapshot, ReviewedSite } from "../types";
import { formatHost, normalizeSiteOriginInput } from "../utils/workspace";
import { deriveWildcardBaseOrigin } from "../utils/origin-scope";
import { reviewSite, siteRules } from "../utils/site-policy";
import { PortalIcon } from "./Icons";
import { PortalModal } from "./Modals";
import { SegmentedControl } from "./SegmentedControl";
import { ScopePicker, Binary, globalScope, type Scope } from "./ScopePicker";

export function AddSitePolicy({
  snapshot,
  readOnly = false,
  initial,
  review,
  onClose,
  save,
}: {
  snapshot: PortalSnapshot;
  readOnly?: boolean;
  initial: string;
  review?: { site: string; client: string };
  onClose: () => void;
  save: (input: ReviewedSite) => Promise<unknown>;
}) {
  const [node, profile] = initial.split("::");
  const [scope, setScope] = useState<Scope>(
    node ? { level: profile ? "profile" : "node", node, profile } : globalScope
  );
  const [site, setSite] = useState(review?.site ?? "");
  const [wild, setWild] = useState(false);
  const [read, setRead] = useState(true);
  const [write, setWrite] = useState(false);
  const [files, setFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmedSite = site.trim();
  const parsed = normalizeSiteOriginInput(site);
  const exact = parsed.ok && !parsed.isWildcard ? parsed.origin : "";
  const origin = wild ? deriveWildcardBaseOrigin(exact) : exact;
  const siteError = trimmedSite
    ? !parsed.ok
      ? parsed.error
      : parsed.isWildcard
        ? 'Enter the domain without "*." and choose "Include subdomains" below.'
        : ""
    : "";
  const { targets: candidates, unknownProtection, protectedCount, offline } = reviewSite(snapshot, scope, origin ?? "");
  const targets = review ? candidates.filter((t) => t.clientId === review.client) : candidates;
  const profileCount = new Set(targets.map((t) => t.nodeId + "::" + t.profileId)).size;
  const canSave = !!origin && targets.length > 0 && !busy && !readOnly;

  const submit = async () => {
    if (!canSave || !origin) return;
    setBusy(true);
    setError("");
    try {
      await save({
        targets: targets.map(({ nodeId, profileId, clientId }) => ({ nodeId, profileId, clientId })),
        origin,
        interactMode: read ? "approve" : "deny",
        actionRules: siteRules(write, files),
      });
      onClose();
    } catch {
      setError("Save could not be confirmed. Check the current site policies before retrying.");
      setBusy(false);
    }
  };

  const capabilityPills: ReadonlyArray<{ label: string; value: string; tone: "good" | "warn" | "danger" }> = !read
    ? [{ label: "Access", value: "Blocked", tone: "danger" }]
    : [
        { label: "Read", value: "On", tone: "good" },
        { label: "Write", value: write ? "Ask" : "Off", tone: write ? "warn" : "danger" },
        { label: "Files", value: files ? "≤5 GiB auto" : "Off", tone: files ? "good" : "danger" },
      ];

  return (
    <PortalModal
      icon="globe"
      open
      wide
      className="add-site-modal"
      title="Add site policy"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="modal-body site-form">
        <p className="card-sub">
          {review
            ? `Review blocked site for ${targets[0]?.label ?? "this connection"}. Only this connection changes.`
            : "Set rules for one site without changing existing policies."}
        </p>

        <div className="modal-section-card">
          <label className="field-group">
            <span className="field-label">Website</span>
            <input
              className="text-input mono"
              placeholder="example.com"
              aria-invalid={Boolean(siteError)}
              readOnly={!!review}
              value={site}
              onChange={(e) => {
                setSite(e.target.value);
                setWild(false);
              }}
            />
          </label>
          {siteError && (
            <div className="inline-alert is-danger" role="alert">
              <span>{siteError}</span>
            </div>
          )}
          {!review && (
            <SegmentedControl
              ariaLabel="Site domain scope"
              role="radiogroup"
              display="text-only"
              size="sm"
              equalWidth
              value={wild ? "wildcard" : "exact"}
              onChange={(v) => setWild(v === "wildcard")}
              options={[
                { value: "exact", label: "This site only", tone: "accent" },
                {
                  value: "wildcard",
                  label: "Include subdomains",
                  tone: "accent",
                  disabled: !deriveWildcardBaseOrigin(exact),
                },
              ]}
            />
          )}
        </div>

        {!review && (
          <div className="modal-section-card">
            <span className="field-label">Apply to scope</span>
            <ScopePicker {...snapshot} value={scope} change={setScope} />
          </div>
        )}

        <div className="modal-section-card">
          <span className="field-label">Site capabilities</span>
          <div className="modal-binary-stack">
            <Binary
              label="Read"
              on={read}
              change={(v) => {
                setRead(v);
                if (!v) {
                  setWrite(false);
                  setFiles(false);
                }
              }}
            />
            <Binary label="Write & submit" disabled={!read} on={write} change={setWrite} />
            <Binary label="Files (≤ 5 GiB auto)" disabled={!read} on={files} change={setFiles} />
          </div>
        </div>

        <section
          key={`${wild ? "wild" : "exact"}:${scope.level}:${scope.node}:${scope.profile}`}
          className="site-review portal-swap-in"
          aria-label="Effective access summary"
        >
          <div className="site-review-head">
            <strong className="mono">
              {origin ? formatHost(origin) : siteError ? "Blocked or invalid site" : "Enter a site domain"}
            </strong>
            <span className="badge is-muted tabular-nums">
              {targets.length} {targets.length === 1 ? "connection" : "connections"}
            </span>
          </div>

          <div className="site-review-pills">
            {capabilityPills.map((pill) => (
              <span key={pill.label} className={`badge is-${pill.tone}`}>
                {pill.label}: {pill.value}
              </span>
            ))}
          </div>

          <dl className="kv-list is-compact">
            <div className="kv-row">
              <dt className="kv-label">Profiles</dt>
              <dd className="kv-value">
                {targets.length > 0 ? (
                  <details className="site-review-connections">
                    <summary>
                      {profileCount} {profileCount === 1 ? "profile" : "profiles"} · View targets
                    </summary>
                    <div className="site-review-target-list">
                      {targets.map((t) => (
                        <small key={t.nodeId + ":" + t.profileId + ":" + t.clientId}>{t.label}</small>
                      ))}
                    </div>
                  </details>
                ) : (
                  <span className="muted-tag">No eligible new connections</span>
                )}
              </dd>
            </div>
            <div className="kv-row">
              <dt className="kv-label">Protected</dt>
              <dd className="kv-value">
                {unknownProtection
                  ? "Unsynced profiles skipped"
                  : `${protectedCount} unchanged`}
              </dd>
            </div>
            <div className="kv-row">
              <dt className="kv-label">Offline devices</dt>
              <dd className="kv-value">{offline ? `${offline} · Syncs when online` : "None"}</dd>
            </div>
          </dl>
        </section>

        {error && (
          <div className="inline-alert is-danger" role="alert">
            <span>{error}</span>
          </div>
        )}
      </div>

      {targets.length === 0 && !readOnly && (
        <p className="muted-tag site-policy-footer-hint">
          Connect a client first to save a site policy.
        </p>
      )}

      <div className="modal-footer-actions site-actions">
        <button type="button" disabled={busy} className="btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn-primary" disabled={!canSave} onClick={() => void submit()}>
          <PortalIcon name="check" size={14} />
          <span>{busy ? "Saving…" : "Save site policy"}</span>
        </button>
      </div>
    </PortalModal>
  );
}

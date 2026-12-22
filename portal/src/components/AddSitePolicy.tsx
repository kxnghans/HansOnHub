import { useState } from "react";
import type { PortalSnapshot, ReviewedSite } from "../types";
import { normalizeSiteOriginInput } from "../utils/workspace";
import { deriveWildcardBaseOrigin } from "../utils/origin-scope";
import { reviewSite, siteRules } from "../utils/site-policy";
import { PortalModal } from "./Modals";
import { SegmentedControl } from "./SegmentedControl";
import { ScopePicker, Binary, globalScope, type Scope } from "./ScopePicker";
export function AddSitePolicy({
  snapshot,
  initial,
  review,
  onClose,
  save,
}: {
  snapshot: PortalSnapshot;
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
  const parsed = normalizeSiteOriginInput(site);
  const exact = parsed.ok && !parsed.isWildcard ? parsed.origin : "";
  const origin = wild ? deriveWildcardBaseOrigin(exact) : exact;
  const { targets: candidates, unknownProtection, protectedCount, offline } = reviewSite(snapshot, scope, origin ?? "");
  const targets = review ? candidates.filter((t) => t.clientId === review.client) : candidates;
  const profileCount = new Set(targets.map((t) => t.nodeId + "::" + t.profileId)).size;
  const canSave = !!origin && targets.length > 0 && !busy;
  const submit = async () => {
    if (!canSave || !origin) return;
    setBusy(true);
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
  return (
    <PortalModal
      icon="plus"
      open
      title="Add site policy"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="modal-body site-form">
        {review ? (
          <p className="card-sub">Review blocked site for {targets[0]?.label ?? "this connection"}. Only this connection changes.</p>
        ) : (
          <p className="card-sub">Start with the exact site and review effective access.</p>
        )}
        <label className="field-group">
          Site
          <input
            className="text-input"
            placeholder="example.com"
            readOnly={!!review}
            value={site}
            onChange={(e) => {
              setSite(e.target.value);
              setWild(false);
            }}
          />
        </label>
        {!review && <>
        <SegmentedControl ariaLabel="Site domain scope" role="radiogroup" display="text-only" size="sm" equalWidth value={wild ? "wildcard" : "exact"} onChange={(v) => setWild(v === "wildcard")} options={[{ value: "exact", label: "This site only", tone: "accent" }, { value: "wildcard", label: "Include subdomains", tone: "accent", disabled: !deriveWildcardBaseOrigin(exact) }]} />
        <strong>Scope</strong>
        <ScopePicker {...snapshot} value={scope} change={setScope} />
        </>}
        <Binary
          label="Read"
          on={read}
          change={(v) => {
            setRead(v);
            setWrite(false);
            setFiles(false);
          }}
        />
        <Binary label="Write & submit" disabled={!read} on={write} change={setWrite} />
        <Binary label="Files" disabled={!read} on={files} change={setFiles} />
        <section
          key={`${wild ? "wild" : "exact"}:${scope.level}:${scope.node}:${scope.profile}`}
          className="site-review portal-swap-in"
        >
          <h3>Review effective access</h3>
          <strong>{origin || "Enter an exact site"}</strong>
          <div className="line-row">
            Inherited access <span>{targets.length} {targets.length === 1 ? "connection" : "connections"}</span>
          </div>
          {targets.length ? (
            <details>
              <summary>
                {profileCount} {profileCount === 1 ? "profile" : "profiles"} · View connections
              </summary>
              {targets.map((t) => (
                <div key={t.nodeId + ":" + t.profileId + ":" + t.clientId}>
                  <small>{t.label}</small>
                </div>
              ))}
            </details>
          ) : (
            <small>No eligible new connections</small>
          )}
          <p className="card-sub">
            {!read
              ? "Access denied."
              : "Read allowed. " +
                (write ? "Writes ask. " : "Writes blocked. ") +
                (files ? "Files require approval." : "Files blocked.")}{" "}
            Existing policies stay in place.
          </p>
          <div className="line-row">
            Protected profiles{" "}
            <span>
              {unknownProtection ? "Unsynced profiles skipped · update the device" : protectedCount + " unchanged"}
            </span>
          </div>
          <div className="line-row">
            Offline device <span>{offline ? offline + " · Applies after sync" : "None"}</span>
          </div>
        </section>
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="line-row site-actions">
        <button disabled={busy} className="btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="btn-primary" disabled={!canSave} onClick={() => void submit()}>
          {busy ? "Saving…" : "Save site policy"}
        </button>
      </div>
    </PortalModal>
  );
}

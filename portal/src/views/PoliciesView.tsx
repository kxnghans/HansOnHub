import { useMemo, useState } from "react";
import { BUILTIN_CASCADE_GUARDRAILS, LAUNCH_COMMAND, LAUNCH_COMMAND_LABEL } from "../data/catalog";
import type {
  CascadeLevel,
  PortalApproval,
  PortalAuditEvent,
  PortalCascadeRule,
  PortalMode,
  PortalNode,
  PortalPolicyProposal,
} from "../types";
import { PortalIcon, type IconName } from "../components/Icons";
import { SegmentedControl, type SegmentedOption } from "../components/SegmentedControl";

interface PoliciesViewProps {
  mode: PortalMode;
  nodes: PortalNode[];
  approvals: PortalApproval[];
  proposals: PortalPolicyProposal[];
  cascadeRules: PortalCascadeRule[];
  audit: PortalAuditEvent[];
  busy: boolean;
  onDecideApproval: (id: string, decision: "approved" | "denied") => Promise<void>;
  onDecideProposal: (id: string, decision: "approved" | "denied") => Promise<void>;
  onOpenAddRule: () => void;
  onRevokeCascadeRule: (id: string) => Promise<void>;
  onCopyCommand: (cmd: string, label: string) => void;
}

const CASCADE_STEPS: ReadonlyArray<{
  level: CascadeLevel;
  num: string;
  label: string;
  icon: IconName;
}> = [
  { level: "global_org", num: "1", label: "Global", icon: "shield" },
  { level: "node", num: "2", label: "Node", icon: "laptop" },
  { level: "profile", num: "3", label: "Profile", icon: "user" },
  { level: "origin", num: "4", label: "Domain", icon: "globe" },
  { level: "action", num: "5", label: "Action", icon: "zap" },
];

const AUDIT_FILTERS: ReadonlyArray<{
  id: "all" | "allowed" | "pending" | "blocked";
  label: string;
  icon: IconName;
}> = [
  { id: "all", label: "All", icon: "layers" },
  { id: "allowed", label: "Allowed", icon: "check" },
  { id: "pending", label: "Pending", icon: "alert" },
  { id: "blocked", label: "Blocked", icon: "lock" },
];

const LEVEL_LABELS: Record<CascadeLevel, string> = {
  global_org: "Global",
  node: "Node",
  profile: "Profile",
  origin: "Domain",
  action: "Action",
};

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso;
  }
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function PoliciesView({
  mode,
  nodes,
  approvals,
  proposals,
  cascadeRules,
  audit,
  busy,
  onDecideApproval,
  onDecideProposal,
  onOpenAddRule,
  onRevokeCascadeRule,
  onCopyCommand,
}: PoliciesViewProps) {
  const [levelFilter, setLevelFilter] = useState<CascadeLevel | "all">("all");
  const [auditFilter, setAuditFilter] = useState<"all" | "allowed" | "pending" | "blocked">("all");

  const pendingApprovals = useMemo(
    () => approvals.filter((item) => item.status === "pending"),
    [approvals]
  );
  const pendingProposals = useMemo(
    () => proposals.filter((item) => item.status === "pending"),
    [proposals]
  );

  const filteredRules = useMemo(() => {
    if (levelFilter === "all") {
      return cascadeRules;
    }
    return cascadeRules.filter((rule) => rule.scopeLevel === levelFilter);
  }, [cascadeRules, levelFilter]);

  const filteredAudit = useMemo(() => {
    return audit.filter((row) => {
      if (auditFilter === "all") {
        return true;
      }
      const d = row.decision.toLowerCase();
      if (auditFilter === "allowed") {
        return d === "allow" || d === "allowed" || d === "approved";
      }
      if (auditFilter === "pending") {
        return d === "pending" || d === "ask";
      }
      return d === "deny" || d === "denied" || d === "block" || d === "blocked";
    });
  }, [audit, auditFilter]);

  return (
    <div className="page-stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">Policies &amp; Approvals</h1>
          <p className="page-sub">
            Approve agent actions in one tap and enforce a 5-level deny-wins safety cascade.
          </p>
        </div>
        <button type="button" className="btn-primary" disabled={busy} onClick={onOpenAddRule}>
          <PortalIcon name="plus" size={15} />
          <span>Add rule</span>
        </button>
      </div>

      {mode === "cloud" && nodes.length === 0 && (
        <div className="sync-ready-banner" role="status">
          <div className="sync-ready-copy">
            <PortalIcon name="sliders" size={15} className="accent-icon" />
            <span>
              You can configure cascade rules now. They sync to your local daemon as soon as you launch HansOnHub.
            </span>
          </div>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => onCopyCommand(LAUNCH_COMMAND, "HansOnHub launch command")}
          >
            <PortalIcon name="copy" size={13} />
            <span>{LAUNCH_COMMAND_LABEL}</span>
          </button>
        </div>
      )}

      <section className="queue-grid" aria-label="Pending approval queue">
        <article className="panel-card">
          <div className="card-head-inline">
            <div>
              <h2 className="card-title">Write Approvals</h2>
              <p className="card-sub">One-time write actions waiting for your tap</p>
            </div>
            <span className={pendingApprovals.length > 0 ? "badge is-warn" : "badge is-good"}>
              {pendingApprovals.length > 0 ? `${pendingApprovals.length} pending` : "All clear"}
            </span>
          </div>

          {pendingApprovals.length === 0 ? (
            <div className="all-clear-row">
              <PortalIcon name="check" size={16} className="good-icon" />
              <span>No write actions are waiting for approval.</span>
            </div>
          ) : (
            <div className="receipt-list">
              {pendingApprovals.map((item) => (
                <div key={item.id} className="receipt-card">
                  <div className="receipt-meta">
                    <strong className="mono">{item.origin}</strong>
                    <span className="badge is-warn">{item.actionType}</span>
                  </div>
                  <p className="receipt-detail">
                    {item.clientId}: {item.targetSummary}
                  </p>
                  <div className="receipt-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => onDecideApproval(item.id, "denied")}
                    >
                      Deny
                    </button>
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => onDecideApproval(item.id, "approved")}
                    >
                      Approve
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </article>

        <article className="panel-card">
          <div className="card-head-inline">
            <div>
              <h2 className="card-title">Policy Proposals</h2>
              <p className="card-sub">AI agent requests to change domain permissions</p>
            </div>
            <span className={pendingProposals.length > 0 ? "badge is-warn" : "badge is-good"}>
              {pendingProposals.length > 0 ? `${pendingProposals.length} pending` : "All clear"}
            </span>
          </div>

          {pendingProposals.length === 0 ? (
            <div className="all-clear-row">
              <PortalIcon name="check" size={16} className="good-icon" />
              <span>No pending policy change proposals from AI clients.</span>
            </div>
          ) : (
            <div className="receipt-list">
              {pendingProposals.map((item) => (
                <div key={item.id} className="receipt-card">
                  <div className="receipt-meta">
                    <strong className="mono">{item.origin}</strong>
                    <span className="badge is-muted">Request: {item.requestedTier}</span>
                  </div>
                  <p className="receipt-detail">
                    {item.clientId}: {item.reason || "Requested broader domain access"}
                  </p>
                  <div className="receipt-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => onDecideProposal(item.id, "denied")}
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => onDecideProposal(item.id, "approved")}
                    >
                      Approve rule
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </article>
      </section>

      <section className="panel-card">
        <div className="card-head-inline">
          <div>
            <h2 className="card-title">5-Level Deny-Wins Cascade</h2>
            <p className="card-sub">
              Higher locked blocks cannot be overridden by lower levels. Filter by scope below.
            </p>
          </div>
          <button type="button" className="btn-secondary btn-sm" onClick={onOpenAddRule}>
            <PortalIcon name="plus" size={14} />
            <span>Add rule</span>
          </button>
        </div>

        <SegmentedControl
          ariaLabel="Filter by cascade level"
          role="tablist"
          display="icon-text"
          size="md"
          equalWidth
          mobileCollapse
          value={levelFilter}
          onChange={setLevelFilter}
          options={[
            {
              value: "all" as const,
              label: "All",
              icon: "layers",
              count: BUILTIN_CASCADE_GUARDRAILS.length + cascadeRules.length,
              title: "All levels",
              ariaLabel: "All cascade levels",
              tone: "accent",
            },
            ...CASCADE_STEPS.map((step): SegmentedOption<CascadeLevel | "all"> => {
              const customCount = cascadeRules.filter((r) => r.scopeLevel === step.level).length;
              const count =
                step.level === "global_org"
                  ? customCount + BUILTIN_CASCADE_GUARDRAILS.length
                  : customCount;
              return {
                value: step.level,
                label: step.label,
                icon: step.icon,
                count,
                title: `${step.num}. ${step.label}`,
                ariaLabel: `${step.label} level rules (${count})`,
                tone: "accent",
              };
            }),
          ]}
        />

        <div className="rule-table">
          {(levelFilter === "all" || levelFilter === "global_org") &&
            BUILTIN_CASCADE_GUARDRAILS.map((guard) => (
              <div key={guard.id} className="rule-row is-builtin">
                <div className="rule-col-level">
                  <span className="badge is-muted">Global</span>
                </div>
                <div className="rule-col-target">
                  <strong className="mono">{guard.actionCategory}</strong>
                  <span className="card-sub">
                    {guard.origin}, {guard.note}
                  </span>
                </div>
                <div className="rule-col-tier">
                  <span className="badge is-danger">Block</span>
                  <span className="lock-tag" title="Built-in immutable guardrail">
                    <PortalIcon name="lock" size={12} />
                    <span>Locked</span>
                  </span>
                </div>
              </div>
            ))}

          {filteredRules.map((rule) => (
            <div key={rule.id} className="rule-row">
              <div className="rule-col-level">
                <span className="badge is-muted">{LEVEL_LABELS[rule.scopeLevel]}</span>
              </div>
              <div className="rule-col-target">
                <strong className="mono">
                  {rule.origin || rule.actionCategory || rule.profileId || rule.nodeId || "All traffic"}
                </strong>
                <span className="card-sub">
                  {rule.actionCategory && rule.origin ? `${rule.actionCategory}, ` : ""}
                  {rule.note || "Custom cascade rule"}
                </span>
              </div>
              <div className="rule-col-tier">
                <span
                  className={
                    rule.tier === "auto"
                      ? "badge is-good"
                      : rule.tier === "block"
                        ? "badge is-danger"
                        : "badge is-warn"
                  }
                >
                  {rule.tier === "auto" ? "Auto" : rule.tier === "block" ? "Block" : "Ask"}
                </span>
                {rule.locked && (
                  <span className="lock-tag">
                    <PortalIcon name="lock" size={12} />
                    <span>Locked</span>
                  </span>
                )}
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  disabled={busy}
                  onClick={() => onRevokeCascadeRule(rule.id)}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}

          {filteredRules.length === 0 && levelFilter !== "all" && levelFilter !== "global_org" && (
            <div className="empty-well">
              <p className="card-sub">
                No custom {LEVEL_LABELS[levelFilter].toLowerCase()}-level rules configured yet.
              </p>
              <button type="button" className="btn-secondary btn-sm" onClick={onOpenAddRule}>
                <PortalIcon name="plus" size={13} />
                <span>Add {LEVEL_LABELS[levelFilter].toLowerCase()} rule</span>
              </button>
            </div>
          )}
        </div>
      </section>

      <details className="disclosure-card">
        <summary className="disclosure-summary">
          <div>
            <strong>Recent Activity &amp; Audit Feed</strong>
            <span className="card-sub">
              {audit.length} recent metadata {audit.length === 1 ? "event" : "events"} (zero cookies or DOM snapshots)
            </span>
          </div>
          <PortalIcon name="chevronDown" size={16} className="disclosure-caret" />
        </summary>
        <div className="disclosure-body">
          <SegmentedControl
            className="is-audit-seg"
            ariaLabel="Filter audit events"
            role="tablist"
            display="icon-text"
            size="sm"
            equalWidth
            mobileCollapse
            value={auditFilter}
            onChange={setAuditFilter}
            options={AUDIT_FILTERS.map((tab) => ({
              value: tab.id,
              label: tab.label,
              icon: tab.icon,
              title: tab.label,
              ariaLabel: `Show ${tab.label.toLowerCase()} audit events`,
              tone:
                tab.id === "allowed"
                  ? "allow"
                  : tab.id === "pending"
                    ? "approve"
                    : tab.id === "blocked"
                      ? "deny"
                      : "accent",
            }))}
          />

          {filteredAudit.length === 0 ? (
            <p className="empty-inline">No audit events match this filter yet.</p>
          ) : (
            <div className="audit-list">
              {filteredAudit.slice(0, 30).map((row) => (
                <div key={row.id} className="audit-row">
                  <span className="audit-time mono">{formatTime(row.ts)}</span>
                  <span className="audit-action mono">{row.action}</span>
                  <span className="audit-origin mono-truncate">{row.origin || "local"}</span>
                  <span
                    className={
                      row.decision.includes("deny") || row.decision.includes("block")
                        ? "badge is-danger"
                        : row.decision.includes("pending") || row.decision.includes("ask")
                          ? "badge is-warn"
                          : "badge is-good"
                    }
                  >
                    {row.decision}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

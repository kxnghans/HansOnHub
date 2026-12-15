import { useState } from "react";
import { PLAN_COMPARISON_ROWS, RELAY_HIGHLIGHTS, WAITLIST_TIERS } from "../data/catalog";
import type {
  PortalClient,
  PortalMode,
  PortalNode,
  PortalStatusSummary,
  PortalSubscriptionInfo,
  PortalUsageAnalytics,
  PortalWaitlistEntry,
} from "../types";
import { PortalIcon } from "../components/Icons";
import { UsageAnalyticsBoard } from "../components/UsageAnalyticsBoard";
import { CancelPauseModal } from "../components/CancelPauseModal";

interface UsageBillingViewProps {
  mode: PortalMode;
  status: PortalStatusSummary;
  subscription: PortalSubscriptionInfo;
  waitlist: PortalWaitlistEntry[];
  analytics: PortalUsageAnalytics;
  nodes: PortalNode[];
  clients: PortalClient[];
  busy: boolean;
  onUpgradeRelay?: () => Promise<void>;
  onOpenStripePortal?: () => Promise<void>;
  onManageSubscription?: (input: {
    action: "pause" | "cancel" | "resume";
    reason?: string;
    pauseDays?: number;
  }) => Promise<PortalSubscriptionInfo | undefined>;
  onJoinWaitlist?: (tier: "cloud" | "team") => Promise<void>;
  onLeaveWaitlist?: (tier: "cloud" | "team") => Promise<void>;
  onCopyCommand: (command: string, label: string) => void;
  onOpenWorkspace: () => void;
}

function formatDate(iso: string | null): string {
  if (!iso) {
    return "";
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso;
  }
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function UsageBillingView({
  mode,
  status,
  subscription,
  waitlist,
  analytics,
  nodes,
  clients,
  busy,
  onUpgradeRelay,
  onOpenStripePortal,
  onManageSubscription,
  onJoinWaitlist,
  onLeaveWaitlist,
  onCopyCommand,
  onOpenWorkspace,
}: UsageBillingViewProps) {
  const [cancelOpen, setCancelOpen] = useState(false);

  const planTier = status.planTier ?? "free";
  const isPaidRelay =
    mode === "cloud" && (planTier !== "free" || subscription.active);
  const isPausedSub = Boolean(subscription.pauseResumesAt);
  const isCanceling = subscription.cancelAtPeriodEnd;

  const callsUsed = status.monthlyCallsUsed ?? 0;
  const callCap = status.monthlyCallCap ?? 1000;
  const usagePct = Math.min(100, Math.round((callsUsed / Math.max(1, callCap)) * 100));

  const waitlistByTier = new Map(waitlist.map((entry) => [entry.planTier, entry]));

  return (
    <div className="page-stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">Usage &amp; Billing</h1>
          <p className="page-sub">
            Relay activity, policy gate outcomes, and plan settings.
          </p>
        </div>
      </div>

      {mode === "local" ? (
        <section className="panel-card plan-hero">
          <div className="plan-hero-head">
            <div>
              <div className="plan-title-row">
                <h2 className="plan-name">Local Guest Mode</h2>
                <span className="badge is-good">Uncapped</span>
              </div>
              <p className="card-sub">
                Running locally on {status.endpoint}. Local daemon calls and BYO tunnels stay free forever.
              </p>
            </div>
            <a
              className="btn-secondary"
              href="https://hansonhub.dev/portal/"
              target="_blank"
              rel="noreferrer"
            >
              Open Cloud Portal
            </a>
          </div>
        </section>
      ) : isPaidRelay ? (
        <section className="panel-card plan-hero">
          <div className="plan-hero-head">
            <div>
              <div className="plan-title-row">
                <h2 className="plan-name">HansOn Relay</h2>
                <span
                  className={
                    isPausedSub || isCanceling ? "badge is-warn" : "badge is-good"
                  }
                >
                  {isPausedSub ? "Paused" : isCanceling ? "Cancels at period end" : "Active"}
                </span>
              </div>
              <p className="card-sub">
                $15/mo ·{" "}
                {isPausedSub && subscription.pauseResumesAt
                  ? `Paused until ${formatDate(subscription.pauseResumesAt)}`
                  : isCanceling && subscription.currentPeriodEnd
                    ? `Access active until ${formatDate(subscription.currentPeriodEnd)}`
                    : subscription.currentPeriodEnd
                      ? `Renews ${formatDate(subscription.currentPeriodEnd)}`
                      : "Hosted relay active across up to 10 machines"}
              </p>
            </div>

            <div className="plan-hero-actions">
              {(isPausedSub || isCanceling) && onManageSubscription && (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy}
                  onClick={() => onManageSubscription({ action: "resume" })}
                >
                  Resume plan
                </button>
              )}
              {onOpenStripePortal && (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={onOpenStripePortal}
                >
                  Manage billing
                </button>
              )}
              {!isCanceling && onManageSubscription && (
                <button
                  type="button"
                  className="btn-danger-outline plan-cancel"
                  disabled={busy}
                  onClick={() => setCancelOpen(true)}
                >
                  Cancel or pause plan
                </button>
              )}
            </div>
          </div>

          <div className="chip-row">
            <span className="spec-chip">
              Machines: {nodes.length} / {status.maxActiveNodes ?? 10}
            </span>
            <span className="spec-chip">
              Profiles: up to {status.maxProfilesPerNode ?? 20} / machine
            </span>
            <span className="spec-chip">240 req/min fair-use</span>
            <span className="spec-chip">30-day metadata audit</span>
          </div>
        </section>
      ) : (
        <section className="panel-card plan-hero">
          <div className="plan-hero-head">
            <div>
              <div className="plan-title-row">
                <h2 className="plan-name">Free Starter</h2>
                <span className="badge is-muted">$0/mo</span>
              </div>
              <p className="card-sub">
                Local daemon and BYO tunnels are uncapped. Hosted relay includes{" "}
                {callCap.toLocaleString()} calls per monthly cycle.
              </p>
            </div>
            <div className="quota-callout tabular-nums">
              <strong>{callsUsed.toLocaleString()}</strong>
              <span>/ {callCap.toLocaleString()} relay calls</span>
            </div>
          </div>

          <svg
            className="progress-svg"
            viewBox="0 0 100 6"
            preserveAspectRatio="none"
            aria-label={`${usagePct}% of monthly hosted relay quota used`}
          >
            <rect x="0" y="0" width="100" height="6" rx="3" className="progress-track" />
            <rect
              x="0"
              y="0"
              width={usagePct}
              height="6"
              rx="3"
              className={usagePct >= 85 ? "progress-fill is-warn" : "progress-fill"}
            />
          </svg>

          <div className="chip-row">
            <span className="spec-chip">
              Machines: {nodes.length} / {status.maxActiveNodes ?? 1}
            </span>
            <span className="spec-chip">
              Profiles: {status.maxProfilesPerNode ?? 2} / machine
            </span>
            <span className="spec-chip">60 req/min rate limit</span>
            <span className="spec-chip">BYO tunnels uncapped</span>
          </div>
        </section>
      )}

      <UsageAnalyticsBoard
        analytics={analytics}
        status={status}
        mode={mode}
        clients={clients}
        onCopyCommand={onCopyCommand}
        onOpenWorkspace={onOpenWorkspace}
      />

      {mode === "cloud" && !isPaidRelay && (
        <section className="panel-card upgrade-spotlight">
          <div className="upgrade-copy">
            <div className="plan-title-row">
              <h2 className="card-title">Upgrade to HansOn Relay</h2>
              <span className="badge is-muted">$15/mo · $0.50/day</span>
            </div>
            <p className="card-sub">
              Connect up to 10 machines and 20 profiles without configuring tunnels or hitting starter caps.
            </p>
            <ul className="check-list">
              {RELAY_HIGHLIGHTS.map((item) => (
                <li key={item}>
                  <PortalIcon name="check" size={14} className="good-icon" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="upgrade-action-col">
            <button
              type="button"
              className="btn-primary btn-lg"
              disabled={busy || !onUpgradeRelay}
              onClick={onUpgradeRelay}
            >
              <span>Upgrade to HansOn Relay</span>
              <PortalIcon name="chevronRight" size={16} />
            </button>
            <span className="reassurance-note">
              Cancel anytime in 2 clicks. Local mode and BYO tunnels stay free forever.
            </span>
          </div>
        </section>
      )}

      {mode === "cloud" && (
        <section className="waitlist-grid" aria-label="Upcoming plans">
          {WAITLIST_TIERS.map((tier) => {
            const joined = waitlistByTier.get(tier.tierKey);
            return (
              <article key={tier.tierKey} className="panel-card compact-card">
                <div className="card-head-inline">
                  <div>
                    <h3 className="card-title">{tier.name}</h3>
                    <span className="card-sub">{tier.price}</span>
                  </div>
                  <span className={joined ? "badge is-good" : "badge is-muted"}>
                    {joined ? "On Waitlist" : tier.badge}
                  </span>
                </div>
                <p className="card-sub">{tier.summary}</p>
                <div className="waitlist-foot">
                  {joined ? (
                    <>
                      <span className="joined-stamp">
                        <PortalIcon name="check" size={14} className="good-icon" />
                        <span>Joined {formatDate(joined.createdAt)}</span>
                      </span>
                      {onLeaveWaitlist && (
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          disabled={busy}
                          onClick={() => onLeaveWaitlist(tier.tierKey)}
                        >
                          Leave
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={busy || !onJoinWaitlist}
                      onClick={() => onJoinWaitlist?.(tier.tierKey)}
                    >
                      Join waitlist
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}

      <details className="disclosure-card">
        <summary className="disclosure-summary">
          <div>
            <strong>Compare full plan breakdown</strong>
            <span className="card-sub">
              Free Starter vs. HansOn Relay
            </span>
          </div>
          <PortalIcon name="chevronDown" size={16} className="disclosure-caret" />
        </summary>
        <div className="disclosure-body">
          <div className="table-scroll">
            <table className="compare-table">
              <thead>
                <tr>
                  <th>Capability</th>
                  <th>Free Starter ($0)</th>
                  <th>HansOn Relay ($15/mo)</th>
                </tr>
              </thead>
              <tbody>
                {PLAN_COMPARISON_ROWS.map(([cap, freeVal, relayVal]) => (
                  <tr key={cap}>
                    <td>{cap}</td>
                    <td>{freeVal}</td>
                    <td>{relayVal}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </details>

      {onManageSubscription && (
        <CancelPauseModal
          open={cancelOpen}
          onClose={() => setCancelOpen(false)}
          subscription={subscription}
          callsBridged={callsUsed}
          writesGuarded={analytics.decisions.approvedWrites + analytics.decisions.blocked}
          pairedNodes={nodes.length}
          onManageSubscription={onManageSubscription}
        />
      )}
    </div>
  );
}

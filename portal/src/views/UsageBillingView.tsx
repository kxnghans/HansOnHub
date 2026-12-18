import { locationOf } from "../utils/access";
import { PlanLockup } from "../components/PlanLockup";
import { useState } from "react";
import { RELAY_MAX, RELAY_HIGHLIGHTS, WAITLIST_TIERS } from "../data/catalog";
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
  initialTier?: string;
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
  initialTier,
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

  const [expanded, setExpanded] = useState(initialTier ?? "relay");
  const lockup = (
    <PlanLockup
      status={status}
      onUpgrade={() => {
        setExpanded("relay");
        document.getElementById("relay")?.scrollIntoView();
      }}
    />
  );
  const planTier = status.planTier ?? "free";
  const isPaidRelay = mode === "cloud" && (planTier !== "free" || subscription.active);
  const isPausedSub = Boolean(subscription.pauseResumesAt);
  const isCanceling = subscription.cancelAtPeriodEnd;

  const relayDevices = nodes.filter((n) => locationOf(n.transport) === "Relay").length;
  const callsUsed = status.monthlyCallsUsed ?? 0;
  const callCap = status.monthlyCallCap ?? 1000;
  const usagePct = Math.min(100, Math.round((callsUsed / Math.max(1, callCap)) * 100));

  const waitlistByTier = new Map(waitlist.map((entry) => [entry.planTier, entry]));

  return (
    <div className="page-stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">Usage &amp; Billing</h1>
          <p className="page-sub">Relay activity, policy gate outcomes, and plan settings.</p>
        </div>
      </div>

      {mode === "local" ? (
        <section className="panel-card plan-hero hoh-hero-grid">
          <div className="plan-hero-head">
            <div>
              <div className="plan-title-row">
                {lockup}
                <span className="badge is-good">Uncapped</span>
              </div>
              <p className="card-sub">
                Running locally on {status.endpoint}. Local daemon calls and Custom tunnels stay free.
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
        <section className="panel-card plan-hero hoh-hero-grid">
          <div className="plan-hero-head">
            <div>
              <div className="plan-title-row">
                {lockup}
                <span className={isPausedSub || isCanceling ? "badge is-warn" : "badge is-good"}>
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
                      : `Hosted relay active across up to ${status.maxActiveNodes ?? RELAY_MAX} devices`}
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
                <button type="button" className="btn-secondary" disabled={busy} onClick={onOpenStripePortal}>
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
                  Pause or cancel Relay
                </button>
              )}
            </div>
          </div>

          <div className="chip-row">
            <span className="spec-chip">
              Devices & profiles · {relayDevices} / {status.maxActiveNodes ?? RELAY_MAX} {((status.maxActiveNodes ?? RELAY_MAX) === 1) ? "Device" : "Devices"}
            </span>
            <span className="spec-chip">Profiles: up to {status.maxProfilesPerNode ?? 20} / device</span>
            <span className="spec-chip">240 req/min fair-use</span>
            <span className="spec-chip">Synced metadata audit</span>
          </div>
        </section>
      ) : (
        <section className="panel-card plan-hero hoh-hero-grid">
          <div className="plan-hero-head">
            <div>
              <div className="plan-title-row">
                {lockup}
                <span className="badge is-muted">$0/mo</span>
              </div>
              <p className="card-sub">
                Local daemon and Custom tunnels are uncapped. Hosted relay includes {callCap.toLocaleString()}{" "}
                calls per month.
              </p>
            </div>
            <div className="quota-callout tabular-nums">
              <strong>{callsUsed.toLocaleString()}</strong>
              <span>/ {callCap.toLocaleString()} relay calls</span>
              <small>{Math.max(0, callCap - callsUsed).toLocaleString()} left</small>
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
              Devices & profiles · {relayDevices} / {status.maxActiveNodes ?? 1} {((status.maxActiveNodes ?? 1) === 1) ? "Device" : "Devices"}
            </span>
            <span className="spec-chip">Profiles: {status.maxProfilesPerNode ?? 2} / device</span>
            <span className="spec-chip">60 req/min rate limit</span>
            <span className="spec-chip">Custom tunnels uncapped</span>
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

      <section aria-label="Plans" className="page-stack">
        {["relay", "cloud", "teams"].map((id, i) => {
          const tier = WAITLIST_TIERS[i - 1];
          const joined = tier && waitlistByTier.get(tier.tierKey);
          const specs = tier ? tier.summary.split(", ") : RELAY_HIGHLIGHTS;
          return (
            <article key={id} id={id} tabIndex={-1} className="panel-card">
              <button
                className="line-row plan-head"
                aria-expanded={expanded === id}
                onClick={() => setExpanded(expanded === id ? "" : id)}
              >
                <PortalIcon name={i === 0 ? "zap" : i === 1 ? "globe" : "users"} />
                <strong>{tier?.name ?? "HansOn Relay"}</strong>
                <span>{tier?.price ?? "$15/mo"}</span>
                {tier && <small>{joined ? "On waitlist" : "Waitlist"}</small>}
                <PortalIcon name="chevronDown" />
              </button>
              {expanded === id && (
                <>
                  {specs.map((spec) => (
                    <div key={spec} className="line-row">
                      {spec}
                    </div>
                  ))}
                  {mode === "local" ? (
                    <a className="link-action" href="https://hansonhub.dev/portal/#billing">
                      Open hosted billing ›
                    </a>
                  ) : tier ? (
                    <button
                      className="btn-secondary"
                      disabled={busy || !(joined ? onLeaveWaitlist : onJoinWaitlist)}
                      onClick={() =>
                        joined ? onLeaveWaitlist?.(tier.tierKey) : onJoinWaitlist?.(tier.tierKey)
                      }
                    >
                      {joined ? "Leave waitlist" : "Join waitlist"}
                    </button>
                  ) : (
                    !isPaidRelay && (
                      <>
                        <button
                          className="btn-primary"
                          disabled={busy || !onUpgradeRelay}
                          onClick={onUpgradeRelay}
                        >
                          Upgrade to HansOn Relay ›
                        </button>
                        <p className="card-sub">Cancel anytime · Runs through end date · Local stays free</p>
                      </>
                    )
                  )}
                </>
              )}
            </article>
          );
        })}
      </section>
      {cancelOpen && onManageSubscription && (
        <CancelPauseModal
          onClose={() => setCancelOpen(false)}
          subscription={subscription}
          onManageSubscription={onManageSubscription}
        />
      )}
    </div>
  );
}

import { Badge, Button, Card } from "@hansonhub/ui";
import { PageHeading } from "../components/PageHeading";
import { billingPresentation, planAllowanceMetrics } from "../utils/billing";
import { PlanLockup } from "../components/PlanLockup";
import { useState } from "react";
import { RELAY_MAX, RELAY_PLAN_SPECS, WAITLIST_TIERS } from "../data/catalog";
import type {
  PortalAuditEvent,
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
  audit?: PortalAuditEvent[];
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
  audit = [],
  nodes,
  clients,
  busy,
  onUpgradeRelay,
  onOpenStripePortal,
  onManageSubscription,
  onJoinWaitlist,
  onLeaveWaitlist,
  onOpenWorkspace,
}: UsageBillingViewProps) {
  const [cancelOpen, setCancelOpen] = useState(false);

  const [expanded, setExpanded] = useState(initialTier ?? "relay");
  const billing = billingPresentation(mode, status.planTier, subscription);
  const lockup = (
    <PlanLockup
      status={status}
      onUpgrade={mode === "local" || billing.canStartRelay ? () => {
        setExpanded("relay");
        document.getElementById("relay")?.scrollIntoView();
      } : undefined}
    />
  );
  const { hasActiveSubscription, isTrial, isPaused: isPausedSub, isCanceling } = billing;

  const allowances = (
    <div className="plan-allowance-grid">
      {planAllowanceMetrics(status, nodes).map(({ label, value }) => (
        <div key={label}><span>{label}</span><strong>{value}</strong></div>
      ))}
    </div>
  );
  const callsUsed = status.monthlyCallsUsed ?? 0;
  const callCap = status.monthlyCallCap;
  const hasMonthlyCap = typeof callCap === "number" && Number.isFinite(callCap) && callCap > 0;
  const usagePct = hasMonthlyCap ? Math.min(100, Math.max(0, Math.round((callsUsed / callCap) * 100))) : 0;
  const quota = hasMonthlyCap ? (
    <div className="plan-quota">
      <div className="line-row">
        <strong>{callsUsed.toLocaleString()} / {callCap.toLocaleString()} relay calls</strong>
        <small>{Math.max(0, callCap - callsUsed).toLocaleString()} left</small>
      </div>
      <svg
        className="progress-svg"
        viewBox="0 0 100 6"
        preserveAspectRatio="none"
        role="img"
        aria-label={usagePct + "% of monthly hosted relay quota used"}
      >
        <rect x="0" y="0" width="100" height="6" rx="3" className="progress-track" />
        <rect x="0" y="0" width={usagePct} height="6" rx="3" className={usagePct >= 85 ? "progress-fill is-warn" : "progress-fill"} />
      </svg>
    </div>
  ) : (
    <div className="plan-hero-quota-row">
      <strong>{callsUsed.toLocaleString()} relay calls this month</strong>
      <small>
        {status.planTier === "relay" ||
        status.planTier === "pro" ||
        status.planTier === "cloud" ||
        status.planTier === "team" ||
        status.planTier === "teams"
          ? "No monthly cap · 240 req/min fair use"
          : "No monthly quota reported"}
      </small>
    </div>
  );

  const waitlistByTier = new Map(waitlist.map((entry) => [entry.planTier, entry]));

  return (
    <div className="page-stack">
      <PageHeading title="Usage &amp; Billing" />

      {mode === "local" ? (
        <Card heroGrid className="plan-hero gap-3.5">
          <div className="plan-hero-head">
            <div>
              <p className="hub-section-kicker plan-hero-kicker">Current plan</p>
              <div className="plan-title-row">
                {lockup}
                <Badge tone="good" className="border-0">Uncapped</Badge>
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
        </Card>
      ) : hasActiveSubscription ? (
        <Card heroGrid className="plan-hero gap-3.5">
          <div className="plan-hero-head">
            <div>
              <p className="hub-section-kicker plan-hero-kicker">Active subscription</p>
              <div className="plan-title-row">
                {lockup}
                <Badge tone={isPausedSub || isCanceling ? "warm" : "good"} className="border-0">
                  {billing.statusLabel}
                </Badge>
              </div>
              <p className="card-sub">
                {isPausedSub && subscription.pauseResumesAt
                  ? `Paused until ${formatDate(subscription.pauseResumesAt)}`
                  : isCanceling && subscription.currentPeriodEnd
                    ? `Access active until ${formatDate(subscription.currentPeriodEnd)}`
                    : isTrial
                      ? subscription.currentPeriodEnd ? `Trial ends ${formatDate(subscription.currentPeriodEnd)}` : "Trial access"
                      : subscription.currentPeriodEnd
                        ? `Renews ${formatDate(subscription.currentPeriodEnd)}`
                        : `Hosted relay active across up to ${status.maxActiveNodes ?? RELAY_MAX} devices`}
              </p>
              {billing.rateNote && <p className="card-sub">{billing.rateNote}</p>}
            </div>

            <div className="plan-hero-actions">
              {(isPausedSub || isCanceling) && onManageSubscription && (
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => onManageSubscription({ action: "resume" })}
                >
                  Resume plan
                </Button>
              )}
              {onOpenStripePortal && (
                <Button variant="secondary" disabled={busy} onClick={onOpenStripePortal}>
                  Manage billing
                </Button>
              )}
              {!isCanceling && onManageSubscription && (
                <Button
                  variant="dangerGhost"
                  className="plan-cancel"
                  disabled={busy}
                  onClick={() => setCancelOpen(true)}
                >
                  Pause or cancel Relay
                </Button>
              )}
            </div>
          </div>

          {quota}
          {allowances}
        </Card>
      ) : (
        <Card heroGrid className="plan-hero gap-3.5">
          <div className="plan-hero-head">
            <div>
              <p className="hub-section-kicker plan-hero-kicker">Current plan</p>
              <div className="plan-title-row">
                {lockup}
                <Badge tone="neutral">{billing.statusLabel}</Badge>
              </div>
              <p className="card-sub">
                {billing.accessDetail}
              </p>
            </div>
            {billing.hasUnresolvedBilling && onOpenStripePortal && (
              <Button variant="secondary" disabled={busy} onClick={onOpenStripePortal}>
                Manage billing
              </Button>
            )}
          </div>
          {quota}

          {allowances}
        </Card>
      )}

      <UsageAnalyticsBoard
        analytics={analytics}
        audit={audit}
        status={status}
        mode={mode}
        nodes={nodes}
        clients={clients}
        onOpenWorkspace={onOpenWorkspace}
      />

      <section aria-label="Plans" className="page-stack">
        {["relay", "cloud", "teams"].map((id, i) => {
          const tier = WAITLIST_TIERS[i - 1];
          const joined = tier && waitlistByTier.get(tier.tierKey);
          const specs = tier?.specs ?? RELAY_PLAN_SPECS;
          const planPrice = tier?.price ?? billing.relayPrice;
          return (
            <Card key={id} id={id} tabIndex={-1} className="gap-3.5 min-w-0">
              <button
                className="line-row plan-head"
                aria-expanded={expanded === id}
                onClick={() => setExpanded(expanded === id ? "" : id)}
              >
                <span className="icon-bay"><PortalIcon name={i === 0 ? "zap" : i === 1 ? "globe" : "users"} /></span>
                <span className="plan-heading-label">
                  <strong>{tier?.name ?? "HansOn Relay"}</strong>
                  <Badge tone="neutral">
                    {tier ? (joined ? "On waitlist" : "Waitlist") : billing.relayBadge}
                  </Badge>
                </span>
                {planPrice && <span className="plan-price">{planPrice}</span>}
                <PortalIcon
                  name="chevronDown"
                  className={expanded === id ? "disclosure-caret is-open" : "disclosure-caret"}
                />
              </button>
              {expanded === id && (
                <div className="plan-expand-body">
                  <dl className="plan-specs" aria-label={(tier?.name ?? "HansOn Relay") + " plan details"}>
                    {specs.map(({ label, value }) => {
                      const lines = value.includes(" · ") ? value.split(" · ") : [value];
                      return (
                        <div className="line-row" key={label}>
                          <dt>{label}</dt>
                          <dd className={lines.length > 1 ? "plan-spec-lines" : undefined}>
                            {lines.length > 1
                              ? lines.map((line) => <span key={line}>{line}</span>)
                              : value}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                  {mode === "local" ? (
                    <a className="link-action" href="https://hansonhub.dev/portal/#billing">
                      Open hosted billing ›
                    </a>
                  ) : tier ? (
                    <Button
                      variant="secondary"
                      disabled={busy || !(joined ? onLeaveWaitlist : onJoinWaitlist)}
                      onClick={() =>
                        joined ? onLeaveWaitlist?.(tier.tierKey) : onJoinWaitlist?.(tier.tierKey)
                      }
                    >
                      {joined ? "Leave waitlist" : "Join waitlist"}
                    </Button>
                  ) : (
                    billing.canStartRelay && onUpgradeRelay && (
                      <>
                        <Button
                          variant="primary"
                          disabled={busy}
                          onClick={onUpgradeRelay}
                        >
                          Upgrade to HansOn Relay ›
                        </Button>
                        <p className="card-sub">Cancel anytime · Runs through end date · Local stays free</p>
                      </>
                    )
                  )}
                </div>
              )}
            </Card>
          );
        })}
      </section>

      <Card className="gap-3 min-w-0">
        <div className="line-row">
          <div className="inline-flex items-center gap-2.5 min-w-0">
            <span className="icon-bay" aria-hidden="true">
              <PortalIcon name="star" size={16} />
            </span>
            <div className="min-w-0">
              <strong>Support HansOnHub</strong>
              <p className="card-sub">Core stays free &amp; MIT. Optional donations help fund development.</p>
            </div>
          </div>
          <a
            className="btn-secondary btn-sm shrink-0"
            href="https://hansonhub.dev/support"
            target="_blank"
            rel="noopener noreferrer"
          >
            Donate
          </a>
        </div>
      </Card>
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

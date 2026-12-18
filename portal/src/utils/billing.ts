import { RELAY_LIST_PRICE } from "../data/catalog";
import type { PortalMode, PortalSubscriptionInfo } from "../types";

/** Access, the account's subscription, and public offers come from different sources. */
export function billingPresentation(mode: PortalMode, planTier: string | undefined, subscription: PortalSubscriptionInfo) {
  const hosted = mode === "cloud";
  const tier = planTier ?? "free";
  const relayIsCurrent = hosted && (tier === "relay" || tier === "pro");
  const hasActiveSubscription = hosted && subscription.active;
  const hasHostedEntitlement = hosted && tier !== "free";
  // Don't show a new checkout for someone with a current grant or an unresolved subscription.
  const knownNoSubscription = subscription.stateKnown !== false && (subscription.status === null ||
    subscription.status === "canceled" || subscription.status === "incomplete_expired");
  const hasUnresolvedBilling = hosted && !hasActiveSubscription && !knownNoSubscription;
  const canStartRelay = hosted && tier === "free" && !hasActiveSubscription && knownNoSubscription;
  const isTrial = hasActiveSubscription && subscription.status === "trialing";
  const isPaused = hasActiveSubscription && Boolean(subscription.pauseResumesAt);
  const isCanceling = hasActiveSubscription && subscription.cancelAtPeriodEnd;
  return {
    hasActiveSubscription,
    hasHostedEntitlement,
    canStartRelay,
    hasUnresolvedBilling,
    isTrial,
    isPaused,
    isCanceling,
    statusLabel: isPaused ? "Paused" : isCanceling ? "Cancels at period end" : isTrial ? "Trial" : hasActiveSubscription ? "Active" :
      hasHostedEntitlement ? "Plan access" : knownNoSubscription ? "Free" : "Billing status unavailable",
    // The subscription record contains status/dates, not amount, currency, or interval.
    rateNote: hasActiveSubscription && !isTrial ? "See Manage billing for your subscription rate." : null,
    accessDetail: hasUnresolvedBilling ? "Confirm your hosted billing status before changing plans." :
      hasHostedEntitlement ? "Included access · No active paid subscription" :
      "$0/mo · Local daemon and Custom tunnels are uncapped.",
    relayBadge: relayIsCurrent ? (hasActiveSubscription ? "Current plan" : hasUnresolvedBilling ? "Current access" : "Included access") : canStartRelay ? "Recommended" : "Plan",
    relayPrice: relayIsCurrent ? (hasActiveSubscription || hasUnresolvedBilling ? null : "Not billed") : RELAY_LIST_PRICE,
  };
}

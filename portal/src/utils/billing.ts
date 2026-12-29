import { locationOf } from "./access";
import { RELAY_LIST_PRICE, RELAY_MAX } from "../data/catalog";
import type { PortalMode, PortalSubscriptionInfo, PortalNode, PortalStatusSummary } from "../types";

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
    accessDetail: hasUnresolvedBilling ? "Billing details are temporarily unavailable. Refresh before changing plans." :
      hasHostedEntitlement ? "Included access · No active paid subscription" :
      "$0/mo · Local daemon and Custom tunnels are uncapped.",
    relayBadge: relayIsCurrent ? (hasActiveSubscription ? "Current plan" : hasUnresolvedBilling ? "Current access" : "Included access") : canStartRelay ? "Recommended" : "Plan",
    relayPrice: relayIsCurrent ? (hasActiveSubscription || hasUnresolvedBilling ? null : "Not billed") : RELAY_LIST_PRICE,
  };
}


/** Report observed device inventory; team membership isn't present in Portal status. */
export function planAllowanceMetrics(status: PortalStatusSummary, nodes: PortalNode[]) {
  const tier = status.planTier ?? "free";
  const distinctNodes = [...new Map(nodes.filter((node) => node.status !== "revoked").map((node) => [node.id, node])).values()];
  const isCloud = tier === "cloud";
  const isTeam = tier === "team" || tier === "teams";
  const isRelay = tier === "relay" || tier === "pro";
  const relayCount = distinctNodes.filter((node) => locationOf(node.transport) === "Relay").length;
  const cloudCount = distinctNodes.filter((node) => locationOf(node.transport) === "Cloud").length;
  const devices = isCloud || isTeam ? distinctNodes.length : relayCount;
  const cap = status.maxActiveNodes ?? (tier === "free" ? 1 : isRelay ? RELAY_MAX : undefined);
  return [
    { label: "Devices", value: cap === undefined ? String(devices) : `${devices} / ${cap}` },
    ...(isCloud ? [{ label: "Cloud VMs", value: String(cloudCount) }] : []),
    ...(isTeam ? [{ label: "Members", value: "Not reported" }] : []),
  ];
}

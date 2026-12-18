import { describe, expect, test } from "bun:test";
import { billingPresentation } from "../../portal/src/utils/billing";
import type { PortalSubscriptionInfo } from "../../portal/src/types";

const none = {
  active: false,
  status: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  pauseResumesAt: null,
} satisfies PortalSubscriptionInfo;
const active = { ...none, active: true, status: "active" } satisfies PortalSubscriptionInfo;

describe("Portal plan access, billing state, and list offer", () => {
  test("free hosted users can view the Relay offer; local users cannot start checkout", () => {
    expect(billingPresentation("cloud", "free", none)).toMatchObject({
      canStartRelay: true, statusLabel: "Free", relayBadge: "Recommended", relayPrice: "$15/mo",
    });
    expect(billingPresentation("local", "free", none).canStartRelay).toBe(false);
  });

  test("Relay beta and other non-free access never invite duplicate Relay checkout", () => {
    expect(billingPresentation("cloud", "relay", none)).toMatchObject({
      canStartRelay: false, hasHostedEntitlement: true, statusLabel: "Plan access",
      accessDetail: "Included access · No active paid subscription", relayBadge: "Included access",
      relayPrice: "Not billed", rateNote: null,
    });
    for (const tier of ["pro", "cloud", "team", "developer"]) {
      expect(billingPresentation("cloud", tier, none).canStartRelay).toBe(false);
    }
  });

  test("trial, paid, and canceling change the caption without asserting the account's retail price", () => {
    expect(billingPresentation("cloud", "relay", { ...active, status: "trialing" })).toMatchObject({
      canStartRelay: false, isTrial: true, statusLabel: "Trial", relayPrice: null, rateNote: null,
    });
    expect(billingPresentation("cloud", "relay", active)).toMatchObject({
      canStartRelay: false, statusLabel: "Active", relayPrice: null,
      rateNote: "See Manage billing for your subscription rate.",
    });
    expect(billingPresentation("cloud", "relay", { ...active, cancelAtPeriodEnd: true })).toMatchObject({
      canStartRelay: false, isCanceling: true, statusLabel: "Cancels at period end", relayPrice: null,
    });
    expect(billingPresentation("cloud", "relay", { ...active, pauseResumesAt: "2027-01-01" })).toMatchObject({
      canStartRelay: false, isPaused: true, statusLabel: "Paused",
    });
  });

  test("unresolved payment state isn't presented as free or offered a duplicate checkout", () => {
    expect(billingPresentation("cloud", "free", { ...none, status: "past_due" })).toMatchObject({
      canStartRelay: false, hasUnresolvedBilling: true, statusLabel: "Billing status unavailable",
    });
    expect(billingPresentation("cloud", "free", { ...none, stateKnown: false })).toMatchObject({
      canStartRelay: false, hasUnresolvedBilling: true, statusLabel: "Billing status unavailable",
    });
    expect(billingPresentation("cloud", "relay", { ...none, status: "past_due" })).toMatchObject({
      canStartRelay: false, hasUnresolvedBilling: true, relayBadge: "Current access", relayPrice: null,
    });
  });
});

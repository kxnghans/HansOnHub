import type { Page } from "playwright-core";
import { parseCanonicalOrigin } from "../../../contracts";
import { getPageId, isTrustedAuthFrameOrigin } from "../../local-login";
import type { ClientTabManager, OwnedClientTab } from "../../tab-manager";
import type { RuntimeVaultSignInHost } from "./types";

export type SecretPolicyMode = "block" | "ask" | "allow";

/**
 * Resolve the exact live page for `expectedOrigin` within a caller-owned tab.
 * Prefers `tab.page` when its canonical HTTPS origin already matches; otherwise checks
 * caller-owned, policy-allowed popups (`tab.interceptor.getAllowedPopups()`) newest-first
 * so federated OAuth popups (e.g. Google Sign-In opened from Stripe) work seamlessly
 * without ever widening beyond exact-origin equality or caller tab ownership.
 */
export function resolveExactOriginPage(tab: OwnedClientTab, expectedOrigin: string, preferredPageId?: string): Page {
  const safeOrigin = (rawUrl: string): string | null => {
    try {
      return parseCanonicalOrigin(rawUrl);
    } catch {
      return null;
    }
  };
  if (preferredPageId) {
    const pinned = [tab.page, ...(tab.interceptor?.getAllowedPopups?.() ?? [])].find(page =>
      !page.isClosed() && getPageId(page) === preferredPageId && safeOrigin(page.url()) === expectedOrigin);
    if (pinned) return pinned;
  }
  if (!tab.page.isClosed() && safeOrigin(tab.page.url()) === expectedOrigin) {
    return tab.page;
  }
  const popups = tab.interceptor?.getAllowedPopups?.() ?? [];
  for (let i = popups.length - 1; i >= 0; i -= 1) {
    const popup = popups[i];
    if (popup && !popup.isClosed() && safeOrigin(popup.url()) === expectedOrigin) {
      return popup;
    }
  }
  // Allowlisted first-party embedded auth iframe (e.g. idmsa.apple.com inside appstoreconnect.apple.com).
  if (!tab.page.isClosed()) {
    const parentOrigin = safeOrigin(tab.page.url());
    if (parentOrigin && isTrustedAuthFrameOrigin(parentOrigin, expectedOrigin)) {
      return tab.page;
    }
  }
  return tab.page;
}

/**
 * Determine whether `tab` already hosts `targetOrigin` (exact top-level page, owned allowed popup,
 * or verified first-party parent embedding `targetOrigin`).
 */
export function tabMatchesOrigin(tab: OwnedClientTab, targetOrigin: string): boolean {
  const page = resolveExactOriginPage(tab, targetOrigin);
  if (page.isClosed()) return false;
  try {
    const pageOrigin = parseCanonicalOrigin(page.url());
    return pageOrigin === targetOrigin || isTrustedAuthFrameOrigin(pageOrigin, targetOrigin);
  } catch {
    return false;
  }
}

/**
 * Resolve the target owned tab when `explicitTabId` is omitted: prefer the client's active tab
 * when it matches `candidateOrigins`; otherwise, if exactly one other caller-owned tab matches,
 * target that tab cleanly so parallel multi-tab workflows never hit the wrong focused tab.
 */
export function selectOwnedTabForOrigin(
  tabs: ClientTabManager,
  profileId: string,
  clientId: string,
  candidateOrigins: readonly string[],
): OwnedClientTab | null {
  const active = tabs.getExistingTab(profileId, clientId);
  if (active && candidateOrigins.some((orig) => tabMatchesOrigin(active, orig))) {
    return active;
  }
  const owned = typeof tabs.ownedTabs === "function" ? tabs.ownedTabs(profileId, clientId) : [];
  const matches = owned.filter((tab) => candidateOrigins.some((orig) => tabMatchesOrigin(tab, orig)));
  if (matches.length === 1) {
    return matches[0]!;
  }
  return active;
}

/**
 * Sanitize an optional non-secret username hint (1..160 chars, no ASCII control characters).
 */
export function sanitizeUsernameHint(raw: unknown): string | undefined {
  const rawUsername = typeof raw === "string" ? raw.trim() : "";
  const hasControlChar = Array.from(rawUsername).some((ch) => {
    const code = ch.charCodeAt(0);
    return code <= 0x1f || code === 0x7f;
  });
  return rawUsername.length > 0 && rawUsername.length <= 160 && !hasControlChar
    ? rawUsername
    : undefined;
}

/**
 * Collect live redirect/popup HTTPS origins from the caller-owned tab context for generalized
 * SSO/IdP matching, excluding the app's own canonical `origin`.
 */
export function collectObservedIdpOrigins(earlyTab: OwnedClientTab | null | undefined, origin: string): string[] {
  const observedIdpOrigins: string[] = [];
  const seenObserved = new Set<string>();
  const recordObservedOrigin = (rawUrl: string) => {
    try {
      const norm = parseCanonicalOrigin(rawUrl);
      if (norm.startsWith("https://") && norm !== origin && !seenObserved.has(norm)) {
        seenObserved.add(norm);
        observedIdpOrigins.push(norm);
      }
    } catch {
      // Ignore non-canonical / about:blank URLs.
    }
  };
  if (earlyTab) {
    if (!earlyTab.page.isClosed()) recordObservedOrigin(earlyTab.page.url());
    for (const popup of earlyTab.interceptor?.getAllowedPopups?.() ?? []) {
      if (popup && !popup.isClosed()) recordObservedOrigin(popup.url());
    }
  }
  return observedIdpOrigins;
}

/**
 * Combine secret policies across app + IdP destinations, always taking the stricter mode.
 */
export function stricterSecretMode(a: SecretPolicyMode, b: SecretPolicyMode): SecretPolicyMode {
  return a === "block" || b === "block" ? "block" : a === "ask" || b === "ask" ? "ask" : "allow";
}

export function evaluateSignInDestinationPolicy(
  host: Pick<RuntimeVaultSignInHost, "policy">,
  clientId: string,
  safeId: string,
  origin: string,
  baseDecision: { mode: SecretPolicyMode; reasonCode: string },
  destOrigin: string,
): { allowed: true; mode: SecretPolicyMode; reasonCode: string } | { allowed: false; mode: "block"; reasonCode: string } {
  if (destOrigin !== origin) {
    const idpNav = host.policy.evaluateNavigation(clientId, safeId, destOrigin);
    if (!idpNav.allowed) {
      return { allowed: false, mode: "block", reasonCode: idpNav.reasonCode };
    }
  }
  const destSecret = host.policy.evaluateAgentSecretsSignIn
    ? host.policy.evaluateAgentSecretsSignIn(clientId, safeId, destOrigin)
    : { mode: "ask" as const, allowed: false, requiresApproval: true, reasonCode: "AGENT_SECRETS_CONSENT_REQUIRED", origin: destOrigin };
  const effectiveMode = stricterSecretMode(baseDecision.mode, destSecret.mode);
  if (effectiveMode === "block") {
    return {
      allowed: false,
      mode: "block",
      reasonCode: destSecret.mode === "block" ? destSecret.reasonCode : baseDecision.reasonCode,
    };
  }
  return { allowed: true, mode: effectiveMode, reasonCode: destSecret.reasonCode };
}

export function canSurfaceOriginForSignIn(
  host: Pick<RuntimeVaultSignInHost, "policy">,
  clientId: string,
  safeId: string,
  candidateOrigin: string,
): boolean {
  return (
    candidateOrigin.startsWith("https://") &&
    host.policy.evaluateNavigation(clientId, safeId, candidateOrigin).allowed &&
    (host.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, candidateOrigin).mode ?? "ask") !== "block"
  );
}

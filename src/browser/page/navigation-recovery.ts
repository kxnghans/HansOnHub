import { HansonError, type IPolicyEvaluator } from "../../contracts";
import type { OwnedClientTab } from "../tab-manager";

// One short-lived GET destination per owned tab. Never serialize the stored URL,
// issue a browser reload (which can resubmit POST data), or replay a write.
interface Recovery { url: string; ref: string; expires: number }
const failures = new WeakMap<OwnedClientTab, Recovery>();

export function navigationFailure(tab: OwnedClientTab, url?: string): HansonError {
  if (url) {
    failures.set(tab, { url, ref: crypto.randomUUID(), expires: Date.now() + 5 * 60_000 });
  }
  const failure = failures.get(tab);
  const offline = tab.offline === true;
  return new HansonError(offline ? "OFFLINE_EMULATED" : "BROWSER_NAV_ERROR",
    "Browser navigation failed. " + (offline ? "Set offline=false on this tab. " : "") +
    (failure ? "Use navigate with this tabId and destinationRef for a fresh GET." : "Navigate to an authorized URL."),
    { tabId: tab.tabId, offline, retry: false, ...(failure ? { destinationRef: failure.ref } : {}) });
}

export function clearNavigationFailure(tab: OwnedClientTab) {
  failures.delete(tab);
}

export function recoverDestination(tab: OwnedClientTab, policy: IPolicyEvaluator, ref: string) {
  const failure = failures.get(tab);
  if (!failure || failure.ref !== ref || failure.expires <= Date.now()) {
    throw new HansonError("STALE_REF", "Destination expired or belongs to a different tab. Request a fresh navigation.");
  }
  if (!policy.evaluateNavigation(tab.clientId, tab.profileId, failure.url).allowed) {
    failures.delete(tab);
    throw new HansonError("ORIGIN_NOT_ALLOWED", "The destination is no longer authorized.");
  }
  if (tab.offline) throw navigationFailure(tab);
  failures.delete(tab);
  return failure.url;
}

export function checkErrorDocument(tab: OwnedClientTab, policy: IPolicyEvaluator) {
  const failure = failures.get(tab);
  if (!failure || !/^(?:chrome-error|edge-error):/.test(tab.page.url())) return;
  if (failure.expires <= Date.now()) {
    failures.delete(tab);
    throw new HansonError("STALE_REF", "The previous failed navigation expired. Navigate to an authorized URL.");
  }
  if (!policy.evaluateNavigation(tab.clientId, tab.profileId, failure.url).allowed) {
    failures.delete(tab);
    throw new HansonError("ORIGIN_NOT_ALLOWED", "The previous destination is no longer authorized.");
  }
  throw navigationFailure(tab);
}

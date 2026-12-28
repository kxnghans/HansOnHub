/** Static diagnostics only. Never return a sensitive browser-internal page's contents or credentials. */
export type BrowserInternalPageHint = "browser_onboarding" | "browser_navigation_error";
export type InternalChromePolicyClass = "locked_sensitive" | "non_sensitive";

const SENSITIVE_INTERNAL_HOSTS = new Set([
  "password-manager",
  "flags",
  "extensions",
  "wallet",
  "policy",
  "net-export",
  "signin-internals",
]);

const SENSITIVE_SETTINGS_PREFIXES = [
  "/passwords",
  "/security",
  "/autofill",
  "/privacy",
  "/payments",
  "/syncsetup",
];

const NON_SENSITIVE_INTERNAL_HOSTS = new Set(["intro", "whats-new", "downloads"]);

/**
 * Separate locked sensitive browser internals (password manager, security settings, flags, extensions)
 * from policy-gated non-sensitive onboarding/error pages (intro, whats-new, downloads, chrome-error).
 */
export function classifyInternalChromePolicy(value: string): InternalChromePolicyClass | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const proto = url.protocol.toLowerCase();
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname.toLowerCase();
  if (proto === "chrome-error:" && host === "chromewebdata") {
    return "non_sensitive";
  }
  if (proto !== "chrome:" && proto !== "edge:") {
    return null;
  }
  if (SENSITIVE_INTERNAL_HOSTS.has(host)) {
    return "locked_sensitive";
  }
  if (host === "settings" && SENSITIVE_SETTINGS_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return "locked_sensitive";
  }
  if (NON_SENSITIVE_INTERNAL_HOSTS.has(host) && (!url.pathname || url.pathname === "/")) {
    return "non_sensitive";
  }
  return null;
}

export function classifyBrowserInternalPage(value: string): BrowserInternalPageHint | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port || (url.pathname && url.pathname !== "/")) {
    return null;
  }
  if (
    (url.protocol === "chrome:" || url.protocol === "edge:") &&
    (url.hostname === "intro" || url.hostname === "whats-new")
  ) return "browser_onboarding";
  if (url.protocol === "chrome-error:" && url.hostname === "chromewebdata") {
    return "browser_navigation_error";
  }
  return null;
}

export function describeBrowserInternalPage(hint: BrowserInternalPageHint): string {
  return hint === "browser_onboarding" ? "Browser setup screen" : "Browser navigation error";
}

/**
 * Only the launcher's initially blank bootstrap page may be identified by kind.
 * Never ask another tab for its title or URL, even if it appears to show browser UI.
 */
export function restartBlockerHint<T extends { isClosed(): boolean; url(): string }>(
  pages: readonly T[],
  ownedPage: T | ReadonlySet<T> | undefined,
  startupPage: T | undefined
): BrowserInternalPageHint | "operator_tab_or_popup" | null {
  const isOwned = (page: T): boolean =>
    ownedPage instanceof Set ? ownedPage.has(page) : page === ownedPage;
  let startupHint: BrowserInternalPageHint | null = null;
  for (const page of pages) {
    if (page.isClosed() || isOwned(page)) continue;
    if (page !== startupPage) return "operator_tab_or_popup";
    const url = page.url();
    if (url === "about:blank" || /^chrome:\/\/newtab\/?(?:[?#].*)?$/.test(url)) continue;
    startupHint = classifyBrowserInternalPage(url);
    if (!startupHint) return "operator_tab_or_popup";
  }
  return startupHint;
}

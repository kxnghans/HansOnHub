/** Static diagnostics only. Never return a browser-internal page's URL, title, or contents. */
export type BrowserInternalPageHint = "browser_onboarding" | "browser_navigation_error";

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
  ownedPage: T | undefined,
  startupPage: T | undefined
): BrowserInternalPageHint | "operator_tab_or_popup" | null {
  let startupHint: BrowserInternalPageHint | null = null;
  for (const page of pages) {
    if (page.isClosed() || page === ownedPage) continue;
    if (page !== startupPage) return "operator_tab_or_popup";
    const url = page.url();
    if (url === "about:blank" || /^chrome:\/\/newtab\/?(?:[?#].*)?$/.test(url)) continue;
    startupHint = classifyBrowserInternalPage(url);
    if (!startupHint) return "operator_tab_or_popup";
  }
  return startupHint;
}

const LEGACY_STORAGE_KEY = "hansonhub.portal.cli_pairing";

/**
 * Detect deprecated loopback CLI pairing query parameters (`cli_pair=1`, `cli_port`, or `cli_state`)
 * in either query string or hash query so the portal can guide operators to `/portal/pair`.
 */
export function hasLegacyCliPairingQuery(search: string, hash: string): boolean {
  const merged = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const hashStr = hash.startsWith("#") ? hash.slice(1) : hash;
  const qIdx = hashStr.indexOf("?");
  if (qIdx >= 0) {
    const hashParams = new URLSearchParams(hashStr.slice(qIdx + 1));
    hashParams.forEach((value, key) => {
      if (!merged.has(key)) merged.set(key, value);
    });
  }

  const cliPair = merged.get("cli_pair")?.trim() ?? "";
  const cliPort = merged.get("cli_port")?.trim() ?? "";
  const cliState = merged.get("cli_state")?.trim() ?? "";
  return Boolean(cliPair === "1" || cliPort || cliState);
}

/** Clear any retired loopback CLI pairing state from sessionStorage and the current URL. */
export function clearLegacyCliPairingQuery(): void {
  try {
    window.sessionStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions.
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete("cli_pair");
    url.searchParams.delete("cli_port");
    url.searchParams.delete("cli_state");
    url.searchParams.delete("node_id");
    if (
      url.hash.includes("cli_pair=") ||
      url.hash.includes("cli_port=") ||
      url.hash.includes("cli_state=")
    ) {
      url.hash = "#workspace";
    }
    window.history.replaceState(window.history.state, "", url.toString());
  } catch {
    // Ignore history restrictions.
  }
}

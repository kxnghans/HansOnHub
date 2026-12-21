const STORAGE_KEY = "hansonhub.portal.cli_pairing";
const NODE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const CLI_STATE_RE = /^[0-9a-f]{32,128}$/i;

export interface CliPairingParams {
  port: number;
  state: string;
  suggestedNodeId: string;
}

export function sanitizeSuggestedNodeId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, 64);
  return NODE_ID_RE.test(cleaned) ? cleaned : "workstation-main";
}

export function isValidNodeId(raw: string): boolean {
  return NODE_ID_RE.test(raw.trim());
}

/**
 * Parse ephemeral loopback CLI pairing parameters (`cli_port`, `cli_state`, `node_id`)
 * from both query string and hash query (e.g. `/portal/#console?cli_port=...`).
 */
export function parseCliPairingFromLocation(search: string, hash: string): CliPairingParams | null {
  const merged = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const hashStr = hash.startsWith("#") ? hash.slice(1) : hash;
  const qIdx = hashStr.indexOf("?");
  if (qIdx >= 0) {
    const hashParams = new URLSearchParams(hashStr.slice(qIdx + 1));
    hashParams.forEach((value, key) => {
      if (!merged.has(key)) merged.set(key, value);
    });
  }

  const rawPort = merged.get("cli_port")?.trim() ?? "";
  const rawState = merged.get("cli_state")?.trim() ?? "";
  if (!rawPort && !rawState) return null;
  if (!/^\d{4,5}$/.test(rawPort)) return null;
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  if (!CLI_STATE_RE.test(rawState)) return null;

  return {
    port,
    state: rawState,
    suggestedNodeId: sanitizeSuggestedNodeId(merged.get("node_id") ?? ""),
  };
}

/** Capture pending CLI pairing parameters from URL or sessionStorage (persists across OAuth sign-in). */
export function loadPendingCliPairing(): CliPairingParams | null {
  try {
    const fromUrl = parseCliPairingFromLocation(window.location.search, window.location.hash);
    if (fromUrl) {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(fromUrl));
      return fromUrl;
    }
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CliPairingParams>;
    if (
      typeof parsed.port === "number" &&
      parsed.port >= 1024 &&
      parsed.port <= 65535 &&
      typeof parsed.state === "string" &&
      CLI_STATE_RE.test(parsed.state) &&
      typeof parsed.suggestedNodeId === "string"
    ) {
      return {
        port: parsed.port,
        state: parsed.state,
        suggestedNodeId: sanitizeSuggestedNodeId(parsed.suggestedNodeId),
      };
    }
  } catch {
    // Ignore storage restrictions.
  }
  return null;
}

export function clearPendingCliPairing(): void {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage restrictions.
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete("cli_port");
    url.searchParams.delete("cli_state");
    url.searchParams.delete("node_id");
    if (url.hash.includes("cli_port=")) {
      url.hash = "#workspace";
    }
    window.history.replaceState(window.history.state, "", url.toString());
  } catch {
    // Ignore history restrictions.
  }
}

export function detectBrowserPlatform(): string {
  const ua = (typeof navigator !== "undefined" ? navigator.userAgent : "").toLowerCase();
  if (ua.includes("mac")) return "darwin";
  if (ua.includes("win")) return "win32";
  if (ua.includes("linux")) return "linux";
  return "unknown";
}

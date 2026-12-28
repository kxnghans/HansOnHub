import { memo, useEffect, useState } from "react";
import type { PortalMode } from "../types";
import { PortalIcon } from "./Icons";

interface SiteFaviconProps {
  originOrHost: string;
  mode?: PortalMode;
  size?: number;
  className?: string;
  fallback?: "globe" | "none";
}

const PUBLIC_FQDN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

const BLOCKED_LOCAL_SUFFIXES = [
  "localhost",
  "local",
  "internal",
  "lan",
  "home",
  "arpa",
  "corp",
  "intranet",
  "ts.net",
  "localdomain",
  "example",
  "invalid",
  "test",
];

export function extractFaviconHost(originOrHost: string): string | null {
  const trimmed = originOrHost.trim().toLowerCase();
  if (!trimmed) return null;
  let host = trimmed;
  if (host.startsWith("http://") || host.startsWith("https://")) {
    host = host.replace(/^https?:\/\//, "").split(/[/?#]/)[0] ?? "";
  } else {
    host = host.split(/[/?#]/)[0] ?? "";
  }
  host = host.replace(/:\d+$/, "");
  if (host.startsWith("*.")) {
    host = host.slice(2);
  }
  if (!host || host.length > 253 || !PUBLIC_FQDN_RE.test(host) || IPV4_RE.test(host)) {
    return null;
  }
  const labels = host.split(".");
  const tld = labels[labels.length - 1] ?? "";
  if (tld.length < 2 || /^\d+$/.test(tld)) {
    return null;
  }
  for (const suffix of BLOCKED_LOCAL_SUFFIXES) {
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      return null;
    }
  }
  return host;
}

/**
 * Privacy-preserving site favicon:
 * - In Cloud mode, loads eagerly via first-party `/api/favicon?host=` proxy (preserves `img-src 'self'` CSP).
 * - Displays the monochrome globe icon while loading, on error, for local/internal hosts, or in Local mode
 *   so there is never an empty blank square flash.
 */
export const SiteFavicon = memo(function SiteFavicon({
  originOrHost,
  mode = "cloud",
  size = 16,
  className = "icon-bay",
  fallback = "globe",
}: SiteFaviconProps) {
  const lookupHost = mode === "cloud" ? extractFaviconHost(originOrHost) : null;
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    setLoaded(false);
  }, [lookupHost]);

  const showImg = Boolean(lookupHost && !failed);
  if (!showImg && fallback === "none") return null;

  return (
    <span className={className} aria-hidden="true">
      {fallback === "globe" && (!showImg || !loaded) && <PortalIcon name="globe" size={size} />}
      {showImg && lookupHost && (
        <img
          src={`/api/favicon?host=${encodeURIComponent(lookupHost)}`}
          alt=""
          width={size}
          height={size}
          decoding="async"
          className={loaded ? "site-favicon-img" : "site-favicon-img is-loading"}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
});

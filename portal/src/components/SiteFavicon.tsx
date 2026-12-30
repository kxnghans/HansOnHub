import { memo, useEffect, useRef, useState } from "react";
import type { PortalMode } from "../types";
import { KnownSiteIcon, PortalIcon, resolveKnownSiteIcon } from "./Icons";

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
 * Global privacy-preserving site favicon:
 * - Renders bundled local brand marks immediately (0ms, zero network requests) in BOTH Local and Cloud modes.
 * - For all other public domains (in both Cloud Portal and Local Guest Console), loads via first-party
 *   `/api/favicon?host=` proxy (preserves strict `img-src 'self'` CSP and strips caller credentials).
 * - Falls back cleanly to a monochrome globe (or nothing when `fallback="none"`) for internal/local hosts or load failures.
 */
export const SiteFavicon = memo(function SiteFavicon({
  originOrHost,
  size = 16,
  className = "icon-bay",
  fallback = "globe",
}: SiteFaviconProps) {
  const normalizedHost = extractFaviconHost(originOrHost);
  const bundledIcon = normalizedHost ? resolveKnownSiteIcon(normalizedHost) : null;
  const lookupHost = !bundledIcon ? normalizedHost : null;
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setFailed(false);
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [lookupHost]);

  if (bundledIcon) {
    return (
      <span className={className} aria-hidden="true">
        <KnownSiteIcon icon={bundledIcon} size={size} className="site-favicon-svg" />
      </span>
    );
  }

  const showImg = Boolean(lookupHost && !failed);
  if (!showImg && fallback === "none") return null;

  return (
    <span className={className} aria-hidden="true">
      {fallback === "globe" && (!showImg || !loaded) && <PortalIcon name="globe" size={size} />}
      {showImg && lookupHost && (
        <img
          ref={imgRef}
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

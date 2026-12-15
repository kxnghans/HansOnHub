import { memo, useEffect, useState } from "react";
import type { PortalMode } from "../types";
import { deriveWildcardBaseOrigin } from "../utils/origin-scope";

interface SiteFaviconProps {
  originOrHost: string;
  mode?: PortalMode;
  size?: number;
  className?: string;
}

type BrandKey =
  | "github"
  | "google"
  | "drive"
  | "gmail"
  | "gemini"
  | "docs"
  | "sheets"
  | "youtube"
  | "linear"
  | "notion"
  | "slack"
  | "discord"
  | "figma"
  | "vercel"
  | "cloudflare"
  | "supabase"
  | "stripe"
  | "x"
  | "reddit"
  | "linkedin"
  | "openai"
  | "claude"
  | "jira"
  | "aws"
  | "amazon"
  | "npm"
  | "hn"
  | "dropbox"
  | "spotify"
  | "twitch"
  | "infisical"
  | "apple"
  | "microsoft";

const EXACT_BRAND_MAP: Readonly<Record<string, BrandKey>> = {
  "drive.google.com": "drive",
  "mail.google.com": "gmail",
  "gemini.google.com": "gemini",
  "flow.google": "gemini",
  "flow.google.com": "gemini",
  "labs.google": "gemini",
  "docs.google.com": "docs",
  "sheets.google.com": "sheets",
  "news.ycombinator.com": "hn",
  "aws.amazon.com": "aws",
  "console.aws.amazon.com": "aws",
};

const SUFFIX_BRAND_MAP: ReadonlyArray<readonly [string, BrandKey]> = [
  ["github.com", "github"],
  ["youtube.com", "youtube"],
  ["youtu.be", "youtube"],
  ["google.com", "google"],
  ["linear.app", "linear"],
  ["notion.so", "notion"],
  ["notion.site", "notion"],
  ["slack.com", "slack"],
  ["discord.com", "discord"],
  ["figma.com", "figma"],
  ["vercel.com", "vercel"],
  ["cloudflare.com", "cloudflare"],
  ["supabase.com", "supabase"],
  ["supabase.co", "supabase"],
  ["stripe.com", "stripe"],
  ["x.com", "x"],
  ["twitter.com", "x"],
  ["reddit.com", "reddit"],
  ["linkedin.com", "linkedin"],
  ["openai.com", "openai"],
  ["chatgpt.com", "openai"],
  ["claude.ai", "claude"],
  ["anthropic.com", "claude"],
  ["atlassian.net", "jira"],
  ["atlassian.com", "jira"],
  ["amazon.com", "amazon"],
  ["npmjs.com", "npm"],
  ["dropbox.com", "dropbox"],
  ["spotify.com", "spotify"],
  ["twitch.tv", "twitch"],
  ["infisical.com", "infisical"],
  ["apple.com", "apple"],
  ["icloud.com", "apple"],
  ["microsoft.com", "microsoft"],
  ["live.com", "microsoft"],
  ["office.com", "microsoft"],
];

const PUBLIC_FQDN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

function extractCleanHost(originOrHost: string): string {
  const trimmed = originOrHost.trim().toLowerCase();
  if (!trimmed) return "";
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    const withoutScheme = trimmed.replace(/^https?:\/\//, "").split(/[/?#]/)[0] ?? "";
    const withoutPort = withoutScheme.replace(/:\d+$/, "");
    return withoutPort.replace(/^\*\./, "");
  }
  return trimmed.replace(/^\*\./, "").replace(/:\d+$/, "").split(/[/?#]/)[0] ?? "";
}

function findLocalBrand(host: string): BrandKey | null {
  if (!host) return null;
  if (EXACT_BRAND_MAP[host]) return EXACT_BRAND_MAP[host];
  for (const [suffix, key] of SUFFIX_BRAND_MAP) {
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      return key;
    }
  }
  return null;
}

function canUseEdgeFavicon(host: string): boolean {
  if (!host || host === "localhost" || IPV4_RE.test(host) || !PUBLIC_FQDN_RE.test(host)) {
    return false;
  }
  return !(
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".ts.net") ||
    host.endsWith(".localhost")
  );
}

/** Reduce unknown public subdomains to their registrable base domain so customer-tenant labels never leave the browser (HC-23). */
function resolveEdgeLookupHost(host: string): string | null {
  if (!canUseEdgeFavicon(host)) return null;
  const wildcard = deriveWildcardBaseOrigin(`https://${host}`);
  if (!wildcard) return null;
  return wildcard.replace(/^https:\/\/\*\./, "");
}

function renderBrandSvg(brand: BrandKey, size: number) {
  const fill = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "currentColor",
    "aria-hidden": true as const,
    className: "site-brand-svg",
  };
  const stroke = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.85,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    className: "site-brand-svg",
  };

  switch (brand) {
    case "github":
      return (
        <svg {...fill}>
          <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.19-3.37-1.19-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.95 0-1.09.39-1.99 1.03-2.69-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02A9.6 9.6 0 0 1 12 6.84a9.6 9.6 0 0 1 2.5.34c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.6 1.03 2.69 0 3.85-2.34 4.7-4.57 4.95.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2Z" />
        </svg>
      );
    case "google":
      return (
        <svg {...fill}>
          <path d="M21.8 12.23c0-.72-.06-1.41-.18-2.08H12v3.94h5.5a4.7 4.7 0 0 1-2.04 3.08v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.5Z" />
          <path d="M12 22c2.76 0 5.07-.91 6.76-2.47l-3.3-2.56c-.91.61-2.08.97-3.46.97-2.66 0-4.91-1.8-5.71-4.21H2.88v2.64A10 10 0 0 0 12 22Z" opacity="0.88" />
          <path d="M6.29 13.73a6.03 6.03 0 0 1 0-3.46V7.63H2.88a10 10 0 0 0 0 8.74l3.41-2.64Z" opacity="0.72" />
          <path d="M12 6.06c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.06 3.01 14.76 2 12 2A10 10 0 0 0 2.88 7.63l3.41 2.64C7.09 7.86 9.34 6.06 12 6.06Z" opacity="0.95" />
        </svg>
      );
    case "drive":
      return (
        <svg {...stroke}>
          <path d="M9 3h6l6 10.5L18 19H6l-3-5.5L9 3Z" />
          <path d="M9 3 3 13.5M15 3l6 10.5M6 19l6-10.5M3 13.5h18" opacity="0.7" />
        </svg>
      );
    case "gmail":
      return (
        <svg {...stroke}>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="m3 7 9 6 9-6" />
        </svg>
      );
    case "gemini":
      return (
        <svg {...fill}>
          <path d="M12 2c.7 5.2 4.8 9.3 10 10-5.2.7-9.3 4.8-10 10-.7-5.2-4.8-9.3-10-10 5.2-.7 9.3-4.8 10-10Z" />
        </svg>
      );
    case "docs":
      return (
        <svg {...stroke}>
          <path d="M6 3h8l4 4v14H6V3Z" />
          <path d="M9 11h6M9 15h6M9 18h4" />
        </svg>
      );
    case "sheets":
      return (
        <svg {...stroke}>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M4 10h16M4 15h16M10 4v16" />
        </svg>
      );
    case "youtube":
      return (
        <svg {...fill}>
          <path d="M21.6 7.2a2.7 2.7 0 0 0-1.9-1.9C18 4.8 12 4.8 12 4.8s-6 0-7.7.5a2.7 2.7 0 0 0-1.9 1.9C2 8.9 2 12 2 12s0 3.1.4 4.8a2.7 2.7 0 0 0 1.9 1.9c1.7.5 7.7.5 7.7.5s6 0 7.7-.5a2.7 2.7 0 0 0 1.9-1.9c.4-1.7.4-4.8.4-4.8s0-3.1-.4-4.8ZM10 15.2V8.8L15.5 12 10 15.2Z" />
        </svg>
      );
    case "linear":
      return (
        <svg {...stroke}>
          <circle cx="12" cy="12" r="9" />
          <path d="M4.2 15.6 8.4 19.8M3.3 11.7l9 9M5.5 7.8l10.7 10.7" />
        </svg>
      );
    case "notion":
      return (
        <svg {...stroke}>
          <rect x="4" y="4" width="16" height="16" rx="2.5" />
          <path d="M9 16V8l6 8V8" />
        </svg>
      );
    case "slack":
      return (
        <svg {...stroke}>
          <path d="M9 4v16M15 4v16M4 9h16M4 15h16" />
        </svg>
      );
    case "discord":
      return (
        <svg {...stroke}>
          <path d="M8.5 17.5c-2.5-.5-4.5-1.5-5.5-3 .5-4 1.5-7 3.5-9 1.3-.6 2.5-.9 3.5-1l.7 1.4a10 10 0 0 1 2.6 0l.7-1.4c1 .1 2.2.4 3.5 1 2 2 3 5 3.5 9-1 1.5-3 2.5-5.5 3l-1.1-1.5a7 7 0 0 1-4.8 0l-1.1 1.5Z" />
          <circle cx="9.2" cy="11.8" r="1" fill="currentColor" />
          <circle cx="14.8" cy="11.8" r="1" fill="currentColor" />
        </svg>
      );
    case "figma":
      return (
        <svg {...stroke}>
          <path d="M9 3h3v6H9a3 3 0 1 1 0-6Zm3 0h3a3 3 0 1 1 0 6h-3V3Zm0 6h3a3 3 0 1 1 0 6h-3V9Zm-3 0h3v6H9a3 3 0 1 1 0-6Zm0 6h3v3a3 3 0 1 1-3-3Z" />
        </svg>
      );
    case "vercel":
      return (
        <svg {...fill}>
          <path d="M12 4 21 19.5H3L12 4Z" />
        </svg>
      );
    case "cloudflare":
      return (
        <svg {...stroke}>
          <path d="M6.5 18h11a3.5 3.5 0 0 0 .4-6.98A5.5 5.5 0 0 0 7.2 9.8 3.8 3.8 0 0 0 6.5 18Z" />
        </svg>
      );
    case "supabase":
      return (
        <svg {...fill}>
          <path d="M13.5 3 5 13.5h6.5L10.5 21 19 10.5h-6.5L13.5 3Z" />
        </svg>
      );
    case "stripe":
      return (
        <svg {...stroke}>
          <path d="M16.5 7.5c0-1.9-1.9-3-4.5-3s-4.5 1.1-4.5 3c0 4 9 2.5 9 7 0 2-2 3.2-4.7 3.2-2.7 0-4.8-1.2-4.8-3.2" />
        </svg>
      );
    case "x":
      return (
        <svg {...fill}>
          <path d="M17.6 4H20l-5.3 6.1L21 20h-4.9l-3.8-5.1L7.8 20H5.4l5.7-6.5L5 4h5l3.5 4.7L17.6 4Zm-.9 14.4h1.3L9.3 5.5H7.9l8.8 12.9Z" />
        </svg>
      );
    case "reddit":
      return (
        <svg {...stroke}>
          <circle cx="12" cy="14" r="6" />
          <path d="M12 8V5l4-1" />
          <circle cx="17" cy="4.2" r="1" fill="currentColor" />
          <circle cx="9.8" cy="13.5" r="0.8" fill="currentColor" />
          <circle cx="14.2" cy="13.5" r="0.8" fill="currentColor" />
        </svg>
      );
    case "linkedin":
      return (
        <svg {...stroke}>
          <rect x="4" y="4" width="16" height="16" rx="2.5" />
          <path d="M8 11v5M8 8v.1M12 16v-5m0 2a2.2 2.2 0 0 1 4 0v3" />
        </svg>
      );
    case "openai":
      return (
        <svg {...stroke}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 3v5M12 16v5M4.2 7.5l4.3 2.5M15.5 14l4.3 2.5M19.8 7.5 15.5 10M8.5 14l-4.3 2.5" />
        </svg>
      );
    case "claude":
      return (
        <svg {...stroke}>
          <path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9M3 12h18" />
        </svg>
      );
    case "jira":
      return (
        <svg {...stroke}>
          <path d="M12 3 21 12l-9 9-9-9 9-9Z" />
          <path d="m12 8 4 4-4 4-4-4 4-4Z" />
        </svg>
      );
    case "aws":
    case "amazon":
      return (
        <svg {...stroke}>
          <path d="M5 15.5c3.8 2.8 10.2 2.8 14 0M16.5 14.5l2.5 1-1 2.5M8 12l4-6 4 6M9.5 10h5" />
        </svg>
      );
    case "npm":
      return (
        <svg {...stroke}>
          <rect x="3" y="6" width="18" height="12" rx="1.5" />
          <path d="M7 15V9h4v6m4-6v6" />
        </svg>
      );
    case "hn":
      return (
        <svg {...stroke}>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="m8.5 8 3.5 5 3.5-5M12 13v4" />
        </svg>
      );
    case "dropbox":
      return (
        <svg {...stroke}>
          <path d="M7 4 3 7l5 3 4-3-5-3Zm10 0-5 3 4 3 5-3-4-3ZM3 13l5 3 4-3-4-3-5 3Zm18 0-5-3-4 3 4 3 5-3Zm-13 5 4 2.5L16 18" />
        </svg>
      );
    case "spotify":
      return (
        <svg {...stroke}>
          <circle cx="12" cy="12" r="9" />
          <path d="M7.5 10c3-.8 6.5-.5 9.2.9M8.3 13.2c2.5-.6 5.2-.3 7.5.8M9.2 16.2c1.8-.4 3.8-.2 5.4.6" />
        </svg>
      );
    case "twitch":
      return (
        <svg {...stroke}>
          <path d="M4 4h16v10l-4 4h-4l-3 3v-3H4V4Z" />
          <path d="M10 8v4M15 8v4" />
        </svg>
      );
    case "infisical":
      return (
        <svg {...stroke}>
          <path d="M12 3 4 7v5c0 4.8 3.4 8.2 8 9 4.6-.8 8-4.2 8-9V7l-8-4Z" />
          <circle cx="12" cy="11.5" r="2" />
          <path d="M12 13.5V16" />
        </svg>
      );
    case "apple":
      return (
        <svg {...fill}>
          <path d="M16.4 12.7c0-2 1.6-3 1.7-3.1-.9-1.4-2.4-1.6-2.9-1.6-1.2-.1-2.4.7-3 .7s-1.6-.7-2.6-.7c-1.3 0-2.6.8-3.3 2-1.4 2.5-.4 6.1 1 8.1.7 1 1.5 2.1 2.5 2 1 0 1.4-.6 2.6-.6 1.2 0 1.6.6 2.6.6 1.1 0 1.8-1 2.4-2 .8-1.1 1.1-2.2 1.1-2.3 0-.1-2.1-.8-2.1-3.1ZM14.3 6.5c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.5.6-1 1.6-.9 2.6 1 .1 2-.5 2.5-1.2Z" />
        </svg>
      );
    case "microsoft":
      return (
        <svg {...fill}>
          <rect x="3" y="3" width="8.2" height="8.2" rx="1" />
          <rect x="12.8" y="3" width="8.2" height="8.2" rx="1" opacity="0.82" />
          <rect x="3" y="12.8" width="8.2" height="8.2" rx="1" opacity="0.82" />
          <rect x="12.8" y="12.8" width="8.2" height="8.2" rx="1" opacity="0.65" />
        </svg>
      );
  }
}

/**
 * 2-tier privacy-preserving site brand icon:
 * 1. Curated local SVG brand registry (zero network calls, crisp theme-matched vectors).
 * 2. In Cloud mode, anonymized first-party `/api/favicon?host=` edge proxy (preserves `img-src 'self'`).
 * 3. Clean deterministic monogram fallback on error or in local offline mode.
 */
export const SiteFavicon = memo(function SiteFavicon({
  originOrHost,
  mode = "cloud",
  size = 16,
  className = "site-monogram",
}: SiteFaviconProps) {
  const host = extractCleanHost(originOrHost);
  const localBrand = findLocalBrand(host);
  const edgeLookupHost = !localBrand && mode === "cloud" ? resolveEdgeLookupHost(host) : null;
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [edgeLookupHost]);

  const monogram = (host[0] ?? "?").toUpperCase();

  return (
    <span className={className} aria-hidden="true">
      {localBrand ? (
        renderBrandSvg(localBrand, size)
      ) : edgeLookupHost && !imgFailed ? (
        <img
          src={`/api/favicon?host=${encodeURIComponent(edgeLookupHost)}`}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          className="site-favicon-img"
          onError={() => setImgFailed(true)}
        />
      ) : (
        monogram
      )}
    </span>
  );
});

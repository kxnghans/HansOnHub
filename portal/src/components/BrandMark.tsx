import { useId } from "react";
import { HANSONHUB_SHARD_PATHS } from "../utils/brand-mark-paths";

/**
 * Canonical 10-shard Winged-H + 16-tile spherical globe brand emblem matching
 * hansonhub-logo-dark.svg / hansonhub-logo-light.svg with sculpted satin bevels.
 */
export function BrandMark({ size = 28 }: { size?: number }) {
  const uid = useId().replace(/:/g, "");
  const tealId = `hh-bm-teal-${uid}`;
  const tealBevelId = `hh-bm-teal-b-${uid}`;
  const metalId = `hh-bm-metal-${uid}`;
  const metalBevelId = `hh-bm-metal-b-${uid}`;
  const globeId = `hh-bm-globe-${uid}`;
  const globeCoreId = `hh-bm-core-${uid}`;
  const globeClipId = `hh-bm-clip-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={tealId} x1="8%" y1="4%" x2="92%" y2="96%">
          <stop offset="0%" stopColor="var(--hh-mark-teal-hi)" />
          <stop offset="52%" stopColor="var(--hh-mark-teal-mid)" />
          <stop offset="100%" stopColor="var(--hh-mark-teal-lo)" />
        </linearGradient>
        <linearGradient id={tealBevelId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--hh-mark-teal-lo)" />
          <stop offset="100%" stopColor="var(--hh-mark-teal-bevel)" />
        </linearGradient>
        <linearGradient id={metalId} x1="8%" y1="4%" x2="92%" y2="96%">
          <stop offset="0%" stopColor="var(--hh-mark-metal-hi)" />
          <stop offset="54%" stopColor="var(--hh-mark-metal-mid)" />
          <stop offset="100%" stopColor="var(--hh-mark-metal-lo)" />
        </linearGradient>
        <linearGradient id={metalBevelId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--hh-mark-metal-lo)" />
          <stop offset="100%" stopColor="var(--hh-mark-metal-bevel)" />
        </linearGradient>
        <radialGradient id={globeId} cx="36%" cy="30%" r="72%">
          <stop offset="0%" stopColor="var(--hh-mark-globe-hi)" />
          <stop offset="55%" stopColor="var(--hh-mark-globe-mid)" />
          <stop offset="100%" stopColor="var(--hh-mark-globe-lo)" />
        </radialGradient>
        <radialGradient id={globeCoreId} cx="46%" cy="42%" r="58%">
          <stop offset="0%" stopColor="var(--hh-mark-globe-core)" stopOpacity="0.88" />
          <stop offset="100%" stopColor="var(--hh-mark-globe-lo)" stopOpacity="0.48" />
        </radialGradient>
        <clipPath id={globeClipId}>
          <circle cx="512" cy="512" r="118" />
        </clipPath>
      </defs>

      {HANSONHUB_SHARD_PATHS.map((shard, index) => (
        <g key={index}>
          <path
            d={shard.d}
            transform="translate(9 12)"
            fill={shard.kind === "teal" ? `url(#${tealBevelId})` : `url(#${metalBevelId})`}
          />
          <path
            d={shard.d}
            fill={shard.kind === "teal" ? `url(#${tealId})` : `url(#${metalId})`}
            stroke="var(--hh-mark-specular)"
            strokeOpacity="0.28"
            strokeWidth="4"
            strokeLinejoin="round"
          />
        </g>
      ))}

      <g>
        <circle cx="512" cy="512" r="106" fill={`url(#${globeCoreId})`} />
        <g clipPath={`url(#${globeClipId})`}>
          <circle cx="512" cy="512" r="118" fill={`url(#${globeId})`} />
          <g stroke="var(--hh-mark-globe-groove)" strokeWidth="14" strokeLinecap="round" fill="none">
            <line x1="388" y1="512" x2="636" y2="512" />
            <line x1="512" y1="388" x2="512" y2="636" />
            <path d="M396 456 Q512 476 628 456" />
            <path d="M396 568 Q512 548 628 568" />
            <path d="M458 396 Q436 512 458 628" />
            <path d="M566 396 Q588 512 566 628" />
          </g>
          <g stroke="var(--hh-mark-globe-core)" strokeOpacity="0.72" strokeWidth="6" strokeLinecap="round" fill="none">
            <line x1="388" y1="512" x2="636" y2="512" />
            <line x1="512" y1="388" x2="512" y2="636" />
            <path d="M396 456 Q512 476 628 456" />
            <path d="M396 568 Q512 548 628 568" />
            <path d="M458 396 Q436 512 458 628" />
            <path d="M566 396 Q588 512 566 628" />
          </g>
        </g>
        <circle
          cx="512"
          cy="512"
          r="116.5"
          fill="none"
          stroke="var(--hh-mark-specular)"
          strokeOpacity="0.28"
          strokeWidth="3"
        />
      </g>
    </svg>
  );
}

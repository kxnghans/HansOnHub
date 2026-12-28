import { useId, type Ref } from "react";
import { HANSONHUB_SHARD_PATHS } from "../utils/brand-mark-paths";

interface MarkMotion {
  shards: { current: Array<SVGGElement | null> };
  globe: Ref<SVGGElement>;
  left: Ref<SVGPathElement>;
  right: Ref<SVGPathElement>;
}

export function BrandMark({ size = 28, motion }: { size?: number; motion?: MarkMotion }) {
  const uid = useId().replace(/:/g, "");
  const tealGradId = `hh-ptr-teal-${uid}`;
  const tealBevelId = `hh-ptr-teal-b-${uid}`;
  const rimTealId = `hh-ptr-rim-teal-${uid}`;
  const contrastGradId = `hh-ptr-contrast-${uid}`;
  const contrastBevelId = `hh-ptr-contrast-b-${uid}`;
  const rimContrastId = `hh-ptr-rim-contrast-${uid}`;
  const sheenId = `hh-ptr-sheen-${uid}`;
  const globeFillId = `hh-ptr-globe-${uid}`;
  const globeDomeId = `hh-ptr-dome-${uid}`;
  const seamsId = `hh-seams-${uid}`;
  const maskId = `hh-tiles-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      className={motion && "ptr-emblem-svg"}
      viewBox="0 0 1024 1024"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={tealGradId} x1="8%" y1="4%" x2="92%" y2="96%">
          <stop offset="0%" stopColor="var(--hh-mark-teal-hi)" />
          <stop offset="48%" stopColor="var(--hh-mark-teal-mid)" />
          <stop offset="100%" stopColor="var(--hh-mark-teal-lo)" />
        </linearGradient>
        <linearGradient id={tealBevelId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--hh-mark-teal-lo)" />
          <stop offset="100%" stopColor="var(--hh-mark-teal-bevel)" />
        </linearGradient>
        <linearGradient id={rimTealId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--hh-mark-specular)" stopOpacity="0.67" />
          <stop offset="42%" stopColor="var(--hh-mark-teal-hi)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--hh-mark-teal-bevel)" stopOpacity="0.68" />
        </linearGradient>
        <linearGradient id={contrastGradId} x1="8%" y1="4%" x2="92%" y2="96%">
          <stop offset="0%" stopColor="var(--hh-mark-metal-hi)" />
          <stop offset="52%" stopColor="var(--hh-mark-metal-mid)" />
          <stop offset="100%" stopColor="var(--hh-mark-metal-lo)" />
        </linearGradient>
        <linearGradient id={contrastBevelId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--hh-mark-metal-lo)" />
          <stop offset="100%" stopColor="var(--hh-mark-metal-bevel)" />
        </linearGradient>
        <linearGradient id={rimContrastId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--hh-mark-specular)" stopOpacity="0.6" />
          <stop offset="48%" stopColor="var(--hh-mark-metal-mid)" stopOpacity="0.24" />
          <stop offset="100%" stopColor="var(--hh-mark-metal-bevel)" stopOpacity="0.72" />
        </linearGradient>
        <linearGradient id={sheenId} x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stopColor="var(--hh-mark-specular)" stopOpacity="0.25" />
          <stop offset="36%" stopColor="var(--hh-mark-specular)" stopOpacity="0" />
          <stop offset="56%" stopColor="var(--hh-mark-specular)" stopOpacity="0.07" />
          <stop offset="100%" stopColor="var(--hh-mark-cut)" stopOpacity="0.12" />
        </linearGradient>
        <radialGradient id={globeFillId} cx="36%" cy="30%" r="72%">
          <stop offset="0%" stopColor="var(--hh-mark-globe-hi)" />
          <stop offset="54%" stopColor="var(--hh-mark-globe-mid)" />
          <stop offset="100%" stopColor="var(--hh-mark-globe-lo)" />
        </radialGradient>
        <radialGradient id={globeDomeId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--hh-mark-specular)" stopOpacity="0.41" />
          <stop offset="65%" stopColor="var(--hh-mark-specular)" stopOpacity="0.06" />
          <stop offset="100%" stopColor="var(--hh-mark-specular)" stopOpacity="0" />
        </radialGradient>
        <g id={seamsId} fill="none">
          <path d="M388 512H636 M512 388V636" />
          <path d="M396 456 Q512 476 628 456 M396 568 Q512 548 628 568" />
          <path ref={motion?.left} data-meridian="left" d="M458 396 Q436 512 458 628" />
          <path ref={motion?.right} data-meridian="right" d="M566 396 Q588 512 566 628" />
        </g>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="394" y="394" width="236" height="236">
          <circle cx="512" cy="512" r="118" fill="var(--hh-mark-mask)" />
          <use href={`#${seamsId}`} stroke="var(--hh-mark-cut)" strokeWidth="10" />
        </mask>
      </defs>

      {HANSONHUB_SHARD_PATHS.map((shard, index) => (
        <g
          key={index}
          className={motion && "ptr-shard"}
          ref={
            motion
              ? (el) => {
                  motion.shards.current[index] = el;
                }
              : undefined
          }
        >
          <path
            d={shard.d}
            transform="translate(3 4)"
            fill={shard.kind === "teal" ? `url(#${tealBevelId})` : `url(#${contrastBevelId})`}
          />
          <path
            d={shard.d}
            fill={shard.kind === "teal" ? `url(#${tealGradId})` : `url(#${contrastGradId})`}
            stroke={shard.kind === "teal" ? `url(#${rimTealId})` : `url(#${rimContrastId})`}
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <path d={shard.d} fill={`url(#${sheenId})`} />
        </g>
      ))}

      <g ref={motion?.globe} className={motion && "ptr-globe-wrap"}>
        <circle cx="512" cy="512" r="111" fill="var(--hh-mark-globe-core)" opacity="var(--hh-mark-core-opacity)" />
        <g mask={`url(#${maskId})`}>
          <circle cx="512" cy="512" r="118" fill={`url(#${globeFillId})`} />
          <ellipse
            cx="476"
            cy="466"
            rx="65"
            ry="42"
            transform="rotate(-28 476 466)"
            fill={`url(#${globeDomeId})`}
          />
          {/* The mask cuts both rims from the same live seam geometry. */}
          <use
            href={`#${seamsId}`}
            transform="translate(-2 -2)"
            stroke="var(--hh-mark-globe-lo)"
            strokeWidth="12"
            opacity="0.58"
          />
          <use
            href={`#${seamsId}`}
            transform="translate(2 2)"
            stroke="var(--hh-mark-specular)"
            strokeWidth="11"
            opacity="0.42"
          />
          <circle cx="512" cy="512" r="116" stroke={`url(#${sheenId})`} strokeWidth="4" />
        </g>
      </g>
    </svg>
  );
}

import { useId, type Ref } from "react";
import { HANSONHUB_SHARD_PATHS } from "../utils/brand-mark-paths";
import { computeGlobeMeridianPaths } from "../utils/pull-to-refresh";

const meridians = computeGlobeMeridianPaths(0, 0);

// Upper-left quarter of the turnaround's front view. Project the two polar
// tiles toward the same pole and bow the latitude slightly at the equator.
const quarter = [
  "M422 436 Q449 403 491 396 Q465 408 452 445 Q451 448 448 447 L424 441 Q419 440 422 436Z",
  "M463 444 Q478 406 502 395 Q507 394 507 399 V446 Q507 450 503 450 Q483 450 466 448 Q461 448 463 444Z",
  "M395 501 Q397 475 411 452 Q413 449 417 450 L445 456 Q449 457 448 461 Q442 481 441 502 Q441 506 437 506 H399 Q394 506 395 501Z",
  "M451 502 Q453 480 459 461 Q460 457 464 458 Q483 460 503 460 Q507 460 507 464 V502 Q507 506 503 506 H455 Q451 506 451 502Z",
].join(" ");

interface MarkMotion {
  shards: { current: Array<SVGGElement | null> };
  backShards?: Ref<SVGGElement>;
  frontShards?: Ref<SVGGElement>;
  globe: Ref<SVGGElement>;
  left?: Ref<SVGPathElement>;
  right?: Ref<SVGPathElement>;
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
  const quarterId = `hh-quarter-${uid}`;
  const facetsId = `hh-facets-${uid}`;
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
        <radialGradient id={globeFillId} cx="36%" cy="31%" r="69%">
          <stop offset="0%" stopColor="var(--hh-mark-globe-hi)" />
          <stop offset="52%" stopColor="var(--hh-mark-globe-mid)" />
          <stop offset="93%" stopColor="var(--hh-mark-globe-lo)" />
          <stop offset="100%" stopColor="var(--hh-mark-globe-core)" />
        </radialGradient>
        <radialGradient id={globeDomeId}>
          <stop offset="0%" stopColor="var(--hh-mark-specular)" stopOpacity="0.78" />
          <stop offset="46%" stopColor="var(--hh-mark-specular)" stopOpacity="0.26" />
          <stop offset="100%" stopColor="var(--hh-mark-specular)" stopOpacity="0" />
        </radialGradient>
        <path id={quarterId} d={quarter} />
        <g id={facetsId}>
          <use href={`#${quarterId}`} />
          <use href={`#${quarterId}`} transform="translate(1024 0) scale(-1 1)" />
          <use href={`#${quarterId}`} transform="translate(0 1024) scale(1 -1)" />
          <use href={`#${quarterId}`} transform="translate(1024 1024) scale(-1 -1)" />
        </g>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="394" y="394" width="236" height="236">
          <use href={`#${facetsId}`} fill="var(--hh-mark-mask)" />
        </mask>
      </defs>

      <g ref={motion?.backShards}>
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
      </g>

      <g ref={motion?.globe} className={motion && "ptr-globe-wrap"}>
        <circle cx="512" cy="512" r="102" fill="var(--hh-mark-globe-core)" opacity="var(--hh-mark-core-opacity)" />
        <g stroke="var(--hh-mark-globe-lo)" strokeWidth="5" opacity="0.46">
          <path ref={motion?.left} data-meridian="left" d={meridians.left} />
          <path ref={motion?.right} data-meridian="right" d={meridians.right} />
        </g>
        {/* Keep the relief static. The whole sphere moves as one during refresh. */}
        <use href={`#${facetsId}`} transform="translate(0 4)" fill="var(--hh-mark-globe-lo)" />
        <g mask={`url(#${maskId})`}>
          <circle cx="512" cy="512" r="118" fill={`url(#${globeFillId})`} />
          <ellipse cx="482" cy="458" rx="49" ry="82" transform="rotate(30 482 458)" fill={`url(#${globeDomeId})`} />
          <use href={`#${facetsId}`} transform="translate(-2 -2)" stroke="var(--hh-mark-cut)" strokeWidth="5" opacity="0.22" />
          <use href={`#${facetsId}`} transform="translate(1.5 1.5)" stroke="var(--hh-mark-specular)" strokeWidth="3" opacity="0.56" />
          <circle cx="512" cy="512" r="116" stroke={`url(#${rimTealId})`} strokeWidth="4" />
        </g>
      </g>
      {motion && <g ref={motion.frontShards} className="ptr-shards-front" />}
    </svg>
  );
}

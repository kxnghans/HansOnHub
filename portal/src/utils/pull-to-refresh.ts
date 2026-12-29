/** Pure motion curves for the shared pull and sticky-header refresh stage. */
export type PullToRefreshPhase =
  | "idle"
  | "pulling"
  | "armed"
  | "refreshing"
  | "snap-lock"
  | "diamond-fold"
  | "returning";

export interface PullToRefreshConfig {
  /** Minimum downward finger travel before engaging pull-to-refresh. */
  deadzonePx: number;
  /** Visual pull distance required to arm and trigger a refresh on release. */
  thresholdPx: number;
  /** Asymptotic maximum visual pull distance under heavy drag. */
  maxPullPx: number;
  /** Exponential rubber-band resistance constant (higher = looser pull). */
  resistanceTau: number;
  /** Resting stage height while a refresh is actively running. */
  holdHeightPx: number;
  /** Smooth C2 entrance duration when triggered programmatically from a refresh button. */
  enterDurationMs: number;
  /** Minimum visible orbital refresh breath so fast local syncs feel intentional. */
  minRefreshMs: number;
  /** Brief poised hold after magnetic snap-lock before the diamond fold begins. */
  holdLockedMs: number;
  /** Duration of the articulated diamond fold and luminous Y-axis filament taper. */
  diamondFoldMs: number;
}

export const PTR_CONFIG: Readonly<PullToRefreshConfig> = {
  deadzonePx: 8,
  thresholdPx: 88,
  maxPullPx: 168,
  resistanceTau: 94,
  holdHeightPx: 152,
  enterDurationMs: 260,
  minRefreshMs: 560,
  holdLockedMs: 360,
  diamondFoldMs: 480,
};

export interface ShardSpec {
  cx: number;
  cy: number;
  ex: number;
  ey: number;
  erot: number;
  orbitAngle: number;
  orbitR: number;
  orbitTilt: number;
  stagger: number;
  /** Articulated inward diamond-fold target cradling the central globe. */
  foldX: number;
  foldY: number;
  foldRot: number;
  foldScaleX: number;
  foldScaleY: number;
}

// Share a hinge only when folded. During the break the ribs peel outward,
// the bridges lift off the globe, and the long panels take the high track.
function shard(x: -1 | 1, y: -1 | 1, part: "panel" | "rib" | "bridge"): ShardSpec {
  const rib = part === "rib";
  const bridge = part === "bridge";
  const orbitX = x * (rib ? 304 : bridge ? 238 : 216);
  const orbitY = y * (rib ? 166 : bridge ? 158 : 209);
  return {
    cx: 512 + x * 252, cy: 512 + y * 202,
    ex: x * (rib ? 162 : bridge ? 76 : 108),
    ey: y * (rib ? 34 : bridge ? 30 : 98),
    erot: x * y * (rib ? -5 : bridge ? 3 : 9),
    orbitAngle: Math.atan2(orbitY, orbitX),
    orbitR: Math.hypot(orbitX, orbitY),
    orbitTilt: x * y * (rib ? -9 : bridge ? 2 : 10),
    stagger: rib ? 0.14 : bridge ? 0 : 0.08,
    foldX: -x * 136, foldY: y * 24, foldRot: x * y * 36,
    foldScaleX: 0.62, foldScaleY: 0.96,
  };
}

// Indices follow HANSONHUB_SHARD_PATHS, including the two contrast bridges.
export const PTR_SHARDS: ReadonlyArray<ShardSpec> = [
  shard(-1, -1, "panel"), shard(1, -1, "panel"), shard(1, -1, "rib"),
  shard(-1, 1, "panel"), shard(-1, 1, "rib"), shard(1, 1, "panel"),
  shard(-1, -1, "rib"), shard(-1, -1, "bridge"),
  shard(1, 1, "rib"), shard(1, 1, "bridge"),
];

export interface SpringState {
  value: number;
  velocity: number;
}

export interface ShardPose {
  tx: number;
  ty: number;
  rotDeg: number;
  scaleX: number;
  scaleY: number;
  opacity: number;
  svgTransform: string;
}

export interface EmblemPose {
  opacity: number;
  translateYPx: number;
  scaleX: number;
  scaleY: number;
  globeScale: number;
  diamondFold: number;
  collapseT: number;
}

export interface BurstRay {
  angle: number;
  inner: number;
  len: number;
  speed: number;
  width: number;
}

export interface BurstSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
}

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Quintic C2-continuous easing (zero velocity and zero acceleration at both ends)
 * for silky stage open/close and articulated diamond-fold transitions.
 */
export function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Asymptotic exponential rubber-band mapping from raw finger travel (px)
 * to damped visual pull distance (px).
 */
export function computeRubberBandDistance(
  rawDy: number,
  config: Readonly<PullToRefreshConfig> = PTR_CONFIG,
): number {
  const effective = rawDy - config.deadzonePx;
  if (effective <= 0) return 0;
  return config.maxPullPx * (1 - Math.exp(-effective / config.resistanceTau));
}

/**
 * Semi-implicit Euler damped harmonic spring integrator with clamped dt
 * so backgrounded tabs or frame drops never destabilize the spring.
 */
export function stepDampedSpring(
  state: SpringState,
  target: number,
  dtSec: number,
  stiffness = 240,
  damping = 20,
  epsilon = 0.002,
): { state: SpringState; settled: boolean } {
  const dt = clamp(dtSec, 0.001, 1 / 30);
  const displacement = state.value - target;
  const accel = -stiffness * displacement - damping * state.velocity;
  const nextVel = state.velocity + accel * dt;
  const nextVal = state.value + nextVel * dt;

  if (Math.abs(nextVal - target) <= epsilon && Math.abs(nextVel) <= epsilon * 4) {
    return { state: { value: target, velocity: 0 }, settled: true };
  }
  return { state: { value: nextVal, velocity: nextVel }, settled: false };
}

/** Orbit the separated pieces in order so they can snap back without crossing. */
export function computeShardPose(
  shard: ShardSpec,
  fracture: number,
  orbitBlend: number,
  orbitSpin: number,
  diamondFold = 0,
): ShardPose {
  const fold = clamp(diamondFold, 0, 1);
  const f = clamp((fracture - shard.stagger * 0.35) / (1 - shard.stagger * 0.35), 0, 1.25);

  if (f <= 0.0005 && fold <= 0.0005) {
    return { tx: 0, ty: 0, rotDeg: 0, scaleX: 1, scaleY: 1, opacity: 1, svgTransform: "" };
  }

  const open = f * (1 - fold);
  const orbit = clamp(orbitBlend, 0, 1);
  const lift = Math.cos(orbitSpin - shard.orbitAngle);
  const radius = shard.orbitR + lift * 12;
  const dx = 512 - shard.cx;
  const dy = 512 - shard.cy;
  const x = open * lerp(shard.ex, dx + Math.cos(shard.orbitAngle) * radius, orbit)
    + shard.foldX * fold - dx;
  const y = open * lerp(shard.ey, dy + Math.sin(shard.orbitAngle) * radius, orbit)
    + shard.foldY * fold - dy;

  // Rotate after interpolation: a chord through the sphere would cut across
  // the central tiles when the operator lets go half way through a turn.
  const travel = open * orbit;
  const turn = Math.sin(orbitSpin) * 0.68 * travel;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const tx = dx + x * cos - y * sin;
  const ty = dy + x * sin + y * cos;
  const rotDeg = turn * 180 / Math.PI + shard.foldRot * fold
    + open * lerp(shard.erot, shard.orbitTilt + lift * 3, orbit);
  const inset = open * lerp(0.16, 0.34, orbit);
  const scaleX = lerp(1, shard.foldScaleX, fold) - inset;
  const scaleY = lerp(1, shard.foldScaleY, fold) - inset;
  const opacity = 1 - travel * (1 - lift) * 0.09;

  const svgTransform =
    `translate(${(shard.cx + tx).toFixed(1)} ${(shard.cy + ty).toFixed(1)}) ` +
    `rotate(${rotDeg.toFixed(2)}) ` +
    `scale(${scaleX.toFixed(3)} ${scaleY.toFixed(3)}) ` +
    `translate(${-shard.cx} ${-shard.cy})`;

  return { tx, ty, rotDeg, scaleX, scaleY, opacity, svgTransform };
}

/** Keep the stage and filament in phase after a short silhouette hold. */
export function diamondCollapseProgress(t: number): number {
  return smootherstep(0.52, 1, t);
}

/**
 * Computes whole-emblem transform, globe scale, and diamond-fold / Y-axis
 * collapse progression with C2 continuity across all lifecycle boundaries.
 */
export function computeEmblemPose(params: {
  phase: PullToRefreshPhase;
  stageHeightPx: number;
  fracture: number;
  waveTime: number;
  snapBurstT: number;
  foldT: number;
  orbitBlend?: number;
  enterT?: number;
  config?: Readonly<PullToRefreshConfig>;
}): EmblemPose {
  const config = params.config ?? PTR_CONFIG;
  const { phase, stageHeightPx, fracture, waveTime, snapBurstT, foldT } = params;
  const orbitBlend = clamp(params.orbitBlend ?? (phase === "refreshing" ? 1 : 0), 0, 1);
  const enterT = clamp(params.enterT ?? 1, 0, 1);

  if (phase === "idle" && stageHeightPx <= 0.5) {
    return {
      opacity: 0,
      translateYPx: -14,
      scaleX: 0.64,
      scaleY: 0.72,
      globeScale: 0.88,
      diamondFold: 1,
      collapseT: 0,
    };
  }

  if (phase === "diamond-fold") {
    const t = clamp(foldT, 0, 1);
    // 0.00 -> 0.46: C2 smooth articulation into the faceted vertical diamond cradling the globe.
    // 0.46 -> 0.52: Brief poised diamond hold so the silhouette reads cleanly.
    // 0.52 -> 1.00: C2 smooth elongation and taper into the luminous Y-axis collapse filament.
    const diamondFold = smootherstep(0.0, 0.46, t);
    const collapseT = diamondCollapseProgress(t);

    const baseX = lerp(0.96, 0.92, diamondFold);
    const baseY = lerp(0.96, 1.06, diamondFold);
    const elongate = Math.sin(collapseT * Math.PI) * 0.12;
    const sx = Math.max(0.012, baseX * (1 - Math.pow(collapseT, 1.3) * 0.988));
    const sy = Math.max(0.015, (baseY + elongate) * (1 - smootherstep(0.42, 1.0, collapseT) * 0.985));

    return {
      opacity: clamp(1 - smootherstep(0.48, 1.0, collapseT), 0, 1),
      translateYPx: -10 * smootherstep(0.0, 1.0, collapseT),
      scaleX: sx,
      scaleY: sy,
      globeScale: lerp(1.0, 0.96, diamondFold),
      diamondFold,
      collapseT,
    };
  }

  const pNorm = clamp(stageHeightPx / config.thresholdPx, 0, 1);

  if (phase === "pulling" || phase === "returning") {
    // Reverse this same motion when a pull is cancelled.
    const smoothP = smootherstep(0, 1, pNorm);
    const unfold = smootherstep(0.14, 0.82, pNorm);
    const diamondFold = 1 - unfold;
    const elasticStretch = Math.sin(smoothP * Math.PI) * 0.11;
    const baseScale = lerp(0.64, 0.96, smoothP);

    return {
      opacity: smootherstep(0, 0.52, pNorm),
      translateYPx: (1 - smoothP) * -14,
      scaleX: baseScale * (1 - elasticStretch * 0.38),
      scaleY: baseScale * (1 + elasticStretch),
      globeScale: lerp(0.88, 1.0, smoothP) + 0.14 * clamp(fracture, 0, 1.15),
      diamondFold,
      collapseT: 0,
    };
  }

  const orbitGlobe = 1.16 + Math.sin(waveTime * 4.4) * 0.025;

  if (phase === "refreshing") {
    const scaleProgress = smootherstep(0.0, 0.68, enterT);
    const baseScale = lerp(0.66, 0.96, scaleProgress);
    const enterStretch = enterT < 1 ? Math.sin(scaleProgress * Math.PI) * 0.06 : 0;
    const baseGlobe = lerp(0.88, 1 + 0.14 * clamp(fracture, 0, 1.15), smootherstep(0.0, 0.58, enterT));

    return {
      opacity: smootherstep(0.0, 0.42, enterT),
      translateYPx: (1 - smootherstep(0.0, 0.72, enterT)) * -16,
      scaleX: baseScale * (1 - enterStretch * 0.4),
      scaleY: baseScale * (1 + enterStretch),
      globeScale: lerp(baseGlobe, orbitGlobe, orbitBlend),
      diamondFold: 1 - smootherstep(0.06, 0.56, enterT),
      collapseT: 0,
    };
  }

  if (phase === "snap-lock") {
    const pulse = Math.sin(smootherstep(0.24, 0.88, snapBurstT) * Math.PI);
    const snapScale = 0.96 + pulse * 0.045;
    return {
      opacity: 1,
      translateYPx: 0,
      scaleX: snapScale,
      scaleY: snapScale,
      globeScale: lerp(1.0, orbitGlobe, orbitBlend) + pulse * 0.055,
      diamondFold: 0,
      collapseT: 0,
    };
  }

  // Armed (poised at or past pull threshold, ready for release into orbit)
  return {
    opacity: 1,
    translateYPx: 0,
    scaleX: 0.96,
    scaleY: 0.96,
    globeScale: lerp(1.0 + 0.14 * clamp(fracture, 0, 1.15), orbitGlobe, orbitBlend),
    diamondFold: 0,
    collapseT: 0,
  };
}

/** Projected channels beneath the tiles. BrandMark uses the neutral pose. */
export function computeGlobeMeridianPaths(orbitSpin: number, orbitBlend: number): {
  left: string;
  right: string;
} {
  const shift = Math.sin(orbitSpin) * 12 * clamp(orbitBlend, 0, 1);
  const channel = (side: number) => {
    const x = 512 + side * 12;
    const control = (512 + side * 84 + shift).toFixed(1);
    return `M${x} 398 C${control} 427 ${control} 597 ${x} 626`;
  };
  return { left: channel(-1), right: channel(1) };
}

/**
 * Deterministic radial burst ray & micro-spark generator for magnetic snap-lock impact.
 */
export function createSnapBurstGeometry(seed = 1): {
  rays: BurstRay[];
  sparks: BurstSpark[];
} {
  let s = seed >>> 0 || 1;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };

  const rays: BurstRay[] = [];
  for (let i = 0; i < 40; i += 1) {
    const angle = (i / 40) * Math.PI * 2 + (rand() - 0.5) * 0.12;
    rays.push({
      angle,
      inner: 14 + rand() * 14,
      len: 28 + rand() * 58,
      speed: 92 + rand() * 105,
      width: 0.9 + rand() * 1.4,
    });
  }

  const sparks: BurstSpark[] = [];
  for (let i = 0; i < 32; i += 1) {
    const angle = rand() * Math.PI * 2;
    const spd = 48 + rand() * 124;
    sparks.push({
      x: Math.cos(angle) * (12 + rand() * 16),
      y: Math.sin(angle) * (12 + rand() * 16),
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd,
      r: 0.9 + rand() * 1.5,
    });
  }

  return { rays, sparks };
}

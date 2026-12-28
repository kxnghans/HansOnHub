/**
 * Pure TypeScript kinematics, C2 quintic easing, damped harmonic spring physics,
 * and 10-shard orbital / diamond-fold math for the HansOnHub Control Portal
 * pull-to-refresh and header refresh stage.
 *
 * Built on the v3 Omni-Fluid baseline (split 3D orbital tracks, inner-first
 * staggered fracture, magnetic snap-lock burst) refined with an articulated
 * diamond-fold entrance and exit into the luminous Y-axis collapse filament.
 *
 * Zero DOM or React dependencies so all motion curves, spring convergence,
 * and phase geometry are deterministic and unit-tested.
 */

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
  enterDurationMs: 360,
  minRefreshMs: 780,
  holdLockedMs: 320,
  diamondFoldMs: 680,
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

/**
 * Centroids, radial fracture vectors, elliptical 3D orbital tracks,
 * inner-first micro-stagger offsets, and sleek diamond-fold targets
 * for the 10 modular HansOnHub Winged-H shards.
 */
export const PTR_SHARDS: ReadonlyArray<ShardSpec> = [
  // 0: Top-left outer teal wing — swings into the upper-left `/` diamond apex
  { cx: 235, cy: 250, ex: -152, ey: -118, erot: -24, orbitAngle: -2.35, orbitR: 328, orbitTilt: -20, stagger: 0.10, foldX: 174, foldY: 14, foldRot: 36, foldScaleX: 0.46, foldScaleY: 0.96 },
  // 1: Top-right main teal wing — mirrors top-left into the upper-right `\` diamond apex
  { cx: 760, cy: 310, ex:  160, ey: -108, erot:  22, orbitAngle: -0.78, orbitR: 340, orbitTilt:  18, stagger: 0.08, foldX: -162, foldY: 4, foldRot: -36, foldScaleX: 0.48, foldScaleY: 0.96 },
  // 2: Top-right outer teal rib — upper-right diamond waist facet `\`
  { cx: 814, cy: 365, ex:  192, ey:  -32, erot:  16, orbitAngle: -0.18, orbitR: 368, orbitTilt:  26, stagger: 0.14, foldX: -136, foldY: -4, foldRot: -26, foldScaleX: 0.72, foldScaleY: 0.98 },
  // 3: Bottom-left main teal wing — mirrors top-right into the lower-left `\` diamond apex
  { cx: 255, cy: 715, ex: -160, ey:  112, erot: -22, orbitAngle:  2.36, orbitR: 340, orbitTilt: -18, stagger: 0.08, foldX: 162, foldY: -4, foldRot: -36, foldScaleX: 0.48, foldScaleY: 0.96 },
  // 4: Bottom-left outer teal rib — lower-left diamond waist facet `\`
  { cx: 210, cy: 660, ex: -192, ey:   36, erot: -16, orbitAngle:  2.96, orbitR: 368, orbitTilt: -26, stagger: 0.14, foldX: 136, foldY: 4, foldRot: -26, foldScaleX: 0.72, foldScaleY: 0.98 },
  // 5: Bottom-right outer teal wing — mirrors top-left into the lower-right `/` diamond apex
  { cx: 785, cy: 765, ex:  152, ey:  118, erot:  24, orbitAngle:  0.79, orbitR: 328, orbitTilt:  20, stagger: 0.10, foldX: -174, foldY: -14, foldRot: 36, foldScaleX: 0.46, foldScaleY: 0.96 },
  // 6: Top-left outer contrast rib — upper-left silver diamond waist facet `/`
  { cx: 210, cy: 365, ex: -124, ey:  -52, erot: -32, orbitAngle: -2.75, orbitR: 270, orbitTilt: -32, stagger: 0.03, foldX: 136, foldY: -4, foldRot: 26, foldScaleX: 0.72, foldScaleY: 0.98 },
  // 7: Top-left inner contrast bridge — tucks cleanly along upper-left globe collar
  { cx: 325, cy: 445, ex:  -84, ey:  -88, erot: -28, orbitAngle: -1.65, orbitR: 235, orbitTilt: -16, stagger: 0.00, foldX: 46, foldY: -18, foldRot: 26, foldScaleX: 0.54, foldScaleY: 0.88 },
  // 8: Bottom-right outer contrast rib — lower-right silver diamond waist facet `/`
  { cx: 814, cy: 660, ex:  124, ey:   52, erot:  32, orbitAngle:  0.39, orbitR: 270, orbitTilt:  32, stagger: 0.03, foldX: -136, foldY: 4, foldRot: 26, foldScaleX: 0.72, foldScaleY: 0.98 },
  // 9: Bottom-right inner contrast bridge — tucks cleanly along lower-right globe collar
  { cx: 695, cy: 580, ex:   84, ey:   88, erot:  28, orbitAngle:  1.49, orbitR: 235, orbitTilt:  16, stagger: 0.00, foldX: -46, foldY: 18, foldRot: 26, foldScaleX: 0.54, foldScaleY: 0.88 },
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

/**
 * Computes an individual shard's SVG transform across locked Winged-H,
 * radial pull fracture, 3D orbital swirl, and articulated vertical diamond fold.
 */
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

  let tx = 0;
  let ty = 0;
  let rotDeg = 0;
  let scaleX = 1;
  let scaleY = 1;
  let opacity = 1;

  if (f > 0.0005) {
    const radX = shard.ex * f;
    const radY = shard.ey * f;
    const radRot = shard.erot * f;

    const angle = shard.orbitAngle + orbitSpin * 0.96;
    const targetOx = 512 + Math.cos(angle) * shard.orbitR;
    const targetOy = 512 + Math.sin(angle) * (shard.orbitR * 0.54);
    const orbX = (targetOx - shard.cx) * f;
    const orbY = (targetOy - shard.cy) * f;
    const depthZ = Math.sin(angle);

    scaleX = 1 + (depthZ * 0.16 - 0.05) * orbitBlend * f;
    scaleY = 1 + (depthZ * 0.12 - 0.03) * orbitBlend * f;
    tx = lerp(radX, orbX, orbitBlend);
    ty = lerp(radY, orbY, orbitBlend);
    rotDeg = lerp(radRot, shard.orbitTilt * Math.cos(angle) * f, orbitBlend);
    opacity = lerp(1, 0.58 + (depthZ + 1) * 0.21, orbitBlend * f);
  }

  if (fold > 0.0005) {
    // The pose already supplies quintic progress. Easing twice causes a sudden flip.
    const eased = fold;
    tx = lerp(tx, shard.foldX, eased);
    ty = lerp(ty, shard.foldY, eased);
    rotDeg = lerp(rotDeg, shard.foldRot, eased);
    scaleX = lerp(scaleX, shard.foldScaleX, eased);
    scaleY = lerp(scaleY, shard.foldScaleY, eased);
    opacity = lerp(opacity, 1, eased);
  }

  const svgTransform =
    `translate(${tx.toFixed(1)} ${ty.toFixed(1)}) ` +
    `rotate(${rotDeg.toFixed(1)} ${shard.cx} ${shard.cy}) ` +
    `translate(${shard.cx} ${shard.cy}) ` +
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
    const elongate = Math.sin(collapseT * Math.PI) * 0.24;
    const sx = Math.max(0.012, baseX * (1 - Math.pow(collapseT, 1.3) * 0.988));
    const sy = Math.max(0.015, (baseY + elongate) * (1 - smootherstep(0.42, 1.0, collapseT) * 0.985));

    return {
      opacity: clamp(1 - smootherstep(0.48, 1.0, collapseT), 0, 1),
      translateYPx: -28 * smootherstep(0.0, 1.0, collapseT),
      scaleX: sx,
      scaleY: sy,
      globeScale: lerp(1.0, 0.96, diamondFold),
      diamondFold,
      collapseT,
    };
  }

  const pNorm = clamp(stageHeightPx / config.thresholdPx, 0, 1);

  if (phase === "pulling" || phase === "returning") {
    // Emerges sleek & vertically poised from the folded diamond silhouette (Antigravity elastic pull),
    // unfolding with C2 ease into the full Winged-H as pull builds toward threshold.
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

  const orbitGlobe = 1.15 + Math.sin(waveTime * 4.4) * 0.055;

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
    const pulse = Math.sin(smootherstep(0, 1, clamp(snapBurstT * 1.65, 0, 1)) * Math.PI);
    const snapScale = 0.96 + pulse * 0.085;
    return {
      opacity: 1,
      translateYPx: 0,
      scaleX: snapScale,
      scaleY: snapScale,
      globeScale: lerp(1.0, orbitGlobe, orbitBlend) + pulse * 0.13,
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

/**
 * Computes animated meridian curves for the central 16-tile spherical globe
 * so it reads as a rotating 3D sphere during orbital refresh.
 */
export function computeGlobeMeridianPaths(orbitSpin: number, orbitBlend: number): {
  left: string;
  right: string;
} {
  // The mask and both chamfer rims follow these same two live paths.
  const shift = Math.sin(orbitSpin * 1.1) * 14 * clamp(orbitBlend, 0, 1);
  return {
    left: `M458 396 Q${(436 + shift).toFixed(1)} 512 458 628`,
    right: `M566 396 Q${(588 + shift).toFixed(1)} 512 566 628`,
  };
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

/**
 * Physics and choreography math for the Antigravity-inspired HansOnHub
 * Control Portal pull-to-refresh gesture.
 *
 * Pure TypeScript (zero DOM/React dependencies) so spring convergence,
 * rubber-band resistance, and phase transitions are deterministic and unit-tested.
 */

export type PullToRefreshPhase =
  | "idle"
  | "pulling"
  | "armed"
  | "snapping"
  | "refreshing"
  | "completing";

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
  /** Minimum visible refresh breath so fast local 127.0.0.1 syncs never flicker. */
  minRefreshMs: number;
  /** Duration of the completion glow and upward lift-off exit. */
  completeDurationMs: number;
}

export const PTR_CONFIG: Readonly<PullToRefreshConfig> = {
  deadzonePx: 10,
  thresholdPx: 68,
  maxPullPx: 124,
  resistanceTau: 78,
  holdHeightPx: 62,
  minRefreshMs: 560,
  completeDurationMs: 420,
};

export interface SpringState {
  value: number;
  velocity: number;
}

export interface PullVisualFrame {
  /** Normalized progress [0, 1] toward armed threshold. */
  progress: number;
  /** Excess tension [0, 1] beyond the armed threshold. */
  overpull: number;
  /** Stage height in pixels for the pull-to-refresh reveal slot. */
  stageHeightPx: number;
  /** Vertical translation applied to content while active. */
  contentOffsetPx: number;
  /** Overall opacity of the brand emblem [0, 1]. */
  markOpacity: number;
  /** Vertical offset of the emblem inside the stage (negative = lift-off). */
  markTranslateYPx: number;
  /** Horizontal scale of the emblem (narrows under stretch, widens on squash). */
  markScaleX: number;
  /** Vertical scale of the emblem (stretches elastically during pull). */
  markScaleY: number;
  /** Horizontal outward drift of the modular left/right H-wings in SVG units. */
  wingSpreadUnits: number;
  /** Scale of the central 16-tile spherical globe. */
  globeScale: number;
  /** Opacity of the radial teal glow behind the central globe. */
  globeGlowOpacity: number;
  /** Opacity of the orbital ring arc around the globe. */
  orbitOpacity: number;
  /** SVG quadratic Bezier path for the Antigravity elastic horizon curve. */
  horizonPath: string;
  /** Opacity of the elastic horizon curve. */
  horizonOpacity: number;
}

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Asymptotic exponential rubber-band mapping from raw finger travel (px)
 * to damped visual pull distance (px). Smoothly resists over-pulling without
 * a hard linear wall.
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
 * Semi-implicit Euler damped harmonic spring step.
 * Clamps dt to 1/30s so backgrounded tabs or frame drops never destabilize the spring.
 */
export function stepDampedSpring(
  state: SpringState,
  target: number,
  dtSec: number,
  stiffness = 260,
  damping = 20,
  epsilon = 0.002,
): { state: SpringState; settled: boolean } {
  const dt = clamp(dtSec, 0.001, 1 / 30);
  const displacement = state.value - target;
  const accel = -stiffness * displacement - damping * state.velocity;
  const nextVelocity = state.velocity + accel * dt;
  const nextValue = state.value + nextVelocity * dt;

  if (Math.abs(nextValue - target) < epsilon && Math.abs(nextVelocity) < epsilon * 20) {
    return {
      state: { value: target, velocity: 0 },
      settled: true,
    };
  }

  return {
    state: { value: nextValue, velocity: nextVelocity },
    settled: false,
  };
}

/**
 * Computes all GPU-friendly transform, SVG geometry, and opacity parameters
 * for a single animation frame across all 6 lifecycle phases.
 */
export function computePullVisuals(params: {
  pullPx: number;
  phase: PullToRefreshPhase;
  /** Spring-driven squash/stretch impulse around 0 (+ = tall stretch, - = wide squash). */
  stretchImpulse?: number;
  /** Normalized progress [0, 1] through the completing exit animation. */
  completeProgress?: number;
  config?: Readonly<PullToRefreshConfig>;
}): PullVisualFrame {
  const config = params.config ?? PTR_CONFIG;
  const pullPx = Math.max(0, params.pullPx);
  const phase = params.phase;
  const stretchImpulse = params.stretchImpulse ?? 0;
  const completeProgress = clamp(params.completeProgress ?? 0, 0, 1);

  if (phase === "idle" && pullPx <= 0.1) {
    return {
      progress: 0,
      overpull: 0,
      stageHeightPx: 0,
      contentOffsetPx: 0,
      markOpacity: 0,
      markTranslateYPx: -14,
      markScaleX: 0.86,
      markScaleY: 0.86,
      wingSpreadUnits: 0,
      globeScale: 0.72,
      globeGlowOpacity: 0,
      orbitOpacity: 0,
      horizonPath: "M 0 44 Q 180 44 360 44",
      horizonOpacity: 0,
    };
  }

  const progress = clamp(pullPx / config.thresholdPx, 0, 1);
  const overpull = clamp(
    (pullPx - config.thresholdPx) / Math.max(1, config.maxPullPx - config.thresholdPx),
    0,
    1,
  );

  const easeOut = 1 - Math.pow(1 - progress, 3);
  const exitEase = Math.pow(completeProgress, 2.2);

  const pullTension =
    phase === "pulling" || phase === "armed"
      ? Math.pow(progress, 1.35) * 0.24 + overpull * 0.18
      : 0;

  const combinedStretch = pullTension + stretchImpulse;
  const markScaleY =
    phase === "completing"
      ? 1 - exitEase * 0.14
      : clamp(1 + combinedStretch, 0.76, 1.42);
  const markScaleX =
    phase === "completing"
      ? 1 - exitEase * 0.14
      : clamp(1 - combinedStretch * 0.42, 0.8, 1.22);

  let wingSpreadUnits = 0;
  if (phase === "pulling" || phase === "armed") {
    wingSpreadUnits = 16 * easeOut + 18 * overpull;
  } else if (phase === "snapping" || phase === "refreshing") {
    wingSpreadUnits = 12;
  } else if (phase === "completing") {
    wingSpreadUnits = 12 * (1 - clamp(completeProgress * 1.8, 0, 1));
  }

  const globeScale =
    phase === "completing"
      ? 1 + Math.sin(completeProgress * Math.PI) * 0.08
      : 0.74 + 0.26 * easeOut;

  let globeGlowOpacity = 0;
  if (phase === "pulling") {
    globeGlowOpacity = 0.22 * progress;
  } else if (phase === "armed") {
    globeGlowOpacity = 0.52 + 0.18 * overpull;
  } else if (phase === "snapping" || phase === "refreshing") {
    globeGlowOpacity = 0.65;
  } else if (phase === "completing") {
    globeGlowOpacity = Math.sin(clamp(completeProgress * 1.25, 0, 1) * Math.PI) * 0.95;
  }

  const orbitOpacity =
    phase === "refreshing"
      ? 1
      : phase === "snapping"
        ? 0.85
        : phase === "armed"
          ? 0.55 + 0.35 * overpull
          : phase === "completing"
            ? Math.max(0, 1 - completeProgress * 2.4)
            : 0;

  const archStrength =
    phase === "pulling" || phase === "armed"
      ? 24 * easeOut + 14 * overpull
      : phase === "snapping"
        ? Math.max(0, 10 * (pullPx / config.holdHeightPx) + stretchImpulse * 28)
        : 0;
  const apexY = Number((44 - archStrength).toFixed(2));
  const horizonPath = `M 0 44 Q 180 ${apexY} 360 44`;

  const horizonOpacity =
    phase === "pulling"
      ? clamp(progress * 0.85, 0, 0.85)
      : phase === "armed"
        ? 0.95
        : phase === "snapping"
          ? clamp((pullPx / config.holdHeightPx) * 0.4, 0, 0.4)
          : 0;

  const markOpacity =
    phase === "completing"
      ? clamp(1 - exitEase, 0, 1)
      : clamp(progress * 1.25, 0, 1);

  const markTranslateYPx =
    phase === "completing"
      ? -18 * exitEase
      : phase === "pulling" || phase === "armed"
        ? (1 - easeOut) * -10 + overpull * 4
        : 0;

  const stageHeightPx =
    phase === "completing" ? pullPx * (1 - exitEase) : pullPx;

  return {
    progress,
    overpull,
    stageHeightPx,
    contentOffsetPx: stageHeightPx,
    markOpacity,
    markTranslateYPx,
    markScaleX,
    markScaleY,
    wingSpreadUnits,
    globeScale,
    globeGlowOpacity,
    orbitOpacity,
    horizonPath,
    horizonOpacity,
  };
}

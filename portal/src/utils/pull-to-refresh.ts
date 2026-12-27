/**
 * Pure TypeScript kinematics, damped harmonic spring physics, and 10-shard
 * orbital / Y-axis collapse math for the HansOnHub Control Portal pull-to-refresh.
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
  | "y-collapse"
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
  /** Minimum visible orbital refresh breath so fast local 127.0.0.1 syncs feel intentional. */
  minRefreshMs: number;
  /** Brief poised hold after magnetic snap-lock before the Y-axis collapse begins. */
  holdLockedMs: number;
  /** Duration of the clean Y-axis horizontal fold and vertical filament taper. */
  yCollapseMs: number;
}

export const PTR_CONFIG: Readonly<PullToRefreshConfig> = {
  deadzonePx: 8,
  thresholdPx: 88,
  maxPullPx: 168,
  resistanceTau: 94,
  holdHeightPx: 152,
  minRefreshMs: 780,
  holdLockedMs: 360,
  yCollapseMs: 440,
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
}

/**
 * Centroids, radial fracture vectors, elliptical 3D orbital tracks, and
 * inner-first micro-stagger offsets for the 10 modular HansOnHub H-shards.
 */
export const PTR_SHARDS: ReadonlyArray<ShardSpec> = [
  { cx: 235, cy: 250, ex: -152, ey: -118, erot: -24, orbitAngle: -2.35, orbitR: 328, orbitTilt: -20, stagger: 0.10 },
  { cx: 760, cy: 310, ex:  160, ey: -108, erot:  22, orbitAngle: -0.78, orbitR: 340, orbitTilt:  18, stagger: 0.08 },
  { cx: 814, cy: 365, ex:  192, ey:  -32, erot:  16, orbitAngle: -0.18, orbitR: 368, orbitTilt:  26, stagger: 0.14 },
  { cx: 255, cy: 715, ex: -160, ey:  112, erot: -22, orbitAngle:  2.36, orbitR: 340, orbitTilt: -18, stagger: 0.08 },
  { cx: 210, cy: 660, ex: -192, ey:   36, erot: -16, orbitAngle:  2.96, orbitR: 368, orbitTilt: -26, stagger: 0.14 },
  { cx: 785, cy: 765, ex:  152, ey:  118, erot:  24, orbitAngle:  0.79, orbitR: 328, orbitTilt:  20, stagger: 0.10 },
  { cx: 210, cy: 365, ex: -124, ey:  -52, erot: -32, orbitAngle: -2.75, orbitR: 270, orbitTilt: -32, stagger: 0.03 },
  { cx: 325, cy: 445, ex:  -84, ey:  -88, erot: -28, orbitAngle: -1.65, orbitR: 235, orbitTilt: -16, stagger: 0.00 },
  { cx: 814, cy: 660, ex:  124, ey:   52, erot:  32, orbitAngle:  0.39, orbitR: 270, orbitTilt:  32, stagger: 0.03 },
  { cx: 695, cy: 580, ex:   84, ey:   88, erot:  28, orbitAngle:  1.49, orbitR: 235, orbitTilt:  16, stagger: 0.00 },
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
 * Computes an individual modular H-shard's 3D-banked SVG transform blending
 * radial pull fracture into an elliptical orbital swirl around the 16-tile globe.
 */
export function computeShardPose(
  shard: ShardSpec,
  fracture: number,
  orbitBlend: number,
  orbitSpin: number,
): ShardPose {
  const f = clamp((fracture - shard.stagger * 0.35) / (1 - shard.stagger * 0.35), 0, 1.25);
  if (f <= 0.0005) {
    return { tx: 0, ty: 0, rotDeg: 0, scaleX: 1, scaleY: 1, opacity: 1, svgTransform: "" };
  }

  const radX = shard.ex * f;
  const radY = shard.ey * f;
  const radRot = shard.erot * f;

  const angle = shard.orbitAngle + orbitSpin * 0.96;
  const targetOx = 512 + Math.cos(angle) * shard.orbitR;
  const targetOy = 512 + Math.sin(angle) * (shard.orbitR * 0.54);
  const orbX = (targetOx - shard.cx) * f;
  const orbY = (targetOy - shard.cy) * f;
  const depthZ = Math.sin(angle);
  const scaleX = 1 + (depthZ * 0.16 - 0.05) * orbitBlend * f;
  const scaleY = 1 + (depthZ * 0.12 - 0.03) * orbitBlend * f;
  const orbRot = shard.orbitTilt * Math.cos(angle) * f;

  const tx = lerp(radX, orbX, orbitBlend);
  const ty = lerp(radY, orbY, orbitBlend);
  const rotDeg = lerp(radRot, orbRot, orbitBlend);
  const opacity = lerp(1, 0.58 + (depthZ + 1) * 0.21, orbitBlend * f);

  const svgTransform = `translate(${tx.toFixed(1)} ${ty.toFixed(1)}) rotate(${rotDeg.toFixed(1)} ${shard.cx} ${shard.cy}) translate(${shard.cx} ${shard.cy}) scale(${scaleX.toFixed(3)} ${scaleY.toFixed(3)}) translate(${-shard.cx} ${-shard.cy})`;

  return { tx, ty, rotDeg, scaleX, scaleY, opacity, svgTransform };
}

/**
 * Computes whole-emblem transform and globe scale across all lifecycle phases,
 * including the clean horizontal Y-axis collapse exit.
 */
export function computeEmblemPose(params: {
  phase: PullToRefreshPhase;
  stageHeightPx: number;
  fracture: number;
  waveTime: number;
  snapBurstT: number;
  collapseT: number;
  config?: Readonly<PullToRefreshConfig>;
}): EmblemPose {
  const config = params.config ?? PTR_CONFIG;
  const { phase, stageHeightPx, fracture, waveTime, snapBurstT, collapseT } = params;

  if (phase === "idle" && stageHeightPx <= 0.5) {
    return { opacity: 0, translateYPx: -14, scaleX: 0.64, scaleY: 0.64, globeScale: 0.86 };
  }

  if (phase === "y-collapse") {
    const t = clamp(collapseT, 0, 1);
    const easeIn = Math.pow(t, 2.35);
    const scaleX = Math.max(0.012, 1 - Math.pow(t, 1.6) * 0.988);
    const scaleY =
      t < 0.52
        ? 0.96 + Math.sin((t / 0.52) * Math.PI * 0.5) * 0.24
        : Math.max(0.015, 1.2 * (1 - Math.pow((t - 0.52) / 0.48, 1.85)));
    return {
      opacity: clamp(1 - Math.pow(t, 2.7), 0, 1),
      translateYPx: -30 * easeIn,
      scaleX,
      scaleY,
      globeScale: 1,
    };
  }

  const p = clamp(stageHeightPx / config.thresholdPx, 0, 1.35);
  const punchScale =
    phase === "snap-lock"
      ? 0.96 + Math.sin(clamp(snapBurstT * 1.9, 0, 1) * Math.PI) * 0.09
      : 0.64 + 0.34 * clamp(p, 0, 1);

  const globeScale =
    phase === "refreshing"
      ? 1.15 + Math.sin(waveTime * 4.4) * 0.055
      : phase === "snap-lock"
        ? 1.0 + Math.sin(clamp(snapBurstT * 2.1, 0, 1) * Math.PI) * 0.14
        : 0.86 + 0.24 * clamp(fracture, 0, 1.15);

  return {
    opacity: clamp(p * 1.35, 0, 1),
    translateYPx: (1 - clamp(p, 0, 1)) * -14,
    scaleX: punchScale,
    scaleY: punchScale,
    globeScale,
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

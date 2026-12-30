import { useEffect, useRef, useState, type CSSProperties } from "react";
import { BrandMark } from "./BrandMark";
import { portalHaptic } from "../utils/haptics";
import {
  PTR_CONFIG,
  PTR_SHARDS,
  clamp,
  computeEmblemPose,
  computeGlobeMeridianPaths,
  computeRubberBandDistance,
  computeShardPose,
  createSnapBurstGeometry,
  diamondCollapseProgress,
  lerp,
  smootherstep,
  stepDampedSpring,
  type BurstRay,
  type BurstSpark,
  type PullToRefreshPhase,
} from "../utils/pull-to-refresh";

const OVERLAY_SELECTOR = '.takeover-overlay, .modal-backdrop, [role="dialog"]';
const INTERACTIVE_TARGET_SELECTOR = 'input, textarea, select, [contenteditable="true"]';
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const LIGHT_SCHEME_QUERY = "(prefers-color-scheme: light)";

type RgbTuple = [number, number, number];

interface CanvasPalette {
  accent: string;
  clear: string;
  trail: string;
  bright: string;
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

function parseCssTokenRgb(raw: string, fallback: RgbTuple): RgbTuple {
  const value = raw.trim();
  if (!value) return fallback;
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    if (hex.length === 3) {
      return [
        parseInt(hex[0]! + hex[0]!, 16),
        parseInt(hex[1]! + hex[1]!, 16),
        parseInt(hex[2]! + hex[2]!, 16),
      ];
    }
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ];
    }
  }
  const nums = value.match(/\d+(?:\.\d+)?/g);
  if (nums && nums.length >= 3) {
    return [
      clamp(Math.round(Number(nums[0])), 0, 255),
      clamp(Math.round(Number(nums[1])), 0, 255),
      clamp(Math.round(Number(nums[2])), 0, 255),
    ];
  }
  return fallback;
}

function mixRgb(a: RgbTuple, b: RgbTuple, weightB: number): RgbTuple {
  return [
    Math.round(lerp(a[0], b[0], weightB)),
    Math.round(lerp(a[1], b[1], weightB)),
    Math.round(lerp(a[2], b[2], weightB)),
  ];
}

function formatCssAlpha(rgb: RgbTuple, alpha: number): string {
  return `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]} / ${clamp(alpha, 0, 1).toFixed(3)})`;
}

function resolveCanvasPalette(): CanvasPalette {
  const fallbackDark: RgbTuple = [104, 235, 208];
  const fallbackInk: RgbTuple = [250, 250, 250];
  const fallbackLightAccent: RgbTuple = [15, 118, 110];
  const fallbackLightInk: RgbTuple = [9, 9, 11];

  const theme = document.documentElement.getAttribute("data-theme");
  const isLight =
    theme === "light" ||
    (!theme &&
      typeof window.matchMedia === "function" &&
      window.matchMedia(LIGHT_SCHEME_QUERY).matches);

  const computed = window.getComputedStyle(document.documentElement);

  const accent = parseCssTokenRgb(
    computed.getPropertyValue("--hh-mark-teal-mid") ?? "",
    isLight ? fallbackLightAccent : fallbackDark,
  );
  const ink = parseCssTokenRgb(
    computed.getPropertyValue("--ink") ?? "",
    isLight ? fallbackLightInk : fallbackInk,
  );
  const bg = parseCssTokenRgb(
    computed.getPropertyValue("--bg") ?? "",
    isLight ? fallbackInk : fallbackLightInk,
  );

  return {
    accent: formatCssAlpha(accent, 1),
    clear: formatCssAlpha(accent, 0),
    trail: formatCssAlpha(accent, 0.64),
    bright: formatCssAlpha(mixRgb(accent, isLight ? bg : ink, isLight ? 0.28 : 0.62), 1),
  };
}

function isInsideScrolledContainer(target: EventTarget | null): boolean {
  if (typeof window === "undefined" || !(target instanceof Element)) return false;
  let el: Element | null = target;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el.scrollTop > 2 && el.scrollHeight > el.clientHeight + 1) {
      const overflowY = window.getComputedStyle(el).overflowY;
      if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
        return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * When triggered from a sticky page heading while scrolled down, pins the stage
 * cleanly right beneath the sticky heading so scroll position never jumps.
 */
function resolveStickyPinTop(): number | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  if (window.scrollY <= 4) return null;
  const headerRect = document.querySelector(".portal-header")?.getBoundingClientRect();
  const headerBottom = headerRect && headerRect.height > 0 ? Math.round(headerRect.bottom) : 64;
  const stickyRect = document.querySelector(".page-head--sticky")?.getBoundingClientRect();
  const stickyBottom =
    stickyRect &&
    stickyRect.height > 0 &&
    stickyRect.bottom >= headerBottom &&
    stickyRect.top <= headerBottom + 16
      ? Math.round(stickyRect.bottom)
      : headerBottom;
  return clamp(stickyBottom, headerBottom, Math.round(window.innerHeight * 0.45));
}

// Both buffers stay centered and unscaled. Only the rear horizon needs the
// wider surface, even when the sticky heading spans a desktop viewport.
const BACK_WIDTH = 360;
const FRONT_WIDTH = 164;
const TAU = Math.PI * 2;
const horizon = Array.from({ length: 31 }, (_, i) => {
  const u = (i + 1) / 32;
  const envelope = Math.sin(u * Math.PI);
  return {
    x: (u - 0.5) * BACK_WIDTH,
    sin: Math.sin(u * 9) * envelope,
    cos: Math.cos(u * 9) * envelope,
    rippleSin: Math.sin(u * 14) * envelope,
    rippleCos: Math.cos(u * 14) * envelope,
  };
});

const tracks = [
  { rx: 62, ry: 22, tilt: -0.26, direction: 1, span: 2.45, width: 1.9 },
  { rx: 49, ry: 27, tilt: 0.4, direction: -1, span: 2.05, width: 1.5 },
];

function syncCanvas(canvas: HTMLCanvasElement | null, width: number, dpr: number) {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return null;
  const w = Math.round(width * dpr);
  const h = Math.ceil(PTR_CONFIG.maxPullPx * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  ctx.setTransform(dpr, 0, 0, dpr, w / 2, 0);
  ctx.clearRect(-width / 2, 0, width, PTR_CONFIG.maxPullPx);
  return ctx;
}

function releaseCanvas(canvas: HTMLCanvasElement | null) {
  if (canvas?.width) canvas.width = 0;
}

// Split at the actual horizon crossings. Each ribbon needs at most two
// continuous ellipse strokes, with one gradient shared across both planes.
function drawOrbit(
  back: CanvasRenderingContext2D,
  front: CanvasRenderingContext2D,
  head: number,
  alpha: number,
  palette: CanvasPalette,
  glow: CanvasGradient,
  track: typeof tracks[number],
  fit: number,
) {
  const { rx, ry, tilt, direction, width, span } = track;
  for (const ctx of [back, front]) {
    ctx.save();
    ctx.rotate(tilt);
    ctx.scale(fit * direction, fit);
  }
  const tail = head - span;
  const x = rx * Math.cos(head);
  const y = ry * Math.sin(head);
  const ribbon = back.createLinearGradient(rx * Math.cos(tail), ry * Math.sin(tail), x, y);
  ribbon.addColorStop(0, palette.clear);
  ribbon.addColorStop(0.72, palette.trail);
  ribbon.addColorStop(1, palette.bright);

  const split = Math.floor(head / Math.PI) * Math.PI;
  for (let start = tail; start < head;) {
    const end = start < split ? split : head;
    const ctx = Math.sin((start + end) / 2) > 0 ? front : back;
    ctx.strokeStyle = ribbon;
    ctx.globalAlpha = alpha * (ctx === front ? 1 : 0.58);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, start, end);
    ctx.stroke();
    start = end;
  }
  const ctx = y > 0 ? front : back;
  ctx.translate(x, y);
  ctx.globalAlpha = alpha * (ctx === front ? 1 : 0.72);
  ctx.fillStyle = glow;
  ctx.fillRect(-7, -7, 14, 14);
  ctx.fillStyle = palette.bright;
  ctx.beginPath();
  ctx.arc(0, 0, width, 0, TAU);
  ctx.fill();
  back.restore();
  front.restore();
}

function drawHorizon(
  ctx: CanvasRenderingContext2D,
  time: number,
  height: number,
  spread: number,
  gradient: CanvasGradient,
) {
  ctx.save();
  ctx.translate(0, height - 7);
  ctx.scale(spread, 1);
  ctx.fillStyle = gradient;
  for (let row = 0; row < 5; row++) {
    const phase = time * 3 + row * 0.8;
    const ripple = row * 1.05 - time * 2.1;
    const depth = 0.5 + row * 0.125;
    const a = Math.cos(phase) * 6.5 * depth;
    const b = Math.sin(phase) * 6.5 * depth;
    const c = Math.cos(ripple) * 3 * depth;
    const d = Math.sin(ripple) * 3 * depth;
    const radius = 0.75 + row * 0.18;
    ctx.globalAlpha = spread * (0.15 + row * 0.12);
    ctx.beginPath();
    for (const point of horizon) {
      const wave = point.sin * a + point.cos * b + point.rippleCos * c - point.rippleSin * d;
      const y = wave * spread - row * 4.8;
      ctx.moveTo(point.x + radius, y);
      ctx.arc(point.x, y, radius, 0, TAU);
    }
    ctx.fill();
  }
  ctx.restore();
}

// A single ring and two batched paths, all behind the mark. Leave the
// center clear so the tiles are still legible at the instant of contact.
function drawSnap(
  ctx: CanvasRenderingContext2D,
  t: number,
  palette: CanvasPalette,
  rays: BurstRay[],
  sparks: BurstSpark[],
) {
  const travel = 1 - (1 - t) ** 3;
  const fade = Math.sin(Math.PI * t) * (1 - t);
  ctx.save();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 1;
  ctx.globalAlpha = fade * 0.62;
  ctx.beginPath();
  ctx.arc(0, 0, 32 + travel * 29, 0, TAU);
  ctx.stroke();

  ctx.globalAlpha = fade;
  ctx.beginPath();
  for (let i = 0; i < rays.length; i += 2) {
    const ray = rays[i]!;
    const x = Math.cos(ray.angle);
    const y = Math.sin(ray.angle);
    const r = 32 + ray.inner * 0.45 + travel * ray.speed * 0.13;
    const length = ray.len * 0.18 * (1 - t);
    ctx.moveTo(x * r, y * r);
    ctx.lineTo(x * (r + length), y * (r + length));
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.fillStyle = palette.bright;
  for (let i = 0; i < sparks.length; i += 2) {
    const spark = sparks[i]!;
    const x = spark.x * 1.6 + spark.vx * travel * 0.28;
    const y = spark.y * 1.6 + spark.vy * travel * 0.28;
    const radius = spark.r * 0.56;
    ctx.moveTo(x + radius, y);
    ctx.arc(x, y, radius, 0, TAU);
  }
  ctx.fill();
  ctx.restore();
}

export interface PullToRefreshTriggerRun {
  /** Monotonically increasing nonce from an explicit Refresh button tap. */
  id: number;
  /** Optional refresh promise so completion stays synced even on fast local RPCs. */
  promise?: Promise<unknown> | null;
}

export interface PullToRefreshProps {
  refreshing: boolean;
  onRefresh: () => void | Promise<unknown>;
  /** Programmatic trigger fired when the operator taps a sticky page heading refresh icon. */
  triggerRun?: PullToRefreshTriggerRun | null;
  disabled?: boolean;
  /** Optional override for SSR or unit tests. */
  initialPhase?: PullToRefreshPhase;
  /** Optional override for SSR or unit tests. */
  forceReducedMotion?: boolean;
}

/** One ref-driven frame loop for touch and sticky-header refreshes. */
export function PullToRefresh({
  refreshing,
  onRefresh,
  triggerRun = null,
  disabled = false,
  initialPhase = "idle",
  forceReducedMotion,
}: PullToRefreshProps) {
  const [phase, setPhase] = useState<PullToRefreshPhase>(initialPhase);
  const [pinnedTopPx, setPinnedTopPx] = useState<number | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(
    () => forceReducedMotion ?? prefersReducedMotion(),
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const backCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const frontCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const emblemWrapRef = useRef<HTMLDivElement | null>(null);
  const globeWrapRef = useRef<SVGGElement | null>(null);
  const meridianLRef = useRef<SVGPathElement | null>(null);
  const meridianRRef = useRef<SVGPathElement | null>(null);
  const backShardsRef = useRef<SVGGElement | null>(null);
  const frontShardsRef = useRef<SVGGElement | null>(null);
  const shardRefs = useRef<Array<SVGGElement | null>>([]);
  const shardInFrontRef = useRef<boolean[]>(PTR_SHARDS.map(() => false));

  const mountedRef = useRef(true);
  const disabledRef = useRef(disabled);
  const refreshingRef = useRef(refreshing);
  const onRefreshRef = useRef(onRefresh);
  const reducedMotionRef = useRef(reducedMotion);
  const paletteRef = useRef<CanvasPalette | null>(null);
  const pinnedRef = useRef(false);
  const lastTriggerIdRef = useRef<number>(triggerRun?.id ?? 0);
  const completeTimerRef = useRef<number | null>(null);
  const resumeLoopRef = useRef<(() => void) | null>(null);
  const clearCompletionTimerRef = useRef<(() => void) | null>(null);
  const scheduleCompletionRef = useRef<((runId: number, succeeded: boolean) => void) | null>(null);
  const startProgrammaticRefreshRef = useRef<((promise?: Promise<unknown> | null) => void) | null>(null);

  disabledRef.current = disabled;
  refreshingRef.current = refreshing;
  onRefreshRef.current = onRefresh;
  reducedMotionRef.current = reducedMotion;
  pinnedRef.current = pinnedTopPx !== null;

  const engineRef = useRef<{
    phase: PullToRefreshPhase;
    programmatic: boolean;
    enterT: number;
    minDurationMs: number;
    stageHeight: number;
    heightVel: number;
    fracture: number;
    fractureVel: number;
    orbitSpin: number;
    orbitBlend: number;
    waveTime: number;
    snapBurstT: number;
    foldT: number;
    refreshStartedAt: number;
    awaitingRefresh: boolean;
    awaitingPromise: boolean;
    runId: number;
    dragging: boolean;
    startY: number | null;
    startX: number | null;
    armedHapticFired: boolean;
    rafId: number | null;
    lastFrameMs: number;
    burstSeed: number;
    burstRays: BurstRay[];
    burstSparks: BurstSpark[];
  }>({
    phase: initialPhase,
    programmatic: false,
    enterT: 1,
    minDurationMs: PTR_CONFIG.minRefreshMs,
    stageHeight: initialPhase === "idle" ? 0 : PTR_CONFIG.holdHeightPx,
    heightVel: 0,
    fracture: 0,
    fractureVel: 0,
    orbitSpin: 0,
    orbitBlend: 0,
    waveTime: 0,
    snapBurstT: 0,
    foldT: 0,
    refreshStartedAt: 0,
    awaitingRefresh: false,
    awaitingPromise: false,
    runId: 0,
    dragging: false,
    startY: null,
    startX: null,
    armedHapticFired: false,
    rafId: null,
    lastFrameMs: 0,
    burstSeed: 1,
    burstRays: [],
    burstSparks: [],
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (completeTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(completeTimerRef.current);
        completeTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (forceReducedMotion !== undefined) {
      setReducedMotion(forceReducedMotion);
      return;
    }
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(REDUCED_MOTION_QUERY);
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [forceReducedMotion]);

  // Cache live computed CSS token palette on theme changes (zero per-frame DOM reads).
  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const syncPalette = () => {
      paletteRef.current = resolveCanvasPalette();
    };
    syncPalette();

    const observer =
      typeof MutationObserver !== "undefined" ? new MutationObserver(syncPalette) : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    const media =
      typeof window.matchMedia === "function" ? window.matchMedia(LIGHT_SCHEME_QUERY) : null;
    media?.addEventListener("change", syncPalette);

    return () => {
      observer?.disconnect();
      media?.removeEventListener("change", syncPalette);
    };
  }, []);

  // Clean up stage height, pin state, and canvases when entering reduced motion or disabled.
  useEffect(() => {
    const eng = engineRef.current;
    if (reducedMotion) {
      if (eng.rafId !== null) window.cancelAnimationFrame(eng.rafId);
      eng.rafId = null;
      if (stageRef.current) {
        stageRef.current.style.height = eng.phase === "idle" ? "0px" : "44px";
        stageRef.current.style.opacity = "";
      }
      releaseCanvas(backCanvasRef.current);
      releaseCanvas(frontCanvasRef.current);
    }
    if (!reducedMotion && !disabled && eng.phase !== "idle") resumeLoopRef.current?.();
    if (disabled || (reducedMotion && !eng.awaitingRefresh && !eng.dragging)) {
      clearCompletionTimerRef.current?.();
      eng.runId += 1;
      eng.awaitingRefresh = false;
      eng.awaitingPromise = false;
      eng.programmatic = false;
      eng.enterT = 1;
      eng.dragging = false;
      eng.startY = null;
      eng.startX = null;
      eng.stageHeight = 0;
      eng.heightVel = 0;
      eng.fracture = 0;
      eng.fractureVel = 0;
      eng.orbitBlend = 0;
      eng.snapBurstT = 0;
      eng.foldT = 0;
      if (stageRef.current) {
        stageRef.current.style.height = "";
        stageRef.current.style.opacity = "";
      }
      releaseCanvas(backCanvasRef.current);
      releaseCanvas(frontCanvasRef.current);
      setPinnedTopPx(null);
      if (eng.phase !== "idle") {
        eng.phase = "idle";
        setPhase("idle");
      }
    }
  }, [disabled, reducedMotion]);

  // Prop-driven completion fallback when onRefresh() does not return a Promise.
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng.awaitingRefresh || eng.awaitingPromise || eng.phase !== "refreshing") return;
    if (refreshing) {
      clearCompletionTimerRef.current?.();
      return;
    }
    scheduleCompletionRef.current?.(eng.runId, true);
  }, [refreshing, phase]);

  // Automatically play the smooth Omni-Fluid + Diamond-Fold animation when a page heading refresh icon is tapped.
  useEffect(() => {
    if (!triggerRun || triggerRun.id <= lastTriggerIdRef.current) return;
    lastTriggerIdRef.current = triggerRun.id;
    if (disabledRef.current) return;
    startProgrammaticRefreshRef.current?.(triggerRun.promise ?? null);
  }, [triggerRun]);

  useEffect(() => {
    if (typeof window === "undefined" || disabled) return;

    const eng = engineRef.current;

    const clearCompletionTimer = () => {
      if (completeTimerRef.current !== null) {
        window.clearTimeout(completeTimerRef.current);
        completeTimerRef.current = null;
      }
    };

    const setPhaseClean = (next: PullToRefreshPhase) => {
      if (next === "idle") {
        eng.programmatic = false;
        eng.enterT = 1;
        if (stageRef.current) {
          stageRef.current.style.opacity = "";
        }
        if (pinnedRef.current && mountedRef.current) {
          pinnedRef.current = false;
          setPinnedTopPx(null);
        }
      }
      if (eng.phase !== next) {
        eng.phase = next;
        if (mountedRef.current) setPhase(next);
      }
    };

    let cachedPalette: CanvasPalette | null = null;
    let wave: CanvasGradient;
    let beam: CanvasGradient;
    let glow: CanvasGradient;

    const renderFrame = () => {
      const stageEl = stageRef.current;
      if (!stageEl || reducedMotionRef.current) return;
      const h = Math.max(0, eng.stageHeight);
      stageEl.style.height = `${h.toFixed(1)}px`;
      if (pinnedRef.current) stageEl.style.opacity = clamp(h / 20, 0, 1).toFixed(3);
      if (!h) {
        releaseCanvas(backCanvasRef.current);
        releaseCanvas(frontCanvasRef.current);
        return;
      }

      const pose = computeEmblemPose({
        phase: eng.phase,
        stageHeightPx: h,
        fracture: eng.fracture,
        waveTime: eng.waveTime,
        snapBurstT: eng.snapBurstT,
        foldT: eng.foldT,
        orbitBlend: eng.orbitBlend,
        enterT: eng.enterT,
      });
      // Fit the silhouette inside the opening stage. The globe stays round
      // through the stretch and fold until the final filament contraction.
      const clearance = 100 * pose.scaleY + 2 * Math.abs(pose.translateYPx) + 8;
      const fit = Math.min(1, h / Math.max(120, clearance));
      const offset = (pose.translateYPx - 6 * smootherstep(114, PTR_CONFIG.holdHeightPx, h)) * fit;
      const wrap = emblemWrapRef.current;
      if (wrap) {
        wrap.style.opacity = pose.opacity.toFixed(3);
        wrap.style.transform =
          `translateY(${offset.toFixed(2)}px) scale(${(fit * pose.scaleX).toFixed(3)}, ${(fit * pose.scaleY).toFixed(3)})`;
      }
      if (globeWrapRef.current) {
        const tilt = Math.sin(eng.orbitSpin) * eng.orbitBlend * 7;
        const round = lerp(pose.scaleX / pose.scaleY, 1, smootherstep(0, 0.5, pose.collapseT));
        globeWrapRef.current.style.transform =
          `scale(${pose.globeScale.toFixed(3)}, ${(pose.globeScale * round).toFixed(3)}) rotate(${tilt.toFixed(2)}deg)`;
      }

      const meridians = computeGlobeMeridianPaths(eng.orbitSpin, eng.orbitBlend);
      meridianLRef.current?.setAttribute("d", meridians.left);
      meridianRRef.current?.setAttribute("d", meridians.right);

      const backGroup = backShardsRef.current;
      const frontGroup = frontShardsRef.current;
      const allowFrontLayer = eng.orbitBlend > 0.14 && eng.fracture > 0.14 && pose.diamondFold < 0.2;

      for (let i = 0; i < PTR_SHARDS.length; i++) {
        const el = shardRefs.current[i];
        if (!el) continue;
        const shard = computeShardPose(
          PTR_SHARDS[i]!, eng.fracture, eng.orbitBlend, eng.orbitSpin, pose.diamondFold,
        );
        el.setAttribute("transform", shard.svgTransform);
        el.style.opacity = shard.opacity.toFixed(3);
        const wantFront = allowFrontLayer && shard.depthZ >= 0;
        if (backGroup && frontGroup && shardInFrontRef.current[i] !== wantFront) {
          shardInFrontRef.current[i] = wantFront;
          (wantFront ? frontGroup : backGroup).appendChild(el);
        }
      }

      if (h < 2) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const back = syncCanvas(backCanvasRef.current, BACK_WIDTH, dpr);
      const front = syncCanvas(frontCanvasRef.current, FRONT_WIDTH, dpr);
      if (!back || !front) return;

      const palette = paletteRef.current ?? resolveCanvasPalette();
      if (cachedPalette !== palette) {
        cachedPalette = palette;
        const clear = palette.clear;
        glow = front.createRadialGradient(0, 0, 0, 0, 0, 7);
        glow.addColorStop(0, palette.bright);
        glow.addColorStop(0.32, palette.trail);
        glow.addColorStop(1, clear);
        wave = back.createLinearGradient(-BACK_WIDTH / 2, 0, BACK_WIDTH / 2, 0);
        wave.addColorStop(0, clear);
        wave.addColorStop(0.5, palette.accent);
        wave.addColorStop(1, clear);
        beam = front.createLinearGradient(0, -1, 0, 1);
        beam.addColorStop(0, clear);
        beam.addColorStop(0.5, palette.bright);
        beam.addColorStop(1, clear);
      }

      const spread = smootherstep(24, 110, h) * (1 - pose.collapseT);
      if (spread > 0.02) drawHorizon(back, eng.waveTime, h, spread, wave);

      const cy = h / 2 + offset;
      back.translate(0, cy);
      front.translate(0, cy);
      if (eng.orbitBlend > 0.01) {
        back.save();
        back.scale(fit, fit);
        back.strokeStyle = palette.accent;
        back.globalAlpha = eng.orbitBlend * 0.44;
        back.lineWidth = 1.15;
        back.lineCap = "round";
        back.setLineDash([1, 5]);
        back.beginPath();
        back.ellipse(0, 0, 55, 24, eng.orbitSpin * 0.32 - 0.22, 0, TAU);
        back.stroke();
        back.restore();
        for (const track of tracks) {
          drawOrbit(back, front, eng.orbitSpin, eng.orbitBlend, palette, glow, track, fit);
        }
      }

      if (eng.phase === "snap-lock") {
        const t = clamp((eng.snapBurstT - 0.28) / 0.72, 0, 1);
        if (t > 0 && t < 1) drawSnap(back, t, palette, eng.burstRays, eng.burstSparks);
      }

      if (pose.collapseT > 0) {
        const intensity = Math.sin(pose.collapseT * Math.PI);
        front.save();
        front.scale(1, h * 0.48);
        front.fillStyle = beam;
        front.globalAlpha = intensity * 0.16;
        front.fillRect(-2, -1, 4, 2);
        front.globalAlpha = intensity;
        front.fillRect(-0.6, -1, 1.2, 2);
        front.restore();
      }
    };

    const stopLoop = () => {
      if (eng.rafId !== null) {
        window.cancelAnimationFrame(eng.rafId);
        eng.rafId = null;
      }
    };

    const tick = (now: number) => {
      if (!mountedRef.current || disabledRef.current) {
        eng.rafId = null;
        return;
      }

      const dt = clamp((now - eng.lastFrameMs) / 1000, 0.001, 1 / 30);
      eng.lastFrameMs = now;
      eng.waveTime += dt;

      if (eng.dragging) {
        eng.orbitSpin += dt * (eng.phase === "armed" ? 1.9 : 0.45);
        eng.orbitBlend = lerp(eng.orbitBlend, eng.phase === "armed" ? 0.38 : 0, Math.min(1, dt * 7));
      } else if (eng.phase === "refreshing") {
        if (eng.programmatic && eng.enterT < 1) {
          eng.enterT = clamp(eng.enterT + (dt * 1000) / PTR_CONFIG.enterDurationMs, 0, 1);
          eng.stageHeight = PTR_CONFIG.holdHeightPx * smootherstep(0, 1, eng.enterT);
          eng.heightVel = 0;
          eng.fracture = smootherstep(0.34, 1.0, eng.enterT);
          eng.fractureVel = 0;
          eng.orbitBlend = smootherstep(0.46, 1.0, eng.enterT);
          eng.orbitSpin += dt * lerp(0.55, 3.25, eng.orbitBlend);
        } else {
          const hs = stepDampedSpring(
            { value: eng.stageHeight, velocity: eng.heightVel },
            PTR_CONFIG.holdHeightPx,
            dt,
            190,
            25,
            0.2,
          );
          const fs = stepDampedSpring(
            { value: eng.fracture, velocity: eng.fractureVel },
            1.0,
            dt,
            180,
            21,
            0.004,
          );
          eng.stageHeight = hs.state.value;
          eng.heightVel = hs.state.velocity;
          eng.fracture = fs.state.value;
          eng.fractureVel = fs.state.velocity;
          eng.orbitBlend = lerp(eng.orbitBlend, 1, Math.min(1, dt * 6.8));
          eng.orbitSpin += dt * 3.25;
        }
      } else if (eng.phase === "snap-lock") {
        const fs = stepDampedSpring({ value: eng.fracture, velocity: eng.fractureVel }, 0, dt, 340, 26, 0.004);
        eng.fracture = fs.state.value;
        eng.fractureVel = fs.state.velocity;
        eng.snapBurstT = clamp(eng.snapBurstT + (dt * 1000) / PTR_CONFIG.holdLockedMs, 0, 1);
        // Let the spring pull the pieces inward before releasing their tracks.
        eng.orbitBlend = Math.min(eng.orbitBlend, 1 - smootherstep(0.06, 0.54, eng.snapBurstT));
        eng.orbitSpin += dt * 3.25 * eng.orbitBlend;
        if (eng.snapBurstT >= 1) {
          eng.foldT = 0;
          eng.fracture = 0;
          eng.orbitBlend = 0;
          setPhaseClean("diamond-fold");
        }
      } else if (eng.phase === "diamond-fold") {
        eng.foldT = clamp(eng.foldT + (dt * 1000) / PTR_CONFIG.diamondFoldMs, 0, 1);
        // C2 quintic smootherstep collapse: zero velocity at fold hold AND zero landing velocity at 0px.
        const hCollapse = diamondCollapseProgress(eng.foldT);
        eng.stageHeight = PTR_CONFIG.holdHeightPx * (1 - hCollapse);
        if (eng.foldT >= 1) {
          eng.stageHeight = 0;
          eng.heightVel = 0;
          eng.fracture = 0;
          eng.fractureVel = 0;
          eng.orbitBlend = 0;
          eng.snapBurstT = 0;
          eng.foldT = 0;
          setPhaseClean("idle");
        }
      } else if (eng.phase === "returning") {
        const hs = stepDampedSpring({ value: eng.stageHeight, velocity: eng.heightVel }, 0, dt, 220, 28, 0.4);
        const fs = stepDampedSpring({ value: eng.fracture, velocity: eng.fractureVel }, 0, dt, 220, 28, 0.004);
        eng.stageHeight = Math.max(0, hs.state.value);
        eng.heightVel = hs.state.velocity;
        eng.fracture = Math.max(0, fs.state.value);
        eng.fractureVel = fs.state.velocity;
        eng.orbitBlend = lerp(eng.orbitBlend, 0, Math.min(1, dt * 10));
        if (hs.settled && fs.settled) {
          eng.stageHeight = 0;
          eng.fracture = 0;
          eng.orbitBlend = 0;
          setPhaseClean("idle");
        }
      }

      renderFrame();

      if (eng.phase !== "idle") {
        eng.rafId = window.requestAnimationFrame(tick);
      } else {
        eng.rafId = null;
      }
    };

    const ensureLoop = () => {
      if (eng.rafId !== null || !mountedRef.current || disabledRef.current) return;
      eng.lastFrameMs = nowMs();
      eng.rafId = window.requestAnimationFrame(tick);
    };

    const scheduleCompletion = (runId: number, succeeded: boolean) => {
      if (!mountedRef.current || disabledRef.current) return;
      if (!eng.awaitingRefresh || eng.runId !== runId || eng.phase !== "refreshing") return;
      clearCompletionTimer();
      const elapsed = Date.now() - eng.refreshStartedAt;
      const remaining = Math.max(0, eng.minDurationMs - elapsed);
      completeTimerRef.current = window.setTimeout(() => {
        completeTimerRef.current = null;
        if (!mountedRef.current || disabledRef.current) return;
        if (!eng.awaitingRefresh || eng.runId !== runId || eng.phase !== "refreshing") return;
        eng.awaitingRefresh = false;
        eng.awaitingPromise = false;

        if (reducedMotionRef.current) {
          if (succeeded) portalHaptic("success");
          eng.stageHeight = 0;
          setPhaseClean("idle");
          return;
        }

        if (!succeeded) {
          setPhaseClean("returning");
          ensureLoop();
          return;
        }

        portalHaptic("success");
        // Wrap orbital phase to the shortest signed offset (-PI..PI) so shards glide
        // cleanly into magnetic Winged-H lock without unwinding previous full revolutions.
        const wrappedSpin = ((eng.orbitSpin % TAU) + TAU) % TAU;
        eng.orbitSpin = wrappedSpin > Math.PI ? wrappedSpin - TAU : wrappedSpin;
        eng.snapBurstT = 0;
        eng.foldT = 0;
        eng.fractureVel = -4.4;
        eng.burstSeed += 1;
        const burst = createSnapBurstGeometry(eng.burstSeed);
        eng.burstRays = burst.rays;
        eng.burstSparks = burst.sparks;
        setPhaseClean("snap-lock");
        ensureLoop();
      }, remaining);
    };

    const startProgrammaticRefresh = (promise?: Promise<unknown> | null) => {
      if (!mountedRef.current || disabledRef.current) return;
      if (eng.phase !== "idle" && eng.phase !== "returning") return;
      eng.startY = null;
      eng.startX = null;

      clearCompletionTimer();
      const pinTop = resolveStickyPinTop();
      pinnedRef.current = pinTop !== null;
      setPinnedTopPx(pinTop);

      const activeRunId = (eng.runId += 1);
      eng.programmatic = true;
      eng.enterT = 0;
      eng.minDurationMs = PTR_CONFIG.enterDurationMs + 360;
      eng.refreshStartedAt = Date.now();
      eng.awaitingRefresh = true;
      eng.stageHeight = 0;
      eng.heightVel = 0;
      eng.fracture = 0;
      eng.fractureVel = 0;
      eng.orbitBlend = 0;
      eng.snapBurstT = 0;
      eng.foldT = 0;

      portalHaptic("select");
      setPhaseClean("refreshing");
      if (!reducedMotionRef.current) ensureLoop();

      if (promise && typeof promise.then === "function") {
        eng.awaitingPromise = true;
        Promise.resolve(promise).then(
          (result) => scheduleCompletion(activeRunId, result !== false),
          () => scheduleCompletion(activeRunId, false),
        );
      } else {
        eng.awaitingPromise = false;
        if (!refreshingRef.current) {
          scheduleCompletion(activeRunId, true);
        }
      }
    };

    resumeLoopRef.current = ensureLoop;
    clearCompletionTimerRef.current = clearCompletionTimer;
    scheduleCompletionRef.current = scheduleCompletion;
    startProgrammaticRefreshRef.current = startProgrammaticRefresh;

    const abortActiveDrag = () => {
      eng.startY = null;
      eng.startX = null;
      if (!eng.dragging) return;
      eng.dragging = false;
      if (reducedMotionRef.current) {
        eng.stageHeight = 0;
        eng.fracture = 0;
        setPhaseClean("idle");
        return;
      }
      if (eng.phase === "pulling" || eng.phase === "armed") {
        setPhaseClean("returning");
        ensureLoop();
      }
    };

    const isBlocked = (target: EventTarget | null): boolean => {
      if (document.querySelector(OVERLAY_SELECTOR)) return true;
      if (target instanceof Element && target.closest(INTERACTIVE_TARGET_SELECTOR)) return true;
      return false;
    };

    const onTouchStart = (event: TouchEvent) => {
      if (
        event.touches.length !== 1 ||
        window.scrollY > 2 ||
        eng.phase === "refreshing" ||
        eng.phase === "snap-lock" ||
        eng.phase === "diamond-fold" ||
        isBlocked(event.target) ||
        isInsideScrolledContainer(event.target)
      ) {
        abortActiveDrag();
        return;
      }
      const touch = event.touches[0]!;
      eng.startY = touch.clientY;
      eng.startX = touch.clientX;
      eng.dragging = false;
      eng.armedHapticFired = false;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (eng.startY === null || eng.startX === null) return;
      if (event.touches.length !== 1 || isBlocked(event.target)) {
        abortActiveDrag();
        return;
      }
      const touch = event.touches[0]!;
      const dy = touch.clientY - eng.startY;
      const dx = touch.clientX - eng.startX;

      if (!eng.dragging) {
        if (window.scrollY > 2 || isInsideScrolledContainer(event.target) || dy <= PTR_CONFIG.deadzonePx) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.15) {
          eng.startY = null;
          eng.startX = null;
          return;
        }
        eng.dragging = true;
      }

      if (dy <= PTR_CONFIG.deadzonePx) {
        eng.stageHeight = 0;
        eng.fracture = 0;
        setPhaseClean("idle");
        stopLoop();
        renderFrame();
        return;
      }

      if (event.cancelable) event.preventDefault();

      eng.stageHeight = computeRubberBandDistance(dy);
      eng.fracture = clamp((eng.stageHeight - 48) / (PTR_CONFIG.thresholdPx - 24), 0, 1.22);
      const armed = eng.stageHeight >= PTR_CONFIG.thresholdPx;
      if (armed && !eng.armedHapticFired) {
        eng.armedHapticFired = true;
        portalHaptic("select");
      } else if (!armed && eng.armedHapticFired) {
        eng.armedHapticFired = false;
      }
      setPhaseClean(armed ? "armed" : "pulling");
      if (!reducedMotionRef.current) ensureLoop();
    };

    const onTouchEnd = () => {
      if (eng.startY === null) return;
      eng.startY = null;
      eng.startX = null;
      if (!eng.dragging) return;
      eng.dragging = false;

      const shouldRefresh = eng.stageHeight >= PTR_CONFIG.thresholdPx && !refreshingRef.current;
      if (shouldRefresh) {
        const activeRunId = (eng.runId += 1);
        eng.programmatic = false;
        eng.enterT = 1;
        eng.minDurationMs = PTR_CONFIG.minRefreshMs;
        eng.refreshStartedAt = Date.now();
        eng.awaitingRefresh = true;
        eng.heightVel = -48;
        eng.fractureVel = 2.4;
        setPhaseClean("refreshing");
        if (!reducedMotionRef.current) ensureLoop();

        let maybePromise: void | Promise<unknown>;
        try {
          maybePromise = onRefreshRef.current();
        } catch {
          eng.awaitingPromise = true;
          scheduleCompletion(activeRunId, false);
          return;
        }

        if (maybePromise && typeof (maybePromise as Promise<unknown>).then === "function") {
          eng.awaitingPromise = true;
          Promise.resolve(maybePromise).then(
            (result) => scheduleCompletion(activeRunId, result !== false),
            () => scheduleCompletion(activeRunId, false),
          );
        } else {
          eng.awaitingPromise = false;
        }
      } else if (reducedMotionRef.current) {
        eng.stageHeight = 0;
        eng.fracture = 0;
        setPhaseClean("idle");
      } else {
        setPhaseClean("returning");
        ensureLoop();
      }
    };

    const onTouchCancel = () => {
      abortActiveDrag();
    };

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchCancel, { passive: true });

    return () => {
      resumeLoopRef.current = null;
      clearCompletionTimerRef.current = null;
      scheduleCompletionRef.current = null;
      startProgrammaticRefreshRef.current = null;
      clearCompletionTimer();
      stopLoop();
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [disabled]);

  const active = phase !== "idle";
  const isPinned = pinnedTopPx !== null;
  const stageStyle: CSSProperties | undefined = isPinned
    ? ({
        "--ptr-pin-top": `${pinnedTopPx}px`,
        ...(reducedMotion ? { height: active ? "44px" : "0px" } : null),
      } as CSSProperties)
    : reducedMotion
      ? { height: active ? "44px" : "0px" }
      : undefined;

  const statusText =
    phase === "armed"
      ? "Release to refresh"
      : phase === "refreshing"
        ? "Refreshing Control Portal"
        : phase === "snap-lock" || phase === "diamond-fold"
          ? "Control Portal updated"
          : "";

  if (reducedMotion) {
    return (
      <div
        ref={stageRef}
        className={`ptr-stage is-reduced ${active ? "is-active" : ""} ${isPinned ? "is-pinned" : ""}`}
        style={stageStyle}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {active && <span className="ptr-reduced-label">{statusText || "Pull to refresh"}</span>}
      </div>
    );
  }

  return (
    <div
      ref={stageRef}
      className={`ptr-stage is-${phase} ${active ? "is-active" : ""} ${isPinned ? "is-pinned" : ""}`}
      style={stageStyle}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <span className="ptr-sr-only">{statusText}</span>

      <canvas
        width={0}
        style={{ width: BACK_WIDTH, height: PTR_CONFIG.maxPullPx }}
        ref={backCanvasRef}
        className="ptr-fx-back"
        aria-hidden="true"
      />

      <div ref={emblemWrapRef} className="ptr-emblem-wrap" aria-hidden="true">
        <BrandMark
          size={116}
          motion={{
            shards: shardRefs,
            backShards: backShardsRef,
            frontShards: frontShardsRef,
            globe: globeWrapRef,
            left: meridianLRef,
            right: meridianRRef,
          }}
        />
      </div>

      <canvas
        width={0}
        style={{ width: FRONT_WIDTH, height: PTR_CONFIG.maxPullPx }}
        ref={frontCanvasRef}
        className="ptr-fx-front"
        aria-hidden="true"
      />
    </div>
  );
}

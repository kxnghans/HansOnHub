import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { HANSONHUB_SHARD_PATHS } from "../utils/brand-mark-paths";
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
  accent: RgbTuple;
  bright: RgbTuple;
  isLight: boolean;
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

  if (typeof document === "undefined" || typeof window === "undefined") {
    return {
      accent: fallbackDark,
      bright: mixRgb(fallbackDark, fallbackInk, 0.58),
      isLight: false,
    };
  }

  const theme = document.documentElement.getAttribute("data-theme");
  const isLight =
    theme === "light" ||
    (!theme &&
      typeof window.matchMedia === "function" &&
      window.matchMedia(LIGHT_SCHEME_QUERY).matches);

  const computed = window.getComputedStyle(document.documentElement);

  const accent = parseCssTokenRgb(
    computed.getPropertyValue("--accent") ?? "",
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
    accent,
    bright: mixRgb(accent, isLight ? bg : ink, isLight ? 0.28 : 0.62),
    isLight,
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

function syncCanvas(canvas: HTMLCanvasElement | null, w: number): CanvasRenderingContext2D | null {
  if (!canvas) return null;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  const cw = Math.max(1, Math.round(w * dpr));
  const ch = Math.ceil(PTR_CONFIG.maxPullPx * dpr);
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, PTR_CONFIG.maxPullPx);
  return ctx;
}

function clearCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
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

/**
 * Studio-grade Omni-Fluid pull-to-refresh & sticky-header refresh stage for the
 * HansOnHub Control Portal. Preserves the v3 dual-canvas orbital energy ribbons,
 * 3D dot-matrix horizon wave, and magnetic snap-lock burst while articulating the
 * 10 Winged-H shards from/into a faceted vertical diamond with C2 smooth easing
 * in and out across every Portal page.
 *
 * Runs directly on refs at 60/120fps (zero React re-renders per frame; zero CPU when idle).
 */
export function PullToRefresh({
  refreshing,
  onRefresh,
  triggerRun = null,
  disabled = false,
  initialPhase = "idle",
  forceReducedMotion,
}: PullToRefreshProps) {
  const uid = useId().replace(/:/g, "");
  const [phase, setPhase] = useState<PullToRefreshPhase>(initialPhase);
  const [pinnedTopPx, setPinnedTopPx] = useState<number | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(
    () => forceReducedMotion ?? prefersReducedMotion(),
  );
  const [palette, setPalette] = useState<CanvasPalette>(() => resolveCanvasPalette());

  const stageRef = useRef<HTMLDivElement | null>(null);
  const backCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const frontCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const emblemWrapRef = useRef<HTMLDivElement | null>(null);
  const globeWrapRef = useRef<SVGGElement | null>(null);
  const meridianLRef = useRef<SVGPathElement | null>(null);
  const meridianRRef = useRef<SVGPathElement | null>(null);
  const meridianLCoreRef = useRef<SVGPathElement | null>(null);
  const meridianRCoreRef = useRef<SVGPathElement | null>(null);
  const shardRefs = useRef<Array<SVGGElement | null>>([]);

  const mountedRef = useRef(true);
  const disabledRef = useRef(disabled);
  const refreshingRef = useRef(refreshing);
  const onRefreshRef = useRef(onRefresh);
  const reducedMotionRef = useRef(reducedMotion);
  const paletteRef = useRef(palette);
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
    holdElapsed: number;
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
    holdElapsed: 0,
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
      const next = resolveCanvasPalette();
      paletteRef.current = next;
      setPalette(prev => prev.isLight === next.isLight ? prev : next);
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
      clearCanvas(backCanvasRef.current);
      clearCanvas(frontCanvasRef.current);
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
      clearCanvas(backCanvasRef.current);
      clearCanvas(frontCanvasRef.current);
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

    const drawSplitOrbit = (
      ctxB: CanvasRenderingContext2D,
      ctxF: CanvasRenderingContext2D,
      cx: number,
      cy: number,
      rx: number,
      ry: number,
      tilt: number,
      angleOffset: number,
      dir: number,
      span: number,
      width: number,
      alpha: number,
      isFront: boolean,
      accent: RgbTuple,
      bright: RgbTuple,
      isLight: boolean,
    ) => {
      const targetCtx = isFront ? ctxF : ctxB;
      const startA = eng.orbitSpin * dir + angleOffset;
      const steps = 32;

      targetCtx.save();
      targetCtx.translate(cx, cy);
      targetCtx.rotate(tilt);
      if (isFront && !isLight) targetCtx.globalCompositeOperation = "lighter";
      targetCtx.lineCap = "round";

      for (let i = 0; i < steps; i += 1) {
        const t0 = i / steps;
        const t1 = (i + 1) / steps;
        const a0 = startA - t0 * span * dir;
        const a1 = startA - t1 * span * dir;
        const frontSide = Math.sin((a0 + a1) * 0.5) >= 0;
        if (frontSide !== isFront) continue;

        const fade = Math.pow(1 - t0, 1.75) * alpha * (isFront ? 1.0 : 0.42);
        const wScaled = width * (1 - t0 * 0.72) * (isFront ? 1.05 : 0.78);

        targetCtx.strokeStyle = formatCssAlpha(accent, fade * 0.34);
        targetCtx.lineWidth = wScaled * 2.6;
        targetCtx.beginPath();
        targetCtx.moveTo(Math.cos(a0) * rx, Math.sin(a0) * ry);
        targetCtx.lineTo(Math.cos(a1) * rx, Math.sin(a1) * ry);
        targetCtx.stroke();

        targetCtx.strokeStyle = formatCssAlpha(bright, fade * 0.94);
        targetCtx.lineWidth = wScaled;
        targetCtx.beginPath();
        targetCtx.moveTo(Math.cos(a0) * rx, Math.sin(a0) * ry);
        targetCtx.lineTo(Math.cos(a1) * rx, Math.sin(a1) * ry);
        targetCtx.stroke();
      }

      if ((Math.sin(startA) >= 0) === isFront) {
        const hx = Math.cos(startA) * rx;
        const hy = Math.sin(startA) * ry;
        const glowR = width * 3.6;
        const g = targetCtx.createRadialGradient(hx, hy, 0, hx, hy, glowR);
        g.addColorStop(0, formatCssAlpha(bright, alpha * (isFront ? 0.94 : 0.45)));
        g.addColorStop(0.45, formatCssAlpha(accent, alpha * (isFront ? 0.46 : 0.2)));
        g.addColorStop(1, formatCssAlpha(accent, 0));
        targetCtx.fillStyle = g;
        targetCtx.beginPath();
        targetCtx.arc(hx, hy, glowR, 0, Math.PI * 2);
        targetCtx.fill();
      }

      targetCtx.restore();
    };

    const renderFrame = () => {
      const stageEl = stageRef.current;
      if (!stageEl || reducedMotionRef.current) return;

      const w = stageEl.clientWidth || window.innerWidth || 390;
      const h = Math.max(0, eng.stageHeight);
      stageEl.style.height = `${h.toFixed(1)}px`;
      if (pinnedRef.current) {
        stageEl.style.opacity = h <= 0.5 ? "0" : clamp(h / 20, 0, 1).toFixed(3);
      }

      if (!h) {
        // Release both backing stores between gestures, including on wide HiDPI screens.
        for (const canvas of [backCanvasRef.current, frontCanvasRef.current]) {
          if (canvas) canvas.width = 0;
        }
        return;
      }
      const ctxB = syncCanvas(backCanvasRef.current, w);
      const ctxF = syncCanvas(frontCanvasRef.current, w);

      const emblemPose = computeEmblemPose({
        phase: eng.phase,
        stageHeightPx: h,
        fracture: eng.fracture,
        waveTime: eng.waveTime,
        snapBurstT: eng.snapBurstT,
        foldT: eng.foldT,
        orbitBlend: eng.orbitBlend,
        enterT: eng.enterT,
      });

      if (emblemWrapRef.current) {
        emblemWrapRef.current.style.opacity = emblemPose.opacity.toFixed(3);
        emblemWrapRef.current.style.transform =
          `translate3d(0, ${emblemPose.translateYPx.toFixed(2)}px, 0) ` +
          `scale(${emblemPose.scaleX.toFixed(3)}, ${emblemPose.scaleY.toFixed(3)})`;
      }
      if (globeWrapRef.current) {
        globeWrapRef.current.style.transform = `scale(${emblemPose.globeScale.toFixed(3)})`;
      }

      const meridians = computeGlobeMeridianPaths(eng.orbitSpin, eng.orbitBlend);
      meridianLRef.current?.setAttribute("d", meridians.left);
      meridianRRef.current?.setAttribute("d", meridians.right);
      meridianLCoreRef.current?.setAttribute("d", meridians.left);
      meridianRCoreRef.current?.setAttribute("d", meridians.right);

      for (let i = 0; i < PTR_SHARDS.length; i += 1) {
        const el = shardRefs.current[i];
        if (!el) continue;
        const pose = computeShardPose(
          PTR_SHARDS[i]!,
          eng.fracture,
          eng.orbitBlend,
          eng.orbitSpin,
          emblemPose.diamondFold,
        );
        el.setAttribute("transform", pose.svgTransform);
        el.style.opacity = pose.opacity.toFixed(3);
      }

      if (!ctxB || !ctxF || h < 2) return;

      const { accent, bright, isLight } = paletteRef.current;
      const cx = w * 0.5;
      const cy = h * 0.45;
      const collapseT = emblemPose.collapseT;
      const enterFade = eng.phase === "refreshing" ? smootherstep(0.14, 0.94, eng.enterT) : 1;

      // Ambient radial halo
      const glowStrength =
        eng.phase === "refreshing"
          ? 0.62 * enterFade
          : eng.phase === "armed"
            ? 0.46
            : eng.phase === "pulling"
              ? 0.28 * smootherstep(0, 1, clamp(h / PTR_CONFIG.thresholdPx, 0, 1))
              : eng.phase === "snap-lock"
                ? 0.8 * Math.sin(clamp(eng.snapBurstT * 1.35, 0, 1) * Math.PI) + 0.26
                : eng.phase === "diamond-fold"
                  ? 0.36 * (1 - collapseT)
                  : 0;

      if (glowStrength > 0.01) {
        const grad = ctxB.createRadialGradient(cx, cy, 3, cx, cy, 86);
        grad.addColorStop(0, formatCssAlpha(bright, glowStrength * (isLight ? 0.34 : 0.64)));
        grad.addColorStop(0.45, formatCssAlpha(accent, glowStrength * (isLight ? 0.14 : 0.28)));
        grad.addColorStop(1, formatCssAlpha(accent, 0));
        ctxB.fillStyle = grad;
        ctxB.fillRect(0, 0, w, h);
      }

      // Luminous vertical filament (during elastic touch pull OR rising programmatic entrance)
      const isEnteringBeam = eng.phase === "refreshing" && eng.enterT < 0.6;
      if (((eng.phase === "pulling" || eng.phase === "armed") && h > 12) || (isEnteringBeam && h > 10)) {
        const p = clamp(h / PTR_CONFIG.thresholdPx, 0, 1.3);
        const spineAlpha = isEnteringBeam
          ? Math.sin(clamp(eng.enterT / 0.6, 0, 1) * Math.PI) * 0.58
          : clamp(p * 0.52, 0, 0.54) * (1 - eng.orbitBlend);
        if (spineAlpha > 0.01) {
          const sg = ctxB.createLinearGradient(cx, 0, cx, h);
          sg.addColorStop(0, formatCssAlpha(accent, 0));
          sg.addColorStop(0.5, formatCssAlpha(bright, spineAlpha));
          sg.addColorStop(1, formatCssAlpha(accent, 0));
          ctxB.strokeStyle = sg;
          ctxB.lineWidth = 1.25;
          ctxB.beginPath();
          ctxB.moveTo(cx, 4);
          ctxB.lineTo(cx, h - 6);
          ctxB.stroke();

          if (!isEnteringBeam) {
            ctxB.strokeStyle = formatCssAlpha(accent, spineAlpha * 0.52);
            ctxB.lineWidth = 1;
            for (let y = 16; y < h - 14; y += 11) {
              const env = Math.sin((y / h) * Math.PI);
              const half = (3 + p * 4) * env;
              ctxB.beginPath();
              ctxB.moveTo(cx - half, y);
              ctxB.lineTo(cx + half, y);
              ctxB.stroke();
            }
          }
        }
      }

      // Dotted telemetry ring + split back/front 3D orbital energy ribbons
      const arcAlpha =
        eng.phase === "refreshing"
          ? 0.96 * smootherstep(0.32, 1.0, eng.enterT)
          : eng.phase === "armed"
            ? 0.56
            : eng.phase === "snap-lock"
              ? Math.max(0, 1 - smootherstep(0, 0.34, eng.snapBurstT))
              : 0;

      if (arcAlpha > 0.01) {
        ctxB.save();
        ctxB.translate(cx, cy);
        ctxB.rotate(eng.orbitSpin * 0.32);
        ctxB.strokeStyle = formatCssAlpha(accent, arcAlpha * 0.36);
        ctxB.lineWidth = 1.1;
        ctxB.setLineDash([2, 5.5]);
        ctxB.beginPath();
        ctxB.ellipse(0, 0, 52, 22, -0.22, 0, Math.PI * 2);
        ctxB.stroke();
        ctxB.restore();

        drawSplitOrbit(ctxB, ctxF, cx, cy, 58, 20, -0.26, 0, 1, 2.45, 2.3, arcAlpha * 0.95, false, accent, bright, isLight);
        drawSplitOrbit(ctxB, ctxF, cx, cy, 45, 25, 0.4, Math.PI, -1, 2.05, 1.85, arcAlpha * 0.78, false, accent, bright, isLight);
        drawSplitOrbit(ctxB, ctxF, cx, cy, 58, 20, -0.26, 0, 1, 2.45, 2.3, arcAlpha * 0.95, true, accent, bright, isLight);
        drawSplitOrbit(ctxB, ctxF, cx, cy, 45, 25, 0.4, Math.PI, -1, 2.05, 1.85, arcAlpha * 0.78, true, accent, bright, isLight);
      }

      // 3D Dot-Matrix Horizon Wave (glides smoothly in and funnels cleanly into the diamond/Y-axis on exit)
      const waveAlpha =
        eng.phase === "pulling"
          ? smootherstep(0, 1, clamp(h / PTR_CONFIG.thresholdPx, 0, 1)) * 0.55
          : eng.phase === "armed"
            ? 0.76
            : eng.phase === "refreshing"
              ? 0.7 * enterFade
              : eng.phase === "snap-lock"
                ? 0.92
                : eng.phase === "diamond-fold"
                  ? 0.92 * Math.pow(1 - collapseT, 1.5)
                  : 0;

      if (waveAlpha > 0.02 && h > 24) {
        const cols = 32;
        const rows = 5;
        const baseY = h - 7;
        const xComp =
          eng.phase === "diamond-fold"
            ? Math.pow(1 - collapseT, 1.85)
            : eng.phase === "refreshing" && eng.enterT < 1
              ? smootherstep(0.1, 0.92, eng.enterT)
              : 1;
        for (let row = 0; row < rows; row += 1) {
          const depth = row / (rows - 1);
          for (let col = 0; col <= cols; col += 1) {
            const u = col / cols;
            const x = cx + (u - 0.5) * w * xComp;
            const centerEnv = Math.sin(u * Math.PI);
            const wave =
              Math.sin(u * 9.0 + eng.waveTime * 3.0 + row * 0.8) * 6.5 +
              Math.cos(u * 14.0 - eng.waveTime * 2.1 + row * 1.05) * 3.0;
            const y = baseY - row * 4.8 + wave * centerEnv * (0.5 + depth * 0.5) * xComp;
            const dotAlpha = waveAlpha * centerEnv * (0.22 + depth * 0.7);
            ctxB.fillStyle = formatCssAlpha(accent, dotAlpha);
            ctxB.beginPath();
            ctxB.arc(x, y, 0.75 + depth * 0.8, 0, Math.PI * 2);
            ctxB.fill();
          }
        }
      }

      // Foreground additive Snap-Lock Impact Shockwave + Optical Core Flash + Radial Needles
      if (eng.phase === "snap-lock" && eng.snapBurstT < 0.96) {
        const bEase = 1 - Math.pow(1 - eng.snapBurstT, 3.2);
        const bFade = Math.max(0, 1 - Math.pow(eng.snapBurstT, 1.35));

        ctxF.save();
        if (!isLight) ctxF.globalCompositeOperation = "lighter";

        const ringR = 16 + bEase * 68;
        ctxF.strokeStyle = formatCssAlpha(bright, bFade * 0.54);
        ctxF.lineWidth = 1.5 * (1 - eng.snapBurstT * 0.65);
        ctxF.beginPath();
        ctxF.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctxF.stroke();

        const flashEnv = Math.max(0, 1 - eng.snapBurstT * 2.6);
        if (flashEnv > 0.01) {
          const flashG = ctxF.createRadialGradient(cx, cy, 0, cx, cy, 38);
          flashG.addColorStop(0, formatCssAlpha(bright, flashEnv * (isLight ? 0.45 : 0.78)));
          flashG.addColorStop(0.55, formatCssAlpha(accent, flashEnv * 0.28));
          flashG.addColorStop(1, formatCssAlpha(accent, 0));
          ctxF.fillStyle = flashG;
          ctxF.beginPath();
          ctxF.arc(cx, cy, 38, 0, Math.PI * 2);
          ctxF.fill();
        }

        const flareEnv = Math.sin(clamp(eng.snapBurstT * 2.1, 0, 1) * Math.PI);
        if (flareEnv > 0.01) {
          const fg = ctxF.createLinearGradient(cx - 150, cy, cx + 150, cy);
          fg.addColorStop(0, formatCssAlpha(bright, 0));
          fg.addColorStop(0.5, formatCssAlpha(bright, flareEnv * 0.8));
          fg.addColorStop(1, formatCssAlpha(bright, 0));
          ctxF.fillStyle = fg;
          ctxF.fillRect(cx - 150, cy - 1.1, 300, 2.2);
        }

        ctxF.translate(cx, cy);
        ctxF.lineCap = "round";
        for (const r of eng.burstRays) {
          const dist = r.inner + bEase * r.speed;
          const tail = Math.max(8, dist - r.len * (1 - eng.snapBurstT * 0.58));
          ctxF.strokeStyle = formatCssAlpha(bright, bFade * 0.86);
          ctxF.lineWidth = r.width * (1 - eng.snapBurstT * 0.45);
          ctxF.beginPath();
          ctxF.moveTo(Math.cos(r.angle) * tail, Math.sin(r.angle) * tail);
          ctxF.lineTo(Math.cos(r.angle) * dist, Math.sin(r.angle) * dist);
          ctxF.stroke();
        }
        for (const s of eng.burstSparks) {
          const sx = s.x + s.vx * bEase * 0.78;
          const sy = s.y + s.vy * bEase * 0.78;
          ctxF.fillStyle = formatCssAlpha(accent, bFade * 0.9);
          ctxF.beginPath();
          ctxF.arc(sx, sy, s.r * (1 - eng.snapBurstT * 0.45), 0, Math.PI * 2);
          ctxF.fill();
        }
        ctxF.restore();
      }

      // Razor-sharp Y-Axis Collapse Filament as the folded diamond docks smoothly into the header
      if (eng.phase === "diamond-fold" && collapseT > 0.01) {
        const beamEnv = Math.sin(collapseT * Math.PI);
        const beamAlpha = beamEnv * 0.94;
        if (beamAlpha > 0.01) {
          ctxF.save();
          if (!isLight) ctxF.globalCompositeOperation = "lighter";
          const beamH = h * (0.92 - collapseT * 0.36);
          const topY = Math.max(0, cy - beamH * 0.58);
          const botY = Math.min(h, cy + beamH * 0.42);
          const vg = ctxF.createLinearGradient(cx, topY, cx, botY);
          vg.addColorStop(0, formatCssAlpha(bright, 0));
          vg.addColorStop(0.45, formatCssAlpha(bright, beamAlpha));
          vg.addColorStop(1, formatCssAlpha(accent, 0));

          ctxF.fillStyle = vg;
          const glowW = 3.0 + (1 - collapseT) * 3.4;
          ctxF.globalAlpha = 0.36;
          ctxF.fillRect(cx - glowW, topY, glowW * 2, botY - topY);

          ctxF.globalAlpha = 1;
          const coreW = 0.8 + (1 - collapseT) * 1.1;
          ctxF.fillRect(cx - coreW, topY, coreW * 2, botY - topY);
          ctxF.restore();
        }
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
        eng.orbitBlend = lerp(eng.orbitBlend, 0, Math.min(1, dt * 14));
        eng.snapBurstT = clamp(eng.snapBurstT + dt / 0.42, 0, 1);
        eng.holdElapsed += dt * 1000;
        if (eng.holdElapsed >= PTR_CONFIG.holdLockedMs + 200) {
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

      if (eng.phase !== "idle" || eng.dragging) {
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
        eng.snapBurstT = 0;
        eng.holdElapsed = 0;
        eng.foldT = 0;
        eng.fractureVel = -7.8;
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
      eng.minDurationMs = PTR_CONFIG.enterDurationMs + 560;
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

  const tealGradId = `hh-ptr-teal-${uid}`;
  const tealBevelId = `hh-ptr-teal-b-${uid}`;
  const rimTealId = `hh-ptr-rim-teal-${uid}`;
  const contrastGradId = `hh-ptr-contrast-${uid}`;
  const contrastBevelId = `hh-ptr-contrast-b-${uid}`;
  const rimContrastId = `hh-ptr-rim-contrast-${uid}`;
  const sheenId = `hh-ptr-sheen-${uid}`;
  const globeFillId = `hh-ptr-globe-${uid}`;
  const globeDomeId = `hh-ptr-dome-${uid}`;
  const globeCoreId = `hh-ptr-core-${uid}`;
  const globeClipId = `hh-ptr-clip-${uid}`;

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

      <canvas style={{ height: PTR_CONFIG.maxPullPx }} ref={backCanvasRef} className="ptr-fx-back" aria-hidden="true" />

      <div ref={emblemWrapRef} className="ptr-emblem-wrap" aria-hidden="true">
        <svg className="ptr-emblem-svg" viewBox="0 0 1024 1024" fill="none" focusable="false">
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
              <stop offset="0%" stopColor="var(--hh-mark-specular)" stopOpacity={palette.isLight ? "0.62" : "0.72"} />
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
              <stop offset="0%" stopColor="var(--hh-mark-specular)" stopOpacity={palette.isLight ? "0.42" : "0.78"} />
              <stop offset="48%" stopColor="var(--hh-mark-metal-mid)" stopOpacity="0.24" />
              <stop offset="100%" stopColor="var(--hh-mark-metal-bevel)" stopOpacity="0.72" />
            </linearGradient>
            <linearGradient id={sheenId} x1="15%" y1="0%" x2="85%" y2="100%">
              <stop offset="0%" stopColor="var(--hh-mark-specular)" stopOpacity={palette.isLight ? "0.22" : "0.28"} />
              <stop offset="34%" stopColor="var(--hh-mark-specular)" stopOpacity="0" />
              <stop offset="100%" stopColor="var(--bg)" stopOpacity="0.16" />
            </linearGradient>
            <radialGradient id={globeFillId} cx="36%" cy="30%" r="72%">
              <stop offset="0%" stopColor="var(--hh-mark-globe-hi)" />
              <stop offset="54%" stopColor="var(--hh-mark-globe-mid)" />
              <stop offset="100%" stopColor="var(--hh-mark-globe-lo)" />
            </radialGradient>
            <radialGradient id={globeDomeId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--hh-mark-specular)" stopOpacity={palette.isLight ? "0.34" : "0.48"} />
              <stop offset="65%" stopColor="var(--hh-mark-specular)" stopOpacity="0.06" />
              <stop offset="100%" stopColor="var(--hh-mark-specular)" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={globeCoreId} cx="46%" cy="42%" r="58%">
              <stop offset="0%" stopColor="var(--hh-mark-globe-core)" stopOpacity="0.92" />
              <stop offset="100%" stopColor="var(--hh-mark-globe-lo)" stopOpacity="0.54" />
            </radialGradient>
            <clipPath id={globeClipId}>
              <circle cx="512" cy="512" r="118" />
            </clipPath>
          </defs>

          {HANSONHUB_SHARD_PATHS.map((shard, index) => (
            <g
              key={index}
              className="ptr-shard"
              ref={(el) => {
                shardRefs.current[index] = el;
              }}
            >
              <path
                d={shard.d}
                transform="translate(9 12)"
                fill={shard.kind === "teal" ? `url(#${tealBevelId})` : `url(#${contrastBevelId})`}
              />
              <path
                d={shard.d}
                fill={shard.kind === "teal" ? `url(#${tealGradId})` : `url(#${contrastGradId})`}
                stroke={shard.kind === "teal" ? `url(#${rimTealId})` : `url(#${rimContrastId})`}
                strokeWidth="6.5"
                strokeLinejoin="round"
              />
              <path d={shard.d} fill={`url(#${sheenId})`} />
            </g>
          ))}

          <g ref={globeWrapRef} className="ptr-globe-wrap">
            <circle cx="512" cy="512" r="106" fill={`url(#${globeCoreId})`} />
            <g clipPath={`url(#${globeClipId})`}>
              <circle cx="512" cy="512" r="118" fill={`url(#${globeFillId})`} />
              <ellipse cx="474" cy="462" rx="52" ry="34" transform="rotate(-28 474 462)" fill={`url(#${globeDomeId})`} />
              <g stroke="var(--hh-mark-globe-groove)" strokeWidth="14" strokeLinecap="round" fill="none">
                <line x1="388" y1="512" x2="636" y2="512" />
                <line x1="512" y1="388" x2="512" y2="636" />
                <path d="M396 456 Q512 476 628 456" />
                <path d="M396 568 Q512 548 628 568" />
                <path ref={meridianLRef} d="M458 396 Q436 512 458 628" />
                <path ref={meridianRRef} d="M566 396 Q588 512 566 628" />
              </g>
              <g stroke="var(--hh-mark-globe-core)" strokeOpacity="0.72" strokeWidth="5.8" strokeLinecap="round" fill="none">
                <line x1="388" y1="512" x2="636" y2="512" />
                <line x1="512" y1="388" x2="512" y2="636" />
                <path d="M396 456 Q512 476 628 456" />
                <path d="M396 568 Q512 548 628 568" />
                <path ref={meridianLCoreRef} d="M458 396 Q436 512 458 628" />
                <path ref={meridianRCoreRef} d="M566 396 Q588 512 566 628" />
              </g>
            </g>
            <circle
              cx="512"
              cy="512"
              r="116.5"
              fill="none"
              stroke="var(--hh-mark-specular)"
              strokeOpacity={palette.isLight ? "0.24" : "0.38"}
              strokeWidth="3.2"
            />
          </g>
        </svg>
      </div>

      <canvas style={{ height: PTR_CONFIG.maxPullPx }} ref={frontCanvasRef} className="ptr-fx-front" aria-hidden="true" />
    </div>
  );
}

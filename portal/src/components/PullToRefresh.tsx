import { useEffect, useId, useRef, useState } from "react";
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
  lerp,
  stepDampedSpring,
  type BurstRay,
  type BurstSpark,
  type PullToRefreshPhase,
} from "../utils/pull-to-refresh";

const OVERLAY_SELECTOR = '.takeover-overlay, .modal-backdrop, [role="dialog"]';
const INTERACTIVE_TARGET_SELECTOR = 'input, textarea, select, [contenteditable="true"]';
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const LIGHT_SCHEME_QUERY = "(prefers-color-scheme: light)";

const SHARD_PATHS: ReadonlyArray<{ d: string; kind: "teal" | "contrast" }> = [
  { d: "M87.0 126.5Q85.0 125.0 87.5 125.0L205.0 125.0Q211.0 125.0 215.8 128.6L323.2 207.4Q328.0 211.0 330.4 216.5L334.6 226.5Q337.0 232.0 337.0 238.0L336.0 413.0Q336.0 419.0 331.1 415.6L262.9 368.4Q258.0 365.0 257.9 359.0L257.1 263.0Q257.0 257.0 252.2 253.3Z", kind: "teal" },
  { d: "M937.0 126.5Q939.0 125.0 936.5 125.0L819.0 125.0Q813.0 125.0 808.2 128.6L700.8 207.4Q696.0 211.0 693.6 216.5L688.4 228.5Q686.0 234.0 686.0 240.0L686.0 425.0Q686.0 431.0 680.0 431.7L634.0 437.3Q628.0 438.0 630.8 443.3L639.2 458.7Q642.0 464.0 643.7 469.8L649.3 489.2Q651.0 495.0 657.0 494.9L758.0 494.1Q764.0 494.0 764.1 488.0L765.9 263.0Q766.0 257.0 770.8 253.4Z", kind: "teal" },
  { d: "M845.0 234.0Q845.0 228.0 840.2 231.6L785.8 273.4Q781.0 277.0 781.0 283.0L781.0 487.5Q781.0 492.0 785.5 492.0L791.5 492.0Q796.0 492.0 799.1 488.7L841.9 443.4Q846.0 439.0 846.0 433.0Z", kind: "teal" },
  { d: "M87.0 897.5Q85.0 899.0 87.5 899.0L205.0 899.0Q211.0 899.0 215.8 895.4L323.2 816.6Q328.0 813.0 330.4 807.5L335.6 795.5Q338.0 790.0 338.0 784.0L338.0 599.0Q338.0 593.0 344.0 592.3L390.0 586.7Q396.0 586.0 393.2 580.7L384.8 565.3Q382.0 560.0 380.3 554.2L374.7 534.8Q373.0 529.0 367.0 529.1L266.0 529.9Q260.0 530.0 259.9 536.0L258.1 761.0Q258.0 767.0 253.2 770.6Z", kind: "teal" },
  { d: "M179.0 790.0Q179.0 796.0 183.8 792.4L238.2 750.6Q243.0 747.0 243.0 741.0L243.0 536.5Q243.0 532.0 238.5 532.0L232.5 532.0Q228.0 532.0 224.9 535.3L182.1 580.6Q178.0 585.0 178.0 591.0Z", kind: "teal" },
  { d: "M937.0 897.5Q939.0 899.0 936.5 899.0L819.0 899.0Q813.0 899.0 808.2 895.4L700.8 816.6Q696.0 813.0 693.6 807.5L689.4 797.5Q687.0 792.0 687.0 786.0L688.0 611.0Q688.0 605.0 692.9 608.4L761.1 655.6Q766.0 659.0 766.1 665.0L766.9 761.0Q767.0 767.0 771.8 770.7Z", kind: "teal" },
  { d: "M179.0 234.0Q179.0 228.0 183.8 231.6L237.2 272.4Q242.0 276.0 242.0 282.0L242.0 487.2Q242.0 492.0 237.2 492.0L230.8 492.0Q226.0 492.0 222.8 488.4L182.0 443.4Q178.0 439.0 178.0 433.0Z", kind: "contrast" },
  { d: "M259.0 392.0Q259.0 386.0 264.1 389.2L325.9 428.8Q331.0 432.0 337.0 432.2L388.0 433.8Q394.0 434.0 391.8 439.6L384.2 458.4Q382.0 464.0 380.3 469.8L374.7 489.2Q373.0 495.0 367.0 495.0L265.0 495.0Q259.0 495.0 259.0 489.0Z", kind: "contrast" },
  { d: "M845.0 790.0Q845.0 796.0 840.2 792.4L786.8 751.6Q782.0 748.0 782.0 742.0L782.0 536.8Q782.0 532.0 786.8 532.0L793.2 532.0Q798.0 532.0 801.2 535.6L842.0 580.6Q846.0 585.0 846.0 591.0Z", kind: "contrast" },
  { d: "M765.0 632.0Q765.0 638.0 759.9 634.8L698.1 595.2Q693.0 592.0 687.0 591.8L636.0 590.2Q630.0 590.0 632.2 584.4L639.8 565.6Q642.0 560.0 643.7 554.2L649.3 534.8Q651.0 529.0 657.0 529.0L759.0 529.0Q765.0 529.0 765.0 535.0Z", kind: "contrast" },
];

interface CanvasPalette {
  accent: [number, number, number];
  bright: [number, number, number];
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

function resolveCanvasPalette(): CanvasPalette {
  if (typeof document === "undefined") {
    return { accent: [104, 235, 208], bright: [204, 255, 244], isLight: false };
  }
  const theme = document.documentElement.getAttribute("data-theme");
  const isLight =
    theme === "light" ||
    (!theme &&
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia(LIGHT_SCHEME_QUERY).matches);
  return isLight
    ? { accent: [15, 118, 110], bright: [20, 184, 166], isLight: true }
    : { accent: [104, 235, 208], bright: [204, 255, 244], isLight: false };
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

function syncCanvas(canvas: HTMLCanvasElement | null, w: number, h: number): CanvasRenderingContext2D | null {
  if (!canvas) return null;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  const cw = Math.max(1, Math.round(w * dpr));
  const ch = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

function clearCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

export interface PullToRefreshProps {
  refreshing: boolean;
  onRefresh: () => void | Promise<unknown>;
  disabled?: boolean;
  /** Optional override for SSR or unit tests. */
  initialPhase?: PullToRefreshPhase;
  /** Optional override for SSR or unit tests. */
  forceReducedMotion?: boolean;
}

/**
 * Studio-grade Omni-Fluid pull-to-refresh stage for the HansOnHub Control Portal.
 * Runs per-frame 10-shard kinematics and dual back/front additive canvas FX directly
 * on refs at 60/120fps (zero React re-renders per frame; zero CPU when idle).
 */
export function PullToRefresh({
  refreshing,
  onRefresh,
  disabled = false,
  initialPhase = "idle",
  forceReducedMotion,
}: PullToRefreshProps) {
  const uid = useId().replace(/:/g, "");
  const [phase, setPhase] = useState<PullToRefreshPhase>(initialPhase);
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
  const shardRefs = useRef<Array<SVGGElement | null>>([]);

  const mountedRef = useRef(true);
  const disabledRef = useRef(disabled);
  const refreshingRef = useRef(refreshing);
  const onRefreshRef = useRef(onRefresh);
  const reducedMotionRef = useRef(reducedMotion);
  const paletteRef = useRef(palette);
  const completeTimerRef = useRef<number | null>(null);
  const clearCompletionTimerRef = useRef<(() => void) | null>(null);
  const scheduleCompletionRef = useRef<((runId: number, succeeded: boolean) => void) | null>(null);

  disabledRef.current = disabled;
  refreshingRef.current = refreshing;
  onRefreshRef.current = onRefresh;
  reducedMotionRef.current = reducedMotion;
  paletteRef.current = palette;

  // Mutable animation engine state (no React state churn during 60/120fps frames)
  const engineRef = useRef<{
    phase: PullToRefreshPhase;
    stageHeight: number;
    heightVel: number;
    fracture: number;
    fractureVel: number;
    orbitSpin: number;
    orbitBlend: number;
    waveTime: number;
    snapBurstT: number;
    holdElapsed: number;
    collapseT: number;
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
    stageHeight: initialPhase === "idle" ? 0 : PTR_CONFIG.holdHeightPx,
    heightVel: 0,
    fracture: 0,
    fractureVel: 0,
    orbitSpin: 0,
    orbitBlend: 0,
    waveTime: 0,
    snapBurstT: 0,
    holdElapsed: 0,
    collapseT: 0,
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

  // Track prefers-reduced-motion changes.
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

  // Cache theme palette via MutationObserver + color-scheme media listener (zero per-frame DOM polling).
  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const syncPalette = () => {
      const next = resolveCanvasPalette();
      paletteRef.current = next;
      setPalette((prev) => (prev.isLight === next.isLight ? prev : next));
    };
    syncPalette();

    const observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(syncPalette)
        : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia(LIGHT_SCHEME_QUERY)
        : null;
    media?.addEventListener("change", syncPalette);

    return () => {
      observer?.disconnect();
      media?.removeEventListener("change", syncPalette);
    };
  }, []);

  // Keep inline height clean when entering reduced motion or disabling.
  useEffect(() => {
    const eng = engineRef.current;
    if (reducedMotion) {
      if (stageRef.current) {
        stageRef.current.style.height = "";
      }
      clearCanvas(backCanvasRef.current);
      clearCanvas(frontCanvasRef.current);
    }
    if (disabled) {
      if (completeTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(completeTimerRef.current);
        completeTimerRef.current = null;
      }
      eng.runId += 1;
      eng.awaitingRefresh = false;
      eng.awaitingPromise = false;
      eng.dragging = false;
      eng.startY = null;
      eng.startX = null;
      eng.stageHeight = 0;
      eng.heightVel = 0;
      eng.fracture = 0;
      eng.fractureVel = 0;
      eng.orbitBlend = 0;
      eng.snapBurstT = 0;
      eng.collapseT = 0;
      if (stageRef.current) {
        stageRef.current.style.height = "";
      }
      clearCanvas(backCanvasRef.current);
      clearCanvas(frontCanvasRef.current);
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
      if (eng.phase !== next) {
        eng.phase = next;
        if (mountedRef.current) {
          setPhase(next);
        }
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
      accent: [number, number, number],
      bright: [number, number, number],
      isLight: boolean,
    ) => {
      const targetCtx = isFront ? ctxF : ctxB;
      const startA = eng.orbitSpin * dir + angleOffset;
      const steps = 32;
      const [ar, ag, ab] = accent;
      const [br, bg, bb] = bright;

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

        targetCtx.strokeStyle = `rgba(${ar},${ag},${ab},${(fade * 0.34).toFixed(3)})`;
        targetCtx.lineWidth = wScaled * 2.6;
        targetCtx.beginPath();
        targetCtx.moveTo(Math.cos(a0) * rx, Math.sin(a0) * ry);
        targetCtx.lineTo(Math.cos(a1) * rx, Math.sin(a1) * ry);
        targetCtx.stroke();

        targetCtx.strokeStyle = `rgba(${br},${bg},${bb},${(fade * 0.94).toFixed(3)})`;
        targetCtx.lineWidth = wScaled;
        targetCtx.beginPath();
        targetCtx.moveTo(Math.cos(a0) * rx, Math.sin(a0) * ry);
        targetCtx.lineTo(Math.cos(a1) * rx, Math.sin(a1) * ry);
        targetCtx.stroke();
      }

      if ((Math.sin(startA) >= 0) === isFront) {
        const hx = Math.cos(startA) * rx;
        const hy = Math.sin(startA) * ry;
        const g = targetCtx.createRadialGradient(hx, hy, 0, hx, hy, width * 3.6);
        g.addColorStop(0, `rgba(${br},${bg},${bb},${(alpha * (isFront ? 0.94 : 0.45)).toFixed(3)})`);
        g.addColorStop(0.45, `rgba(${ar},${ag},${ab},${(alpha * (isFront ? 0.46 : 0.2)).toFixed(3)})`);
        g.addColorStop(1, `rgba(${ar},${ag},${ab},0)`);
        targetCtx.fillStyle = g;
        targetCtx.beginPath();
        targetCtx.arc(hx, hy, width * 3.6, 0, Math.PI * 2);
        targetCtx.fill();
      }

      targetCtx.restore();
    };

    const renderFrame = () => {
      const stageEl = stageRef.current;
      if (!stageEl || reducedMotionRef.current) return;

      const h = Math.max(0, eng.stageHeight);
      stageEl.style.height = `${h.toFixed(1)}px`;

      const w = stageEl.clientWidth || window.innerWidth || 390;
      const ctxB = syncCanvas(backCanvasRef.current, w, h);
      const ctxF = syncCanvas(frontCanvasRef.current, w, h);

      // Update SVG emblem & 10 shards directly via refs
      const emblemPose = computeEmblemPose({
        phase: eng.phase,
        stageHeightPx: h,
        fracture: eng.fracture,
        waveTime: eng.waveTime,
        snapBurstT: eng.snapBurstT,
        collapseT: eng.collapseT,
      });

      if (emblemWrapRef.current) {
        emblemWrapRef.current.style.opacity = emblemPose.opacity.toFixed(3);
        emblemWrapRef.current.style.transform = `translate3d(0, ${emblemPose.translateYPx.toFixed(2)}px, 0) scale(${emblemPose.scaleX.toFixed(3)}, ${emblemPose.scaleY.toFixed(3)})`;
      }
      if (globeWrapRef.current) {
        globeWrapRef.current.style.transform = `scale(${emblemPose.globeScale.toFixed(3)})`;
      }

      const meridians = computeGlobeMeridianPaths(eng.orbitSpin, eng.orbitBlend);
      meridianLRef.current?.setAttribute("d", meridians.left);
      meridianRRef.current?.setAttribute("d", meridians.right);

      for (let i = 0; i < PTR_SHARDS.length; i += 1) {
        const el = shardRefs.current[i];
        if (!el) continue;
        if (eng.phase === "y-collapse") {
          el.setAttribute("transform", "");
          el.style.opacity = "1";
        } else {
          const pose = computeShardPose(PTR_SHARDS[i]!, eng.fracture, eng.orbitBlend, eng.orbitSpin);
          el.setAttribute("transform", pose.svgTransform);
          el.style.opacity = pose.opacity.toFixed(3);
        }
      }

      if (!ctxB || !ctxF || h < 2) return;

      const { accent, bright, isLight } = paletteRef.current;
      const [ar, ag, ab] = accent;
      const [br, bg, bb] = bright;
      const cx = w * 0.5;
      const cy = h * 0.45;

      // Ambient radial halo
      const glowStrength =
        eng.phase === "refreshing"
          ? 0.62
          : eng.phase === "armed"
            ? 0.46
            : eng.phase === "pulling"
              ? 0.28 * clamp(h / PTR_CONFIG.thresholdPx, 0, 1)
              : eng.phase === "snap-lock"
                ? 0.8 * Math.sin(clamp(eng.snapBurstT * 1.35, 0, 1) * Math.PI) + 0.26
                : eng.phase === "y-collapse"
                  ? 0.34 * (1 - eng.collapseT)
                  : 0;

      if (glowStrength > 0.01) {
        const grad = ctxB.createRadialGradient(cx, cy, 3, cx, cy, 86);
        grad.addColorStop(0, `rgba(${br},${bg},${bb},${(glowStrength * (isLight ? 0.34 : 0.64)).toFixed(3)})`);
        grad.addColorStop(0.45, `rgba(${ar},${ag},${ab},${(glowStrength * (isLight ? 0.14 : 0.28)).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${ar},${ag},${ab},0)`);
        ctxB.fillStyle = grad;
        ctxB.fillRect(0, 0, w, h);
      }

      // Luminous vertical pull filament + precision micro-ticks
      if ((eng.phase === "pulling" || eng.phase === "armed") && h > 12) {
        const p = clamp(h / PTR_CONFIG.thresholdPx, 0, 1.3);
        const spineAlpha = clamp(p * 0.52, 0, 0.54) * (1 - eng.orbitBlend);
        if (spineAlpha > 0.01) {
          const sg = ctxB.createLinearGradient(cx, 0, cx, h);
          sg.addColorStop(0, `rgba(${ar},${ag},${ab},0)`);
          sg.addColorStop(0.5, `rgba(${br},${bg},${bb},${spineAlpha.toFixed(3)})`);
          sg.addColorStop(1, `rgba(${ar},${ag},${ab},0)`);
          ctxB.strokeStyle = sg;
          ctxB.lineWidth = 1.25;
          ctxB.beginPath();
          ctxB.moveTo(cx, 4);
          ctxB.lineTo(cx, h - 6);
          ctxB.stroke();

          ctxB.strokeStyle = `rgba(${ar},${ag},${ab},${(spineAlpha * 0.52).toFixed(3)})`;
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

      // Dotted telemetry ring + split back/front 3D orbital energy ribbons
      const arcAlpha =
        eng.phase === "refreshing"
          ? 0.96
          : eng.phase === "armed"
            ? 0.56
            : eng.phase === "snap-lock"
              ? Math.max(0, 1 - eng.snapBurstT * 3.8)
              : 0;

      if (arcAlpha > 0.01) {
        ctxB.save();
        ctxB.translate(cx, cy);
        ctxB.rotate(eng.orbitSpin * 0.32);
        ctxB.strokeStyle = `rgba(${ar},${ag},${ab},${(arcAlpha * 0.36).toFixed(3)})`;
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

      // 3D Dot-Matrix Horizon Wave (funnels into Y-axis on y-collapse)
      const waveAlpha =
        eng.phase === "pulling"
          ? clamp((h / PTR_CONFIG.thresholdPx) * 0.55, 0, 0.55)
          : eng.phase === "armed"
            ? 0.76
            : eng.phase === "refreshing"
              ? 0.7
              : eng.phase === "snap-lock"
                ? 0.92
                : eng.phase === "y-collapse"
                  ? 0.92 * Math.pow(1 - eng.collapseT, 1.5)
                  : 0;

      if (waveAlpha > 0.02 && h > 24) {
        const cols = 32;
        const rows = 5;
        const baseY = h - 7;
        const xComp = eng.phase === "y-collapse" ? Math.pow(1 - eng.collapseT, 1.95) : 1;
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
            ctxB.fillStyle = `rgba(${ar},${ag},${ab},${dotAlpha.toFixed(3)})`;
            ctxB.beginPath();
            ctxB.arc(x, y, 0.75 + depth * 0.8, 0, Math.PI * 2);
            ctxB.fill();
          }
        }
      }

      // Foreground additive Snap-Lock Impact Shockwave + Optical Core Flash + Volumetric Radial Needles
      if (eng.phase === "snap-lock" && eng.snapBurstT < 0.96) {
        const bEase = 1 - Math.pow(1 - eng.snapBurstT, 3.2);
        const bFade = Math.max(0, 1 - Math.pow(eng.snapBurstT, 1.35));

        ctxF.save();
        if (!isLight) ctxF.globalCompositeOperation = "lighter";

        const ringR = 16 + bEase * 68;
        ctxF.strokeStyle = `rgba(${br},${bg},${bb},${(bFade * 0.54).toFixed(3)})`;
        ctxF.lineWidth = 1.5 * (1 - eng.snapBurstT * 0.65);
        ctxF.beginPath();
        ctxF.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctxF.stroke();

        const flashEnv = Math.max(0, 1 - eng.snapBurstT * 2.6);
        if (flashEnv > 0.01) {
          const flashG = ctxF.createRadialGradient(cx, cy, 0, cx, cy, 38);
          flashG.addColorStop(0, `rgba(${br},${bg},${bb},${(flashEnv * (isLight ? 0.45 : 0.78)).toFixed(3)})`);
          flashG.addColorStop(0.55, `rgba(${ar},${ag},${ab},${(flashEnv * 0.28).toFixed(3)})`);
          flashG.addColorStop(1, `rgba(${ar},${ag},${ab},0)`);
          ctxF.fillStyle = flashG;
          ctxF.beginPath();
          ctxF.arc(cx, cy, 38, 0, Math.PI * 2);
          ctxF.fill();
        }

        const flareEnv = Math.sin(clamp(eng.snapBurstT * 2.1, 0, 1) * Math.PI);
        if (flareEnv > 0.01) {
          const fg = ctxF.createLinearGradient(cx - 150, cy, cx + 150, cy);
          fg.addColorStop(0, `rgba(${br},${bg},${bb},0)`);
          fg.addColorStop(0.5, `rgba(${br},${bg},${bb},${(flareEnv * 0.8).toFixed(3)})`);
          fg.addColorStop(1, `rgba(${br},${bg},${bb},0)`);
          ctxF.fillStyle = fg;
          ctxF.fillRect(cx - 150, cy - 1.1, 300, 2.2);
        }

        ctxF.translate(cx, cy);
        ctxF.lineCap = "round";
        for (const r of eng.burstRays) {
          const dist = r.inner + bEase * r.speed;
          const tail = Math.max(8, dist - r.len * (1 - eng.snapBurstT * 0.58));
          ctxF.strokeStyle = `rgba(${br},${bg},${bb},${(bFade * 0.86).toFixed(3)})`;
          ctxF.lineWidth = r.width * (1 - eng.snapBurstT * 0.45);
          ctxF.beginPath();
          ctxF.moveTo(Math.cos(r.angle) * tail, Math.sin(r.angle) * tail);
          ctxF.lineTo(Math.cos(r.angle) * dist, Math.sin(r.angle) * dist);
          ctxF.stroke();
        }
        for (const s of eng.burstSparks) {
          const sx = s.x + s.vx * bEase * 0.78;
          const sy = s.y + s.vy * bEase * 0.78;
          ctxF.fillStyle = `rgba(${ar},${ag},${ab},${(bFade * 0.9).toFixed(3)})`;
          ctxF.beginPath();
          ctxF.arc(sx, sy, s.r * (1 - eng.snapBurstT * 0.45), 0, Math.PI * 2);
          ctxF.fill();
        }
        ctxF.restore();
      }

      // Razor-sharp Y-Axis Collapse Filament
      if (eng.phase === "y-collapse") {
        const beamEnv = Math.sin(eng.collapseT * Math.PI);
        const beamAlpha = beamEnv * 0.94;
        if (beamAlpha > 0.01) {
          ctxF.save();
          if (!isLight) ctxF.globalCompositeOperation = "lighter";
          const beamH = h * (0.92 - eng.collapseT * 0.36);
          const topY = Math.max(0, cy - beamH * 0.58);
          const botY = Math.min(h, cy + beamH * 0.42);
          const vg = ctxF.createLinearGradient(cx, topY, cx, botY);
          vg.addColorStop(0, `rgba(${br},${bg},${bb},0)`);
          vg.addColorStop(0.45, `rgba(${br},${bg},${bb},${beamAlpha.toFixed(3)})`);
          vg.addColorStop(1, `rgba(${ar},${ag},${ab},0)`);

          ctxF.fillStyle = vg;
          const glowW = 3.0 + (1 - eng.collapseT) * 3.4;
          ctxF.globalAlpha = 0.36;
          ctxF.fillRect(cx - glowW, topY, glowW * 2, botY - topY);

          ctxF.globalAlpha = 1;
          const coreW = 0.8 + (1 - eng.collapseT) * 1.1;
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
        const hs = stepDampedSpring({ value: eng.stageHeight, velocity: eng.heightVel }, PTR_CONFIG.holdHeightPx, dt, 220, 19, 0.2);
        const fs = stepDampedSpring({ value: eng.fracture, velocity: eng.fractureVel }, 1.0, dt, 185, 17, 0.004);
        eng.stageHeight = hs.state.value;
        eng.heightVel = hs.state.velocity;
        eng.fracture = fs.state.value;
        eng.fractureVel = fs.state.velocity;
        eng.orbitBlend = lerp(eng.orbitBlend, 1, Math.min(1, dt * 6.8));
        eng.orbitSpin += dt * 3.25;
      } else if (eng.phase === "snap-lock") {
        const fs = stepDampedSpring({ value: eng.fracture, velocity: eng.fractureVel }, 0, dt, 360, 23, 0.004);
        eng.fracture = fs.state.value;
        eng.fractureVel = fs.state.velocity;
        eng.orbitBlend = lerp(eng.orbitBlend, 0, Math.min(1, dt * 15));
        eng.snapBurstT = clamp(eng.snapBurstT + dt / 0.4, 0, 1);
        eng.holdElapsed += dt * 1000;
        if (eng.holdElapsed >= PTR_CONFIG.holdLockedMs + 200) {
          eng.collapseT = 0;
          eng.fracture = 0;
          eng.orbitBlend = 0;
          setPhaseClean("y-collapse");
        }
      } else if (eng.phase === "y-collapse") {
        eng.collapseT = clamp(eng.collapseT + (dt * 1000) / PTR_CONFIG.yCollapseMs, 0, 1);
        const hEase = eng.collapseT < 0.22 ? 0 : Math.pow((eng.collapseT - 0.22) / 0.78, 2.25);
        eng.stageHeight = PTR_CONFIG.holdHeightPx * (1 - hEase);
        if (eng.collapseT >= 1) {
          eng.stageHeight = 0;
          eng.heightVel = 0;
          eng.fracture = 0;
          eng.fractureVel = 0;
          eng.orbitBlend = 0;
          eng.snapBurstT = 0;
          eng.collapseT = 0;
          setPhaseClean("idle");
        }
      } else if (eng.phase === "returning") {
        const hs = stepDampedSpring({ value: eng.stageHeight, velocity: eng.heightVel }, 0, dt, 260, 22, 0.4);
        const fs = stepDampedSpring({ value: eng.fracture, velocity: eng.fractureVel }, 0, dt, 260, 22, 0.004);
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
      const remaining = Math.max(0, PTR_CONFIG.minRefreshMs - elapsed);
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
        eng.collapseT = 0;
        eng.fractureVel = -8.4;
        eng.burstSeed += 1;
        const burst = createSnapBurstGeometry(eng.burstSeed);
        eng.burstRays = burst.rays;
        eng.burstSparks = burst.sparks;
        setPhaseClean("snap-lock");
        ensureLoop();
      }, remaining);
    };

    clearCompletionTimerRef.current = clearCompletionTimer;
    scheduleCompletionRef.current = scheduleCompletion;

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
        eng.phase === "y-collapse" ||
        isBlocked(event.target) ||
        isInsideScrolledContainer(event.target)
      ) {
        eng.startY = null;
        eng.startX = null;
        eng.dragging = false;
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
      eng.fracture = clamp((eng.stageHeight - 16) / (PTR_CONFIG.thresholdPx - 12), 0, 1.22);
      const armed = eng.stageHeight >= PTR_CONFIG.thresholdPx;
      if (armed && !eng.armedHapticFired) {
        eng.armedHapticFired = true;
        portalHaptic("select");
      } else if (!armed && eng.armedHapticFired) {
        eng.armedHapticFired = false;
      }
      setPhaseClean(armed ? "armed" : "pulling");
      if (!reducedMotionRef.current) {
        ensureLoop();
      }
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
        eng.refreshStartedAt = Date.now();
        eng.awaitingRefresh = true;
        eng.heightVel = -62;
        eng.fractureVel = 2.6;
        setPhaseClean("refreshing");
        if (!reducedMotionRef.current) {
          ensureLoop();
        }

        let maybePromise: void | Promise<unknown>;
        try {
          maybePromise = onRefreshRef.current();
        } catch {
          eng.awaitingPromise = false;
          scheduleCompletion(activeRunId, false);
          return;
        }

        if (maybePromise && typeof (maybePromise as Promise<unknown>).then === "function") {
          eng.awaitingPromise = true;
          Promise.resolve(maybePromise).then(
            () => scheduleCompletion(activeRunId, true),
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
      clearCompletionTimerRef.current = null;
      scheduleCompletionRef.current = null;
      clearCompletionTimer();
      stopLoop();
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [disabled]);

  const active = phase !== "idle";
  const statusText =
    phase === "armed"
      ? "Release to refresh"
      : phase === "refreshing"
        ? "Refreshing Control Portal"
        : phase === "snap-lock" || phase === "y-collapse"
          ? "Control Portal updated"
          : "";

  const tealGradId = `hh-ptr-teal-${uid}`;
  const rimTealId = `hh-ptr-rim-teal-${uid}`;
  const contrastGradId = `hh-ptr-contrast-${uid}`;
  const rimContrastId = `hh-ptr-rim-contrast-${uid}`;
  const globeFillId = `hh-ptr-globe-${uid}`;
  const globeCoreId = `hh-ptr-core-${uid}`;
  const globeMaskId = `hh-ptr-tiles-${uid}`;
  const specularToken = palette.isLight ? "var(--bg)" : "var(--ink)";

  if (reducedMotion) {
    return (
      <div
        ref={stageRef}
        className={`ptr-stage is-reduced ${active ? "is-active" : ""}`}
        style={{ height: active ? "44px" : "0px" }}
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
      className={`ptr-stage is-${phase} ${active ? "is-active" : ""}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <span className="ptr-sr-only">{statusText}</span>

      <canvas ref={backCanvasRef} className="ptr-fx-back" aria-hidden="true" />

      <div ref={emblemWrapRef} className="ptr-emblem-wrap" aria-hidden="true">
        <svg className="ptr-emblem-svg" viewBox="0 0 1024 1024" fill="none" focusable="false">
          <defs>
            <linearGradient id={tealGradId} x1="12%" y1="4%" x2="88%" y2="96%">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="1" />
              <stop offset="65%" stopColor="var(--accent)" stopOpacity="0.88" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.62" />
            </linearGradient>
            <linearGradient id={rimTealId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={specularToken} stopOpacity={palette.isLight ? "0.52" : "0.45"} />
              <stop offset="50%" stopColor="var(--accent)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--bg)" stopOpacity="0.38" />
            </linearGradient>
            <linearGradient id={contrastGradId} x1="8%" y1="4%" x2="92%" y2="96%">
              <stop offset="0%" stopColor="var(--ink)" stopOpacity="0.96" />
              <stop offset="70%" stopColor="var(--ink)" stopOpacity="0.82" />
              <stop offset="100%" stopColor="var(--ink-muted)" stopOpacity="0.72" />
            </linearGradient>
            <linearGradient id={rimContrastId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={specularToken} stopOpacity={palette.isLight ? "0.48" : "0.58"} />
              <stop offset="100%" stopColor="var(--bg)" stopOpacity="0.35" />
            </linearGradient>
            <radialGradient id={globeFillId} cx="34%" cy="28%" r="70%">
              <stop offset="0%" stopColor={specularToken} stopOpacity={palette.isLight ? "0.42" : "0.35"} />
              <stop offset="30%" stopColor="var(--accent)" stopOpacity="0.98" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.58" />
            </radialGradient>
            <radialGradient id={globeCoreId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.55" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.16" />
            </radialGradient>
            <mask id={globeMaskId}>
              <circle cx="512" cy="512" r="118" fill="#ffffff" />
              <line x1="388" y1="512" x2="636" y2="512" stroke="#000000" strokeWidth="10.5" />
              <line x1="512" y1="388" x2="512" y2="636" stroke="#000000" strokeWidth="10.5" />
              <path d="M396 456 Q512 476 628 456" fill="none" stroke="#000000" strokeWidth="9" />
              <path d="M396 568 Q512 548 628 568" fill="none" stroke="#000000" strokeWidth="9" />
              <path ref={meridianLRef} d="M458 396 Q436 512 458 628" fill="none" stroke="#000000" strokeWidth="9" />
              <path ref={meridianRRef} d="M566 396 Q588 512 566 628" fill="none" stroke="#000000" strokeWidth="9" />
            </mask>
          </defs>

          {SHARD_PATHS.map((shard, index) => (
            <g
              key={index}
              className="ptr-shard"
              ref={(el) => {
                shardRefs.current[index] = el;
              }}
            >
              <path
                d={shard.d}
                fill={shard.kind === "teal" ? `url(#${tealGradId})` : `url(#${contrastGradId})`}
                stroke={shard.kind === "teal" ? `url(#${rimTealId})` : `url(#${rimContrastId})`}
                strokeWidth="5"
                strokeLinejoin="round"
              />
            </g>
          ))}

          <g ref={globeWrapRef} className="ptr-globe-wrap">
            <circle cx="512" cy="512" r="102" fill={`url(#${globeCoreId})`} />
            <circle cx="512" cy="512" r="118" fill={`url(#${globeFillId})`} mask={`url(#${globeMaskId})`} />
            <circle
              cx="512"
              cy="512"
              r="116.5"
              fill="none"
              stroke={specularToken}
              strokeOpacity="0.32"
              strokeWidth="3"
              mask={`url(#${globeMaskId})`}
            />
          </g>
        </svg>
      </div>

      <canvas ref={frontCanvasRef} className="ptr-fx-front" aria-hidden="true" />
    </div>
  );
}

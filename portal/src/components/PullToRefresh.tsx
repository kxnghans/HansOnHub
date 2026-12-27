import { useCallback, useEffect, useId, useRef, useState } from "react";
import { portalHaptic } from "../utils/haptics";
import {
  PTR_CONFIG,
  computePullVisuals,
  computeRubberBandDistance,
  stepDampedSpring,
  type PullToRefreshPhase,
  type PullVisualFrame,
  type SpringState,
} from "../utils/pull-to-refresh";

const OVERLAY_SELECTOR = '.takeover-overlay, .modal-backdrop, [role="dialog"]';
const INTERACTIVE_TARGET_SELECTOR = 'input, textarea, select, [contenteditable="true"]';
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

export interface PullToRefreshState {
  phase: PullToRefreshPhase;
  visuals: PullVisualFrame;
  active: boolean;
  reducedMotion: boolean;
}

/**
 * Touch pull-to-refresh controller with damped harmonic spring physics,
 * Antigravity-inspired elastic tension/overshoot, tactile haptics, and
 * strict guards against modals, Remote Takeover, horizontal swipes, and scrolled views.
 */
export function usePullToRefresh(options: {
  refreshing: boolean;
  onRefresh: () => void | Promise<unknown>;
  disabled?: boolean;
}): PullToRefreshState {
  const { refreshing, onRefresh, disabled = false } = options;
  const [phase, setPhase] = useState<PullToRefreshPhase>("idle");
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => prefersReducedMotion());
  const [visuals, setVisuals] = useState<PullVisualFrame>(() =>
    computePullVisuals({ pullPx: 0, phase: "idle" }),
  );

  const phaseRef = useRef<PullToRefreshPhase>("idle");
  const pullPxRef = useRef(0);
  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const armedHapticFiredRef = useRef(false);
  const refreshStartedAtRef = useRef(0);
  const awaitingExternalRefreshRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const completeTimerRef = useRef<number | null>(null);
  const heightSpringRef = useRef<SpringState>({ value: 0, velocity: 0 });
  const stretchSpringRef = useRef<SpringState>({ value: 0, velocity: 0 });
  const completeStartRef = useRef(0);
  const refreshingRef = useRef(refreshing);
  const onRefreshRef = useRef(onRefresh);

  refreshingRef.current = refreshing;
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(REDUCED_MOTION_QUERY);
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (completeTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(completeTimerRef.current);
      completeTimerRef.current = null;
    }
  }, []);

  const setPhaseSync = useCallback((next: PullToRefreshPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const startCompleting = useCallback(() => {
    if (phaseRef.current !== "refreshing" && phaseRef.current !== "snapping") return;
    portalHaptic("success");
    if (prefersReducedMotion()) {
      stopRaf();
      pullPxRef.current = 0;
      setPhaseSync("idle");
      setVisuals(computePullVisuals({ pullPx: 0, phase: "idle" }));
      return;
    }

    stopRaf();
    setPhaseSync("completing");
    completeStartRef.current = performance.now();
    const startPull = Math.max(PTR_CONFIG.holdHeightPx, pullPxRef.current);

    const tick = (now: number) => {
      const elapsed = now - completeStartRef.current;
      const t = Math.min(1, elapsed / PTR_CONFIG.completeDurationMs);
      setVisuals(
        computePullVisuals({
          pullPx: startPull,
          phase: "completing",
          completeProgress: t,
        }),
      );
      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        pullPxRef.current = 0;
        setPhaseSync("idle");
        setVisuals(computePullVisuals({ pullPx: 0, phase: "idle" }));
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, [setPhaseSync, stopRaf]);

  const animateSpringTo = useCallback(
    (targetPx: number, nextPhaseAfterSettle: PullToRefreshPhase, initialStretchVelocity = 0) => {
      stopRaf();
      heightSpringRef.current = { value: pullPxRef.current, velocity: 0 };
      stretchSpringRef.current = {
        value: phaseRef.current === "armed" ? 0.28 : 0,
        velocity: initialStretchVelocity,
      };

      if (prefersReducedMotion()) {
        pullPxRef.current = targetPx;
        setPhaseSync(nextPhaseAfterSettle);
        setVisuals(computePullVisuals({ pullPx: targetPx, phase: nextPhaseAfterSettle }));
        return;
      }

      let lastTime = performance.now();
      const tick = (now: number) => {
        const dtSec = (now - lastTime) / 1000;
        lastTime = now;

        const hStep = stepDampedSpring(heightSpringRef.current, targetPx, dtSec, 270, 21, 0.25);
        const sStep = stepDampedSpring(stretchSpringRef.current, 0, dtSec, 340, 17, 0.004);
        heightSpringRef.current = hStep.state;
        stretchSpringRef.current = sStep.state;
        pullPxRef.current = Math.max(0, hStep.state.value);

        const activePhase = phaseRef.current;
        setVisuals(
          computePullVisuals({
            pullPx: pullPxRef.current,
            phase: activePhase,
            stretchImpulse: sStep.state.value,
          }),
        );

        if (!hStep.settled || !sStep.settled) {
          rafRef.current = window.requestAnimationFrame(tick);
        } else {
          rafRef.current = null;
          pullPxRef.current = targetPx;
          setPhaseSync(nextPhaseAfterSettle);
          setVisuals(computePullVisuals({ pullPx: targetPx, phase: nextPhaseAfterSettle }));
        }
      };

      rafRef.current = window.requestAnimationFrame(tick);
    },
    [setPhaseSync, stopRaf],
  );

  // Watch external refreshing prop so the indicator finishes cleanly after minRefreshMs.
  useEffect(() => {
    if (
      !awaitingExternalRefreshRef.current ||
      refreshing ||
      (phaseRef.current !== "refreshing" && phaseRef.current !== "snapping")
    ) {
      return;
    }
    const elapsed = Date.now() - refreshStartedAtRef.current;
    const remaining = Math.max(0, PTR_CONFIG.minRefreshMs - elapsed);
    const timer = window.setTimeout(() => {
      awaitingExternalRefreshRef.current = false;
      startCompleting();
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [refreshing, phase, startCompleting]);

  useEffect(() => {
    if (typeof window === "undefined" || disabled) return;

    const isBlocked = (target: EventTarget | null): boolean => {
      if (document.querySelector(OVERLAY_SELECTOR)) return true;
      if (target instanceof Element && target.closest(INTERACTIVE_TARGET_SELECTOR)) return true;
      return false;
    };

    const onTouchStart = (event: TouchEvent) => {
      if (
        event.touches.length !== 1 ||
        window.scrollY > 2 ||
        phaseRef.current === "refreshing" ||
        phaseRef.current === "completing" ||
        isBlocked(event.target)
      ) {
        startYRef.current = null;
        startXRef.current = null;
        draggingRef.current = false;
        return;
      }
      const touch = event.touches[0]!;
      startYRef.current = touch.clientY;
      startXRef.current = touch.clientX;
      draggingRef.current = false;
      armedHapticFiredRef.current = false;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (startYRef.current === null || startXRef.current === null) return;
      if (event.touches.length !== 1 || isBlocked(event.target)) {
        startYRef.current = null;
        startXRef.current = null;
        draggingRef.current = false;
        return;
      }

      const touch = event.touches[0]!;
      const dy = touch.clientY - startYRef.current;
      const dx = touch.clientX - startXRef.current;

      if (!draggingRef.current) {
        if (window.scrollY > 2 || dy <= PTR_CONFIG.deadzonePx) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.15) {
          startYRef.current = null;
          startXRef.current = null;
          return;
        }
        draggingRef.current = true;
        stopRaf();
      }

      if (dy <= PTR_CONFIG.deadzonePx) {
        pullPxRef.current = 0;
        setPhaseSync("idle");
        setVisuals(computePullVisuals({ pullPx: 0, phase: "idle" }));
        return;
      }

      if (event.cancelable) {
        event.preventDefault();
      }

      const nextPull = computeRubberBandDistance(dy);
      pullPxRef.current = nextPull;
      const isArmed = nextPull >= PTR_CONFIG.thresholdPx;
      const nextPhase: PullToRefreshPhase = isArmed ? "armed" : "pulling";

      if (isArmed && !armedHapticFiredRef.current) {
        armedHapticFiredRef.current = true;
        portalHaptic("select");
      } else if (!isArmed && armedHapticFiredRef.current) {
        armedHapticFiredRef.current = false;
      }

      setPhaseSync(nextPhase);
      setVisuals(computePullVisuals({ pullPx: nextPull, phase: nextPhase }));
    };

    const onTouchEnd = () => {
      if (startYRef.current === null) return;
      startYRef.current = null;
      startXRef.current = null;
      if (!draggingRef.current) return;
      draggingRef.current = false;

      const shouldRefresh =
        pullPxRef.current >= PTR_CONFIG.thresholdPx && !refreshingRef.current;

      if (shouldRefresh) {
        refreshStartedAtRef.current = Date.now();
        awaitingExternalRefreshRef.current = true;
        setPhaseSync("snapping");
        animateSpringTo(PTR_CONFIG.holdHeightPx, "refreshing", -5.2);

        const maybePromise = onRefreshRef.current();
        if (maybePromise && typeof (maybePromise as Promise<unknown>).finally === "function") {
          void (maybePromise as Promise<unknown>).finally(() => {
            if (!awaitingExternalRefreshRef.current) return;
            const elapsed = Date.now() - refreshStartedAtRef.current;
            const remaining = Math.max(0, PTR_CONFIG.minRefreshMs - elapsed);
            completeTimerRef.current = window.setTimeout(() => {
              completeTimerRef.current = null;
              if (!awaitingExternalRefreshRef.current) return;
              awaitingExternalRefreshRef.current = false;
              startCompleting();
            }, remaining);
          });
        }
      } else {
        setPhaseSync("snapping");
        animateSpringTo(0, "idle", -2.2);
      }
    };

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchEnd, { passive: true });

    return () => {
      stopRaf();
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [animateSpringTo, disabled, setPhaseSync, startCompleting, stopRaf]);

  return {
    phase,
    visuals,
    active: phase !== "idle" || visuals.stageHeightPx > 0.5,
    reducedMotion,
  };
}

export interface PullToRefreshIndicatorProps {
  phase: PullToRefreshPhase;
  visuals: PullVisualFrame;
  reducedMotion?: boolean;
}

/**
 * Antigravity-inspired modular HansOnHub pull-to-refresh stage.
 * Uses the exact geometric Winged-H & 16-tile spherical globe vector paths
 * mapped exclusively to canonical CSS custom properties (zero raw color literals).
 */
export function PullToRefreshIndicator({
  phase,
  visuals,
  reducedMotion = false,
}: PullToRefreshIndicatorProps) {
  const uid = useId().replace(/:/g, "");
  const active = phase !== "idle" || visuals.stageHeightPx > 0.5;

  const statusText =
    phase === "armed"
      ? "Release to refresh"
      : phase === "snapping" || phase === "refreshing"
        ? "Refreshing Control Portal"
        : phase === "completing"
          ? "Control Portal updated"
          : "";

  const maskId = `hh-ptr-tiles-${uid}`;
  const horizonGradId = `hh-ptr-horizon-${uid}`;
  const orbitGradId = `hh-ptr-orbit-${uid}`;

  if (reducedMotion) {
    return (
      <div
        className={`ptr-stage is-reduced ${active ? "is-active" : ""}`}
        style={{ height: active ? `${Math.max(40, Math.round(visuals.stageHeightPx))}px` : "0px" }}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {active && (
          <span className="ptr-reduced-label">
            {statusText || "Pull to refresh"}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`ptr-stage is-${phase} ${active ? "is-active" : ""}`}
      style={{ height: `${visuals.stageHeightPx.toFixed(1)}px` }}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <span className="ptr-sr-only">{statusText}</span>

      <svg
        className="ptr-horizon"
        viewBox="0 0 360 46"
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
        style={{ opacity: visuals.horizonOpacity }}
      >
        <defs>
          <linearGradient id={horizonGradId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0" />
            <stop offset="28%" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="50%" stopColor="var(--accent)" stopOpacity="0.82" />
            <stop offset="72%" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d={visuals.horizonPath}
          fill="none"
          stroke={`url(#${horizonGradId})`}
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>

      <div
        className="ptr-mark-wrap"
        style={{
          opacity: visuals.markOpacity,
          transform: `translate3d(0, ${visuals.markTranslateYPx.toFixed(2)}px, 0) scale(${visuals.markScaleX.toFixed(3)}, ${visuals.markScaleY.toFixed(3)})`,
        }}
      >
        <div
          className="ptr-glow"
          style={{ opacity: visuals.globeGlowOpacity }}
          aria-hidden="true"
        />
        <svg
          className="ptr-mark-svg"
          width="36"
          height="36"
          viewBox="0 0 1024 1024"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <mask id={maskId}>
              <circle cx="512" cy="512" r="118" fill="#ffffff" />
              <line x1="388" y1="512" x2="636" y2="512" stroke="#000000" strokeWidth="12" />
              <line x1="512" y1="388" x2="512" y2="636" stroke="#000000" strokeWidth="12" />
              <path d="M396 456 Q512 476 628 456" fill="none" stroke="#000000" strokeWidth="10" />
              <path d="M396 568 Q512 548 628 568" fill="none" stroke="#000000" strokeWidth="10" />
              <path d="M458 396 Q436 512 458 628" fill="none" stroke="#000000" strokeWidth="10" />
              <path d="M566 396 Q588 512 566 628" fill="none" stroke="#000000" strokeWidth="10" />
            </mask>
            <linearGradient id={orbitGradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.95" />
              <stop offset="55%" stopColor="var(--accent)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
            </linearGradient>
          </defs>

          <g
            className="ptr-wing ptr-wing-left"
            style={{ transform: `translateX(${(-visuals.wingSpreadUnits).toFixed(1)}px)` }}
          >
            <path
              d="M87.0 126.5Q85.0 125.0 87.5 125.0L205.0 125.0Q211.0 125.0 215.8 128.6L323.2 207.4Q328.0 211.0 330.4 216.5L334.6 226.5Q337.0 232.0 337.0 238.0L336.0 413.0Q336.0 419.0 331.1 415.6L262.9 368.4Q258.0 365.0 257.9 359.0L257.1 263.0Q257.0 257.0 252.2 253.3Z"
              fill="var(--accent)"
            />
            <path
              d="M87.0 897.5Q85.0 899.0 87.5 899.0L205.0 899.0Q211.0 899.0 215.8 895.4L323.2 816.6Q328.0 813.0 330.4 807.5L335.6 795.5Q338.0 790.0 338.0 784.0L338.0 599.0Q338.0 593.0 344.0 592.3L390.0 586.7Q396.0 586.0 393.2 580.7L384.8 565.3Q382.0 560.0 380.3 554.2L374.7 534.8Q373.0 529.0 367.0 529.1L266.0 529.9Q260.0 530.0 259.9 536.0L258.1 761.0Q258.0 767.0 253.2 770.6Z"
              fill="var(--accent)"
            />
            <path
              d="M179.0 790.0Q179.0 796.0 183.8 792.4L238.2 750.6Q243.0 747.0 243.0 741.0L243.0 536.5Q243.0 532.0 238.5 532.0L232.5 532.0Q228.0 532.0 224.9 535.3L182.1 580.6Q178.0 585.0 178.0 591.0Z"
              fill="var(--accent)"
              opacity="0.88"
            />
            <path
              d="M179.0 234.0Q179.0 228.0 183.8 231.6L237.2 272.4Q242.0 276.0 242.0 282.0L242.0 487.2Q242.0 492.0 237.2 492.0L230.8 492.0Q226.0 492.0 222.8 488.4L182.0 443.4Q178.0 439.0 178.0 433.0Z"
              fill="var(--ink)"
              opacity="0.88"
            />
            <path
              d="M259.0 392.0Q259.0 386.0 264.1 389.2L325.9 428.8Q331.0 432.0 337.0 432.2L388.0 433.8Q394.0 434.0 391.8 439.6L384.2 458.4Q382.0 464.0 380.3 469.8L374.7 489.2Q373.0 495.0 367.0 495.0L265.0 495.0Q259.0 495.0 259.0 489.0Z"
              fill="var(--ink)"
              opacity="0.88"
            />
          </g>

          <g
            className="ptr-wing ptr-wing-right"
            style={{ transform: `translateX(${visuals.wingSpreadUnits.toFixed(1)}px)` }}
          >
            <path
              d="M937.0 126.5Q939.0 125.0 936.5 125.0L819.0 125.0Q813.0 125.0 808.2 128.6L700.8 207.4Q696.0 211.0 693.6 216.5L688.4 228.5Q686.0 234.0 686.0 240.0L686.0 425.0Q686.0 431.0 680.0 431.7L634.0 437.3Q628.0 438.0 630.8 443.3L639.2 458.7Q642.0 464.0 643.7 469.8L649.3 489.2Q651.0 495.0 657.0 494.9L758.0 494.1Q764.0 494.0 764.1 488.0L765.9 263.0Q766.0 257.0 770.8 253.4Z"
              fill="var(--accent)"
            />
            <path
              d="M845.0 234.0Q845.0 228.0 840.2 231.6L785.8 273.4Q781.0 277.0 781.0 283.0L781.0 487.5Q781.0 492.0 785.5 492.0L791.5 492.0Q796.0 492.0 799.1 488.7L841.9 443.4Q846.0 439.0 846.0 433.0Z"
              fill="var(--accent)"
              opacity="0.88"
            />
            <path
              d="M937.0 897.5Q939.0 899.0 936.5 899.0L819.0 899.0Q813.0 899.0 808.2 895.4L700.8 816.6Q696.0 813.0 693.6 807.5L689.4 797.5Q687.0 792.0 687.0 786.0L688.0 611.0Q688.0 605.0 692.9 608.4L761.1 655.6Q766.0 659.0 766.1 665.0L766.9 761.0Q767.0 767.0 771.8 770.7Z"
              fill="var(--accent)"
            />
            <path
              d="M845.0 790.0Q845.0 796.0 840.2 792.4L786.8 751.6Q782.0 748.0 782.0 742.0L782.0 536.8Q782.0 532.0 786.8 532.0L793.2 532.0Q798.0 532.0 801.2 535.6L842.0 580.6Q846.0 585.0 846.0 591.0Z"
              fill="var(--ink)"
              opacity="0.88"
            />
            <path
              d="M765.0 632.0Q765.0 638.0 759.9 634.8L698.1 595.2Q693.0 592.0 687.0 591.8L636.0 590.2Q630.0 590.0 632.2 584.4L639.8 565.6Q642.0 560.0 643.7 554.2L649.3 534.8Q651.0 529.0 657.0 529.0L759.0 529.0Q765.0 529.0 765.0 535.0Z"
              fill="var(--ink)"
              opacity="0.88"
            />
          </g>

          <g
            className="ptr-globe"
            style={{ transform: `scale(${visuals.globeScale.toFixed(3)})` }}
          >
            <circle cx="512" cy="512" r="102" fill="var(--accent)" opacity="0.28" />
            <circle cx="512" cy="512" r="118" fill="var(--accent)" mask={`url(#${maskId})`} />
            <circle
              cx="512"
              cy="512"
              r="116"
              fill="none"
              stroke="var(--ink)"
              strokeOpacity="0.2"
              strokeWidth="4"
              mask={`url(#${maskId})`}
            />
          </g>

          <g className="ptr-orbit-layer" style={{ opacity: visuals.orbitOpacity }}>
            <ellipse
              className="ptr-orbit-arc"
              cx="512"
              cy="512"
              rx="224"
              ry="84"
              fill="none"
              stroke={`url(#${orbitGradId})`}
              strokeWidth="14"
              strokeLinecap="round"
            />
          </g>
        </svg>
      </div>
    </div>
  );
}

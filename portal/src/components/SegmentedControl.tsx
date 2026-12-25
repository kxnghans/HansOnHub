import { useCallback, useLayoutEffect, useRef } from "react";
import { PortalIcon, type IconName } from "./Icons";
import { portalHaptic } from "../utils/haptics";

export type SegmentedTone = "default" | "accent" | "allow" | "approve" | "deny" | "pending";
export type SegmentedDisplay = "text-only" | "icon-text" | "icon-only";

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: string;
  icon?: IconName;
  count?: number;
  title?: string;
  ariaLabel?: string;
  tone?: SegmentedTone;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T | null;
  onChange: (value: T) => void;
  ariaLabel: string;
  role?: "tablist" | "radiogroup";
  display?: SegmentedDisplay;
  size?: "sm" | "md";
  equalWidth?: boolean;
  mobileCollapse?: boolean;
  disabled?: boolean;
  title?: string;
  className?: string;
}

/* Pill-shaped recessed track with a morphing elevated thumb supporting an unselected (null) pending state. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  role = "tablist",
  display = "text-only",
  size = "md",
  equalWidth = false,
  mobileCollapse = false,
  disabled = false,
  title,
  className = "",
}: SegmentedControlProps<T>) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const mountedRef = useRef(false);
  const valueRef = useRef<T | null>(value);
  const prevValueRef = useRef<T | null>(value);
  const instantRafRef = useRef<number | null>(null);
  const appearTimerRef = useRef<number | null>(null);
  const lastGeomRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const animatingUntilRef = useRef(0);
  valueRef.current = value;

  const hasSelection = value !== null;
  const activeOption = hasSelection ? options.find((opt) => opt.value === value) : undefined;
  const activeTone: SegmentedTone | "none" = activeOption ? (activeOption.tone ?? "default") : "none";

  /* Position the elevated thumb over the selected option, or hide it cleanly when value is null. */
  const syncThumb = useCallback(
    (targetValue: T | null, instantPosition: boolean, revealFromNull: boolean) => {
      const track = trackRef.current;
      if (!track) return;

      if (instantRafRef.current !== null) {
        window.cancelAnimationFrame(instantRafRef.current);
        instantRafRef.current = null;
      }

      if (targetValue === null) {
        lastGeomRef.current = null;
        track.dataset.thumbReady = "false";
        delete track.dataset.thumbAppear;
        delete track.dataset.thumbInstant;
        return;
      }

      const activeBtn = btnRefs.current.get(targetValue);
      if (!activeBtn || activeBtn.offsetWidth <= 0) {
        lastGeomRef.current = null;
        track.dataset.thumbReady = "false";
        return;
      }

      // Measure once before writing styles so flex rounding does not drift between taps.
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = activeBtn;
      const prevGeom = lastGeomRef.current;
      const geomUnchanged =
        prevGeom !== null &&
        prevGeom.x === offsetLeft &&
        prevGeom.y === offsetTop &&
        prevGeom.w === offsetWidth &&
        prevGeom.h === offsetHeight;

      // Skip redundant writes (e.g. background polling) so an active glide is never interrupted.
      if (geomUnchanged && track.dataset.thumbReady === "true" && !revealFromNull) {
        return;
      }

      const isCurrentlyAnimating =
        typeof performance !== "undefined" && performance.now() < animatingUntilRef.current;
      const shouldSnap = instantPosition && !isCurrentlyAnimating;

      if (shouldSnap) {
        track.dataset.thumbInstant = "true";
      } else {
        delete track.dataset.thumbInstant;
        if (typeof performance !== "undefined") {
          animatingUntilRef.current = performance.now() + 380;
        }
      }

      lastGeomRef.current = { x: offsetLeft, y: offsetTop, w: offsetWidth, h: offsetHeight };
      track.style.setProperty("--seg-x", offsetLeft + "px");
      track.style.setProperty("--seg-y", offsetTop + "px");
      track.style.setProperty("--seg-w", offsetWidth + "px");
      track.style.setProperty("--seg-h", offsetHeight + "px");
      if (revealFromNull) {
        if (appearTimerRef.current !== null) window.clearTimeout(appearTimerRef.current);
        track.dataset.thumbAppear = "true";
        // Force style commit at opacity 0 before toggling thumbReady on the next frame.
        void track.offsetWidth;
        track.dataset.thumbReady = "true";
        appearTimerRef.current = window.setTimeout(() => {
          appearTimerRef.current = null;
          if (track.isConnected) {
            delete track.dataset.thumbAppear;
          }
        }, 260);
        return;
      }

      track.dataset.thumbReady = "true";

      if (shouldSnap) {
        instantRafRef.current = window.requestAnimationFrame(() => {
          instantRafRef.current = null;
          if (track.isConnected) {
            delete track.dataset.thumbInstant;
          }
        });
      }
    },
    []
  );

  const optionsSignature = options.map((opt) => `${opt.value}:${opt.label}:${opt.count ?? ""}`).join("|");

  // Smoothly animate thumb whenever the selected value or badge geometry changes (instant only on first mount).
  useLayoutEffect(() => {
    const isInitial = !mountedRef.current;
    const wasNull = prevValueRef.current === null;
    const valueChanged = prevValueRef.current !== value;
    mountedRef.current = true;
    prevValueRef.current = value;

    const revealFromNull = !isInitial && wasNull && value !== null;
    if (isInitial) {
      syncThumb(value, true, false);
    } else if (valueChanged) {
      syncThumb(value, false, revealFromNull);
    } else {
      // On poll/options updates without a value change, smoothly follow real geometry deltas instead of snapping.
      syncThumb(value, false, false);
    }

    // On initial mount only, re-measure one frame later if flex layout settled after paint.
    if (!isInitial) return;
    const raf = window.requestAnimationFrame(() => {
      syncThumb(valueRef.current, true, false);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [syncThumb, value, optionsSignature]);

  // Persistent geometry observers mounted once per structural layout (never torn down on value taps).
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    let lastTrackW = track.offsetWidth;
    let lastTrackH = track.offsetHeight;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => {
        const curVal = valueRef.current;
        const activeBtn = curVal !== null ? btnRefs.current.get(curVal) : null;
        const btnW = activeBtn?.offsetWidth ?? 0;
        const needsReady = curVal !== null && track.dataset.thumbReady !== "true" && btnW > 0;
        if (needsReady || track.offsetWidth !== lastTrackW || track.offsetHeight !== lastTrackH) {
          lastTrackW = track.offsetWidth;
          lastTrackH = track.offsetHeight;
          const isAnimating =
            typeof performance !== "undefined" && performance.now() < animatingUntilRef.current;
          syncThumb(curVal, !isAnimating && needsReady, false);
        }
      });
      ro.observe(track);
    }

    const parentDetails = track.closest("details");
    const onDetailsToggle = () => {
      if (parentDetails?.open) {
        window.requestAnimationFrame(() => syncThumb(valueRef.current, true, false));
      }
    };
    parentDetails?.addEventListener("toggle", onDetailsToggle);

    let fontsAlive = true;
    if (typeof document !== "undefined" && document.fonts?.status !== "loaded" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (fontsAlive && track.isConnected) {
          syncThumb(valueRef.current, true, false);
        }
      });
    }

    return () => {
      fontsAlive = false;
      parentDetails?.removeEventListener("toggle", onDetailsToggle);
      ro?.disconnect();
      if (instantRafRef.current !== null) {
        window.cancelAnimationFrame(instantRafRef.current);
        instantRafRef.current = null;
      }
      if (appearTimerRef.current !== null) {
        window.clearTimeout(appearTimerRef.current);
        appearTimerRef.current = null;
      }
    };
  }, [syncThumb, options.length, display, mobileCollapse, size]);

  const itemRole = role === "radiogroup" ? "radio" : "tab";
  const iconSize = size === "sm" ? 13 : 14;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (
      event.key !== "ArrowRight" &&
      event.key !== "ArrowLeft" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }
    const enabled = options
      .map((opt, idx) => ({ opt, idx }))
      .filter(({ opt }) => !disabled && !opt.disabled);
    if (enabled.length < 2) return;

    event.preventDefault();
    let targetIdx = currentIndex;
    if (event.key === "Home") {
      targetIdx = enabled[0].idx;
    } else if (event.key === "End") {
      targetIdx = enabled[enabled.length - 1].idx;
    } else {
      const pos = enabled.findIndex((item) => item.idx === currentIndex);
      const step = event.key === "ArrowRight" ? 1 : -1;
      const next = enabled[(pos + step + enabled.length) % enabled.length];
      targetIdx = next.idx;
    }

    const target = options[targetIdx];
    if (target && target.value !== value) {
      portalHaptic("select");
      onChange(target.value);
      btnRefs.current.get(target.value)?.focus();
    }
  };

  const trackClasses = [
    "seg-pill-track",
    `is-size-${size}`,
    `is-display-${display}`,
    equalWidth ? "is-equal" : "",
    mobileCollapse ? "is-mobile-collapse" : "",
    !hasSelection ? "is-unselected" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={trackRef}
      className={trackClasses}
      role={role}
      aria-label={ariaLabel}
      title={title}
      data-active-tone={activeTone}
      data-has-selection={hasSelection ? "true" : "false"}
      data-dividers={options.length >= 3 ? "true" : undefined}
      data-four-col={options.length >= 4 && !mobileCollapse ? "true" : undefined}
    >
      <span className="seg-pill-thumb" aria-hidden="true" />
      {options.map((opt, idx) => {
        const active = hasSelection && opt.value === value;
        const isDisabled = disabled || Boolean(opt.disabled);
        const showIcon = Boolean(opt.icon) && display !== "text-only";
        const showLabel = display !== "icon-only";
        const tone = opt.tone ?? "default";

        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current.set(opt.value, el);
            }}
            type="button"
            role={itemRole}
            aria-selected={itemRole === "tab" ? active : undefined}
            aria-checked={itemRole === "radio" ? active : undefined}
            aria-label={opt.ariaLabel ?? (display === "icon-only" ? opt.label : undefined)}
            title={disabled && title ? title : (opt.title ?? opt.label)}
            disabled={isDisabled}
            className={active ? `seg-pill-btn is-active is-tone-${tone}` : "seg-pill-btn"}
            onClick={() => {
              if (!isDisabled && opt.value !== value) {
                portalHaptic("select");
                onChange(opt.value);
              }
            }}
            onKeyDown={(e) => handleKeyDown(e, idx)}
          >
            {showIcon && opt.icon && (
              <PortalIcon name={opt.icon} size={iconSize} className="seg-pill-icon" />
            )}
            {showLabel && <span className="seg-pill-label">{opt.label}</span>}
            {typeof opt.count === "number" && opt.count > 0 && showLabel && (
              <span className="seg-pill-count tabular-nums">{opt.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

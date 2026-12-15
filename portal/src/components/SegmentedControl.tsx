import { useCallback, useLayoutEffect, useRef } from "react";
import { PortalIcon, type IconName } from "./Icons";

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
  gridLayout?: boolean;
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
  gridLayout = false,
  disabled = false,
  title,
  className = "",
}: SegmentedControlProps<T>) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const mountedRef = useRef(false);
  const prevValueRef = useRef<T | null>(value);

  const hasSelection = value !== null;
  const activeOption = hasSelection ? options.find((opt) => opt.value === value) : undefined;
  const activeTone: SegmentedTone | "none" = activeOption ? (activeOption.tone ?? "default") : "none";

  /* Position the elevated thumb over the selected option, or hide it cleanly when value is null. */
  const syncThumb = useCallback(
    (instantPosition: boolean, revealFromNull: boolean) => {
      const track = trackRef.current;
      if (!track) return;

      if (value === null) {
        track.dataset.thumbReady = "false";
        delete track.dataset.thumbAppear;
        delete track.dataset.thumbInstant;
        return;
      }

      const activeBtn = btnRefs.current.get(value);
      if (!activeBtn || activeBtn.offsetWidth <= 0) {
        track.dataset.thumbReady = "false";
        return;
      }

      if (instantPosition) {
        track.dataset.thumbInstant = "true";
      }

      if (revealFromNull) {
        // Snap thumb coordinates under the tapped option before fading it in over 180ms.
        track.dataset.thumbAppear = "true";
        track.style.setProperty("--seg-x", `${activeBtn.offsetLeft}px`);
        track.style.setProperty("--seg-y", `${activeBtn.offsetTop}px`);
        track.style.setProperty("--seg-w", `${activeBtn.offsetWidth}px`);
        track.style.setProperty("--seg-h", `${activeBtn.offsetHeight}px`);
        // Force style commit at opacity 0 before toggling thumbReady on the next frame.
        void track.offsetWidth;
        track.dataset.thumbReady = "true";
        window.setTimeout(() => {
          if (track.isConnected) {
            delete track.dataset.thumbAppear;
          }
        }, 200);
        return;
      }

      track.style.setProperty("--seg-x", `${activeBtn.offsetLeft}px`);
      track.style.setProperty("--seg-y", `${activeBtn.offsetTop}px`);
      track.style.setProperty("--seg-w", `${activeBtn.offsetWidth}px`);
      track.style.setProperty("--seg-h", `${activeBtn.offsetHeight}px`);
      track.dataset.thumbReady = "true";

      if (instantPosition) {
        window.requestAnimationFrame(() => {
          if (track.isConnected) {
            delete track.dataset.thumbInstant;
          }
        });
      }
    },
    [value]
  );

  useLayoutEffect(() => {
    const isInitial = !mountedRef.current;
    const wasNull = prevValueRef.current === null;
    mountedRef.current = true;
    prevValueRef.current = value;

    const revealFromNull = !isInitial && wasNull && value !== null;
    syncThumb(isInitial, revealFromNull);

    // Re-measure one frame later when mobile collapse or flex-grow settles.
    const raf = window.requestAnimationFrame(() => {
      if (!revealFromNull) {
        syncThumb(isInitial, false);
      }
    });

    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") {
      return () => window.cancelAnimationFrame(raf);
    }

    // Observe only the outer track so viewport resizes snap cleanly without cancelling tab-switch morphs.
    let lastTrackW = track.offsetWidth;
    let lastTrackH = track.offsetHeight;
    const ro = new ResizeObserver(() => {
      if (track.offsetWidth !== lastTrackW || track.offsetHeight !== lastTrackH) {
        lastTrackW = track.offsetWidth;
        lastTrackH = track.offsetHeight;
        syncThumb(true, false);
      }
    });
    ro.observe(track);

    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [syncThumb, options.length, display, mobileCollapse, size, value]);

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
    gridLayout ? "is-grid-layout" : "",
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
      data-four-col={options.length >= 4 && !gridLayout ? "true" : undefined}
      data-grid={gridLayout ? "true" : undefined}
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

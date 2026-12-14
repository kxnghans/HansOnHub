import { useCallback, useLayoutEffect, useRef } from "react";
import { PortalIcon, type IconName } from "./Icons";

export type SegmentedTone = "default" | "accent" | "allow" | "approve" | "deny";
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
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  role?: "tablist" | "radiogroup";
  display?: SegmentedDisplay;
  size?: "sm" | "md";
  equalWidth?: boolean;
  mobileCollapse?: boolean;
  disabled?: boolean;
  className?: string;
}

/* Pill-shaped recessed track with a morphing elevated thumb modeled on unpack's SegmentedControl. */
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
  className = "",
}: SegmentedControlProps<T>) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const mountedRef = useRef(false);

  const activeOption = options.find((opt) => opt.value === value);
  const activeTone: SegmentedTone = activeOption?.tone ?? "default";

  /* Measure the active button inside the recessed track so variable-width and collapsed pills morph smoothly. */
  const syncThumb = useCallback(
    (instant: boolean) => {
      const track = trackRef.current;
      const activeBtn = btnRefs.current.get(value);
      if (!track || !activeBtn || activeBtn.offsetWidth <= 0) {
        if (track) track.dataset.thumbReady = "false";
        return;
      }

      if (instant) {
        track.dataset.thumbInstant = "true";
      }

      track.style.setProperty("--seg-x", `${activeBtn.offsetLeft}px`);
      track.style.setProperty("--seg-y", `${activeBtn.offsetTop}px`);
      track.style.setProperty("--seg-w", `${activeBtn.offsetWidth}px`);
      track.style.setProperty("--seg-h", `${activeBtn.offsetHeight}px`);
      track.dataset.thumbReady = "true";

      if (instant) {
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
    mountedRef.current = true;
    syncThumb(isInitial);

    // Re-measure one frame later when mobile collapse or flex-grow settles.
    const raf = window.requestAnimationFrame(() => syncThumb(isInitial));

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
        syncThumb(true);
      }
    });
    ro.observe(track);

    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [syncThumb, options.length, display, mobileCollapse, size]);

  const itemRole = role === "radiogroup" ? "radio" : "tab";
  const iconSize = size === "sm" ? 13 : 14;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End") {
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
      data-active-tone={activeTone}
    >
      <span className="seg-pill-thumb" aria-hidden="true" />
      {options.map((opt, idx) => {
        const active = opt.value === value;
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
            title={opt.title ?? opt.label}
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

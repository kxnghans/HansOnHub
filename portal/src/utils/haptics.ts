/*
 * Lightweight tactile haptics helper for touch devices and delegated Portal interactions.
 * Safely no-ops when the Vibration API is unavailable or prefers-reduced-motion is enabled.
 */

export type PortalHapticKind = "tap" | "select" | "success" | "warn" | "error";

const PATTERNS: Readonly<Record<PortalHapticKind, number | number[]>> = {
  tap: 8,
  select: 12,
  success: [10, 26, 14],
  warn: [16, 22, 16],
  error: [24, 32, 24],
};

let delegated = false;

export function portalHaptic(kind: PortalHapticKind = "tap"): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return;
  }
  const pattern = PATTERNS[kind] ?? PATTERNS.tap;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Ignore browser gesture or permissions restrictions.
  }
}

/* Attach one lightweight delegated pointer listener across interactive Portal buttons, tabs, and disclosures. */
export function initPortalHaptics(): void {
  if (delegated || typeof document === "undefined") return;
  delegated = true;
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const control = event.target.closest(
        'button:not([disabled]), [role="tab"], [role="radio"], summary, input[type="checkbox"]:not([disabled])',
      );
      if (!control) return;
      const isPrimary =
        control.classList.contains("btn-primary") ||
        control.getAttribute("role") === "tab" ||
        control.getAttribute("role") === "radio";
      portalHaptic(isPrimary ? "select" : "tap");
    },
    { passive: true },
  );
}

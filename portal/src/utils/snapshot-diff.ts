import type { PortalSnapshot } from "../types";

/**
 * Deterministic deep-equality check for Portal polling snapshots so silent background
 * refreshes never replace React state or trigger DOM/layout churn when nothing changed.
 */
export function snapshotsEqual(a: PortalSnapshot, b: PortalSnapshot): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/** Deterministic equality helper for smaller polled payloads (control states, proposals). */
export function jsonEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

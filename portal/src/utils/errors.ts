/*
 * Human-friendly error mapper for Control Portal actions.
 * Strips raw database constraint, PostgREST, and JWT jargon before surfacing to operators.
 */

export function formatPortalError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "";
  const msg = raw.trim().toLowerCase();

  if (!msg) {
    return "Couldn't save this change. Please try again.";
  }

  if (
    msg.includes("idx_node_policies_active_tuple") ||
    msg.includes("duplicate key") ||
    msg.includes("unique_violation") ||
    msg.includes("unique constraint") ||
    msg.includes("23505") ||
    msg.includes("conflict")
  ) {
    return "This rule updated elsewhere. Refreshing…";
  }

  if (
    msg.includes("expired") ||
    msg.includes("already decided") ||
    msg.includes("already handled") ||
    msg.includes("missing or expired") ||
    msg.includes("no longer pending")
  ) {
    return "This request has expired or was already handled.";
  }

  if (
    msg.includes("401") ||
    msg.includes("sign in") ||
    msg.includes("jwt") ||
    msg.includes("unauthorized") ||
    msg.includes("not authenticated") ||
    msg.includes("session expired")
  ) {
    return "Your session expired. Please sign in again.";
  }

  if (msg.includes("could not refresh")) {
    return "Could not refresh devices, profiles, or clients.";
  }

  if (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network") ||
    msg.includes("load failed") ||
    msg.includes("econnrefused") ||
    msg.includes("timed out") ||
    msg.includes("timeout")
  ) {
    return "Could not reach HansOnHub. Check your connection and try again.";
  }

  return "Couldn't save this change. Please try again.";
}

export function formatAuthError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "";
  const msg = raw.trim().toLowerCase();

  if (msg.includes("invalid login credentials") || msg.includes("invalid credentials")) {
    return "Incorrect email or password. Try again.";
  }
  if (msg.includes("email not confirmed")) {
    return "Check your inbox to confirm your email before signing in.";
  }
  if (msg.includes("rate limit") || msg.includes("too many requests")) {
    return "Too many sign-in attempts. Wait a moment and try again.";
  }
  if (
    msg.includes("failed to fetch") ||
    msg.includes("network") ||
    msg.includes("load failed")
  ) {
    return "Could not reach HansOnHub. Check your connection and try again.";
  }
  return "Couldn't sign in. Check your details and try again.";
}

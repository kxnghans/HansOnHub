/*
 * Human-friendly error mapper for Control Portal actions and refreshes.
 * Strips raw database constraint, PostgREST, and JWT jargon before surfacing to operators.
 */

export function formatPortalError(err: unknown, context: "save" | "load" = "save"): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "";
  const msg = raw.trim().toLowerCase();
  const fallback =
    context === "load"
      ? "Couldn't refresh your workspace. Try again."
      : "Couldn't save that change. Try again.";

  if (!msg) {
    return fallback;
  }

  if (
    msg.includes("idx_node_policies_active_tuple") ||
    msg.includes("duplicate key") ||
    msg.includes("unique_violation") ||
    msg.includes("unique constraint") ||
    msg.includes("23505") ||
    msg.includes("conflict")
  ) {
    return "This rule changed elsewhere. Refreshing now.";
  }

  if (
    msg.includes("expired") ||
    msg.includes("already decided") ||
    msg.includes("already handled") ||
    msg.includes("missing or expired") ||
    msg.includes("no longer pending")
  ) {
    return "That request already expired or was handled.";
  }

  if (
    msg.includes("401") ||
    msg.includes("sign in") ||
    msg.includes("jwt") ||
    msg.includes("unauthorized") ||
    msg.includes("not authenticated") ||
    msg.includes("session expired")
  ) {
    return "Your session expired. Sign in again to continue.";
  }

  if (msg.includes("could not refresh")) {
    return "Couldn't load your devices, profiles, or clients. Try again.";
  }

  if (msg.includes("429") || msg.includes("rate limit") || msg.includes("too many requests")) {
    return "Too many requests right now. Wait a moment and try again.";
  }

  if (
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("service unavailable") ||
    msg.includes("bad gateway") ||
    msg.includes("gateway timeout")
  ) {
    return "HansOnHub is temporarily unavailable. Try again in a moment.";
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
    return "Couldn't reach HansOnHub. Check your connection and try again.";
  }

  return fallback;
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
    return "Wrong email or password. Try again.";
  }
  if (msg.includes("email not confirmed")) {
    return "Confirm your email from your inbox before signing in.";
  }
  if (msg.includes("rate limit") || msg.includes("too many requests")) {
    return "Too many sign-in attempts. Wait a moment and try again.";
  }
  if (
    msg.includes("failed to fetch") ||
    msg.includes("network") ||
    msg.includes("load failed")
  ) {
    return "Couldn't reach HansOnHub. Check your connection and try again.";
  }
  return "Couldn't sign in. Check your details and try again.";
}

/**
 * Bounded, non-secret visibility-recovery result shared by navigate, read_page, post-action
 * interact snapshots, sign_in and session_status. It is separate from dispatch status
 * (`executed` / ALLOWED) and never carries page text, URLs, account labels or credentials.
 */
export const VISIBILITY_EVIDENCE_CATEGORIES = [
  "browser_rejected",
  "human_verification",
  "rate_limited",
  "otp_required",
  "passkey_required",
  "account_mismatch",
] as const;
export type VisibilityEvidenceCategory = (typeof VISIBILITY_EVIDENCE_CATEGORIES)[number];

export const VISIBILITY_BLOCKERS = [
  "run_in_background_on",
  "run_in_background_off",
  "not_auto",
  "no_display",
  "protected_profile",
  "unmanaged_profile",
  "system_management_blocked",
  "approval_required",
  "human_control",
  "other_clients",
  "other_tabs_or_popup",
  "pending_write",
  "queued_operations",
  "paused",
  "restart_in_progress",
  "reconcile_incomplete",
  "cooldown",
  "transition_used",
  "already_visible",
  "restart_failed",
  "ephemeral_auth_flow",
] as const;
export type VisibilityBlocker = (typeof VISIBILITY_BLOCKERS)[number];

export type VisibilityNextAction =
  | "none"
  | "visible_browser_opened"
  | "restart_headed"
  | "operator_handoff"
  | "operator_complete"
  | "wait_or_official_api";

export interface VisibilityRecovery {
  category: VisibilityEvidenceCategory;
  /** Browser mode when the evidence was observed (after any automatic promotion: the new mode). */
  mode: "headless" | "headed" | "unknown";
  runInBackground: "auto" | "on" | "off";
  tab?: { tabId?: string; popupIndex?: number };
  /** True when a single managed-profile promotion is currently permitted. */
  eligible: boolean;
  /** True when System management is Ask and no approval is on file. */
  approvalNeeded: boolean;
  /** `used`: one promotion already happened/cooldown active; `available`: one remaining; `none`: not applicable. */
  transition: "available" | "used" | "none";
  nextAction: VisibilityNextAction;
  blocker?: VisibilityBlocker;
  /** Old -> new owned tab ids after an automatic promotion; stale element refs are invalid. */
  tabIdMap?: Record<string, string>;
  refsInvalidated?: true;
  /** `restart_from_entry`: the expiring IdP/OAuth URL was NOT replayed; reopen the site's own sign-in entry. */
  resume?: "same_url" | "restart_from_entry";
}

export type VisibilityNoticeStage = "opening" | "ready" | "human_check";

/** Bounded, non-secret notice emitted to the Portal when Auto visibility promotes a profile. */
export interface VisibilityNotice {
  id: string;
  profileId: string;
  profileLabel: string;
  stage: VisibilityNoticeStage;
  message: string;
  createdAt: string;
}

const VISIBILITY_NOTICE_STAGE_TEXT: Record<VisibilityNoticeStage, string> = {
  opening: "Opening visible browser",
  ready: "Visible browser ready",
  human_check: "Passkey or human check needed",
};

export function sanitizeVisibilityProfileLabel(raw: string): string {
  const withoutControls = Array.from(raw, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? " " : ch;
  }).join("");
  const cleaned = withoutControls
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "Profile";
  return cleaned.length > 48 ? `${cleaned.slice(0, 47).trimEnd()}…` : cleaned;
}

export function formatVisibilityNoticeMessage(
  profileLabel: string,
  stage: VisibilityNoticeStage,
): string {
  return `${sanitizeVisibilityProfileLabel(profileLabel)}: ${VISIBILITY_NOTICE_STAGE_TEXT[stage]}`;
}

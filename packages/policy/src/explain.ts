import type { ActionCategory } from "@hansonhub/contracts";
import type {
  PolicyControlKey,
  PolicyDecisionExplanation,
  PolicyEvaluationResult,
  PolicyReasonCode,
  PolicySiblingConflict,
  PolicyWinningScope,
} from "./types";

const SCOPE_PHRASE: Readonly<Record<PolicyWinningScope, string>> = {
  system: "built-in safety rules",
  default: "the default policy",
  global: "global policy",
  device: "this device's policy",
  profile: "this profile's policy",
  site: "this site's policy",
  client: "this client's policy",
  cascade: "a locked parent policy rule",
  site_policy: "this site's explicit grant",
  temporary_grant: "an active temporary grant",
};

const CONTROL_LABEL: Readonly<Record<PolicyControlKey, string>> = {
  strictMode: "Strict Mode",
  read: "Read",
  write: "Write",
  files: "Files",
  submitAndDelete: "Submit & delete",
  allowAgentsToAddSites: "Allow agents to add sites",
  agentSecretsSignIn: "Agent secrets & sign-in",
  systemManagement: "System management",
  securityConfig: "Security config",
  agentPayments: "Payments",
  internalPages: "Internal browser pages",
  popups: "Pop-ups",
};

const ACTION_LABEL: Readonly<Record<ActionCategory, string>> = {
  read: "Reading",
  scroll: "Scrolling",
  screenshot: "Screenshots",
  click: "Clicking",
  fill: "Typing",
  select: "Selecting options",
  press: "Key presses",
  submit: "Submitting or deleting",
  wait: "Waiting",
  dialog: "Handling dialogs",
  evaluate: "Evaluating page JavaScript",
  upload: "File uploads",
  download: "File downloads",
  password_change: "Password changes",
  account_delete: "Account deletion",
};

function formatConflictSuffix(conflict: PolicySiblingConflict | null): string {
  if (!conflict) {
    return "";
  }
  const loser = conflict.winner === "site" ? "client" : "site";
  return ` (this ${conflict.winner}'s ${CONTROL_LABEL[conflict.control]} rule conflicted with this ${loser}'s rule, so the more restrictive policy won)`;
}

/**
 * Generate a clear, plain-language explanation suitable for Portal UI tooltips,
 * policy previews, and audit logs.
 */
export function buildPolicyExplanation(params: {
  reasonCode: PolicyReasonCode;
  winningScope: PolicyWinningScope;
  action: ActionCategory;
  conflict?: PolicySiblingConflict | null;
}): string {
  const { reasonCode, winningScope, action, conflict = null } = params;
  const scope = SCOPE_PHRASE[winningScope];
  const actionLabel = ACTION_LABEL[action];
  const conflictSuffix = formatConflictSuffix(conflict);

  switch (reasonCode) {
    case "INVALID_URL":
      return "Access is blocked because the target URL is invalid.";
    case "UNSUPPORTED_SCHEME":
      return "Access is blocked because only http:// and https:// pages are supported.";
    case "URL_CREDENTIALS_NOT_ALLOWED":
      return "Access is blocked because URLs with embedded credentials are not allowed.";
    case "SSRF_BLOCKED":
      return "Access is blocked by built-in network safety rules for local and private addresses.";
    case "NODES_PAUSED":
      return "Access is paused across all nodes until you resume.";
    case "CLIENT_REVOKED":
      return "Access is blocked because this client has been revoked.";
    case "CLIENT_DISABLED":
      return "Access is blocked because this client is disabled.";
    case "HARD_BLOCKED":
      return `${actionLabel} is permanently blocked by ${scope}.`;
    case "CASCADE_LOCKED_BLOCK":
      return `${actionLabel} is blocked by ${scope} and cannot be overridden by lower scopes.`;
    case "READ_DISABLED":
      return `Read is disabled by ${scope}${conflictSuffix}.`;
    case "READ_NOT_ALLOWED":
      return `Read is disabled by ${scope}.`;
    case "PROFILE_PROTECTED":
      return "This profile is protected, so access requires an explicit site grant.";
    case "ORIGIN_NOT_ALLOWED":
      return `This site is blocked because Strict Mode is enabled by ${scope}${conflictSuffix} and no site grant matches.`;
    case "SCREENSHOT_BLOCKED":
      return `Screenshots are blocked by ${scope}.`;
    case "ACTION_BLOCKED":
      return `${actionLabel} is blocked by ${scope}.`;
    case "WRITE_DISABLED":
      return `Write is disabled by ${scope}${conflictSuffix}.`;
    case "FILES_DISABLED":
      return `Files is disabled by ${scope}${conflictSuffix}.`;
    case "ADVANCED_CLIENT_REQUIRED":
      return `${actionLabel} requires Advanced client enrollment.`;
    case "INTERACTION_DENIED":
      return `${actionLabel} is denied by ${scope}.`;
    case "APPROVAL_REQUIRED":
      return `${actionLabel} requires operator approval under ${scope}${conflictSuffix}.`;
    case "POPUPS_BLOCKED":
      return `Pop-ups are blocked by ${scope}${conflictSuffix}.`;
    case "POPUPS_ASK_REQUIRED":
      return `Opening this pop-up requires operator approval under ${scope}${conflictSuffix}.`;
    case "TEMPORARY_GRANT_ALLOWED":
      return `${actionLabel} is allowed by ${scope}.`;
    case "OPT_OUT_READ_ALLOW":
      return `Read is allowed by default under opt-out mode (${scope}).`;
    case "ALLOWED":
      return `${actionLabel} is allowed by ${scope}.`;
  }
}

/**
 * Project a full `PolicyEvaluationResult` into a compact, UI-ready explanation DTO.
 */
export function explainPolicyDecision(
  result: Pick<PolicyEvaluationResult, "reasonCode" | "winningScope" | "explanation" | "conflict">,
): PolicyDecisionExplanation {
  return {
    reasonCode: result.reasonCode,
    winningScope: result.winningScope,
    explanation: result.explanation,
    conflict: result.conflict,
  };
}

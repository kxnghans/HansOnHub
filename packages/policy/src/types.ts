import type {
  ActionCategory,
  ActionRuleMap,
  Controls,
  InteractMode,
  PermissionTier,
  PolicyCascadeRule,
  PopupDecision,
  ResolvedControls,
  TriStateControlMode,
} from "@hansonhub/contracts";

/** Scope levels in the HansOnHub inheritance model (`Global -> Device -> Profile -> Site / Client`). */
export type PolicyInheritanceScope =
  | "default"
  | "global"
  | "device"
  | "profile"
  | "site"
  | "client";

export type PolicyWinningScope =
  | "system"
  | PolicyInheritanceScope
  | "cascade"
  | "site_policy"
  | "temporary_grant";

export type PolicyControlKey =
  | "strictMode"
  | "read"
  | "write"
  | "files"
  | "submitAndDelete"
  | "allowAgentsToAddSites"
  | "agentSecretsSignIn"
  | "systemManagement"
  | "securityConfig"
  | "agentPayments"
  | "internalPages"
  | "popups";

export type PolicyControlValue = boolean | TriStateControlMode | PopupDecision;

/** Recorded when sibling `Site` and `Client` scopes both override the same control and disagree. */
export interface PolicySiblingConflict {
  readonly control: PolicyControlKey;
  readonly siteValue: PolicyControlValue;
  readonly clientValue: PolicyControlValue;
  readonly winningValue: PolicyControlValue;
  readonly winner: "site" | "client";
}

export interface ControlProvenanceEntry {
  readonly value: PolicyControlValue;
  readonly sourceScope: PolicyInheritanceScope;
  readonly conflict: PolicySiblingConflict | null;
}

export type ControlProvenanceMap = Readonly<Record<PolicyControlKey, ControlProvenanceEntry>>;

export interface ResolvedPolicyControls {
  readonly controls: ResolvedControls;
  readonly matchedSiteKey: string | null;
  readonly provenance: ControlProvenanceMap;
  readonly conflicts: readonly PolicySiblingConflict[];
}

export interface PolicySiteGrant {
  readonly id?: string | null;
  readonly readAllowed: boolean;
  readonly interactMode?: InteractMode;
  readonly actionRules?: ActionRuleMap;
  readonly grantedBy?: "agent" | "operator";
  readonly expiresAt?: string | null;
  readonly revokedAt?: string | null;
}

export interface PolicyTemporaryGrant {
  readonly id: string;
  readonly clientId: string;
  readonly profileId: string;
  readonly origin?: string | null;
  readonly categories?: readonly ActionCategory[];
  readonly expiresAt: string;
  readonly remaining?: number;
}

export type PolicyReasonCode =
  | "INVALID_URL"
  | "UNSUPPORTED_SCHEME"
  | "URL_CREDENTIALS_NOT_ALLOWED"
  | "SSRF_BLOCKED"
  | "NODES_PAUSED"
  | "CLIENT_REVOKED"
  | "CLIENT_DISABLED"
  | "HARD_BLOCKED"
  | "CASCADE_LOCKED_BLOCK"
  | "READ_DISABLED"
  | "READ_NOT_ALLOWED"
  | "PROFILE_PROTECTED"
  | "ORIGIN_NOT_ALLOWED"
  | "SCREENSHOT_BLOCKED"
  | "ACTION_BLOCKED"
  | "WRITE_DISABLED"
  | "FILES_DISABLED"
  | "ADVANCED_CLIENT_REQUIRED"
  | "INTERACTION_DENIED"
  | "APPROVAL_REQUIRED"
  | "POPUPS_BLOCKED"
  | "POPUPS_ASK_REQUIRED"
  | "TEMPORARY_GRANT_ALLOWED"
  | "OPT_OUT_READ_ALLOW"
  | "ALLOWED";

export interface PolicyEvaluationTarget {
  readonly profileId: string;
  readonly origin: string;
  readonly clientId: string;
}

export interface PolicyEvaluationInput {
  readonly controls: Controls;
  readonly target: PolicyEvaluationTarget;
  readonly action: ActionCategory;
  /** Optional ISO-8601 timestamp used for deterministic expiry evaluation. */
  readonly now?: string;
  readonly nodeId?: string | null;
  readonly globalPaused?: boolean;
  readonly clientRevoked?: boolean;
  readonly profileProtected?: boolean;
  readonly allowLoopback?: boolean;
  readonly sitePolicy?: PolicySiteGrant | null;
  readonly cascadeRules?: readonly PolicyCascadeRule[];
  readonly temporaryGrants?: readonly PolicyTemporaryGrant[];
  readonly defaultActionRules?: ActionRuleMap;
}

export interface PolicyDecisionExplanation {
  readonly reasonCode: PolicyReasonCode;
  readonly winningScope: PolicyWinningScope;
  readonly explanation: string;
  readonly conflict: PolicySiblingConflict | null;
}

export interface PolicyEvaluationResult extends PolicyDecisionExplanation {
  readonly allowed: boolean;
  readonly requiresApproval: boolean;
  readonly tier: PermissionTier;
  readonly policyId: string | null;
  readonly origin: string | null;
  readonly action: ActionCategory;
  readonly provenance: ControlProvenanceMap;
}

export type PopupContextKind =
  | "same_origin"
  | "user_gesture"
  | "auth_idp"
  | "third_party"
  | "unsolicited";

export interface PopupPolicyEvaluationInput {
  readonly controls: Controls;
  readonly target: PolicyEvaluationTarget;
  readonly popupContext?: PopupContextKind;
  readonly globalPaused?: boolean;
  readonly clientRevoked?: boolean;
  readonly profileProtected?: boolean;
  readonly allowLoopback?: boolean;
  readonly sitePolicy?: PolicySiteGrant | null;
}

export interface PopupPolicyEvaluationResult extends PolicyDecisionExplanation {
  readonly mode: PopupDecision;
  readonly allowed: boolean;
  readonly requiresApproval: boolean;
  readonly tier: PermissionTier;
  readonly origin: string | null;
  readonly provenance: ControlProvenanceMap;
}

/** Shared daemon/Portal return shape for `PolicyEvaluator.evaluatePopups`. */
export interface PopupPolicyDecision {
  readonly mode: PopupDecision;
  readonly allowed: boolean;
  readonly requiresApproval: boolean;
  readonly reasonCode: string;
  readonly origin: string | null;
  readonly winningScope: PolicyWinningScope;
  readonly explanation: string;
  readonly conflict: PolicySiblingConflict | null;
}

import { z } from "zod";
import {
  ActionRuleMapSchema,
  InteractModeSchema,
  SafeIdentifierSchema,
  isLoopbackOriginsAllowed as isLoopbackOriginsAllowedPure,
  isSsrfBlockedHostname as isSsrfBlockedHostnamePure,
  parseCanonicalOrigin as parseCanonicalOriginPure,
  parseWebSocketCanonicalOrigin as parseWebSocketCanonicalOriginPure,
} from "@hansonhub/contracts/schemas";
import { parsePolicyOrigin } from "./origin-scope";

export {
  type HansonErrorCode,
  HansonError,
  isHansonError,
  type SsrfHostClassification,
  isAbsoluteFilesystemPath,
  classifySsrfHostname,
  parseLoopbackCdpUrl,
  SafeIdentifierSchema,
  DisplayNameSchema,
  InteractModeSchema,
  ProfileBrowseModeSchema,
  ClientScopeModeSchema,
  PermissionTierSchema,
  CanonicalPermissionTierSchema,
  ApprovalDecisionSchema,
  type ApprovalDecision,
  ApprovalStatusSchema,
  ProposalStatusSchema,
  type ProposalStatus,
  VaultHealthStateSchema,
  ActionCategorySchema,
  ProposableActionCategorySchema,
  ActionRuleMapSchema,
  KeyModifierSchema,
  NavigateActionSchema,
  FormFieldInputSchema,
  InteractActionTypeSchema,
  HttpUrlInputSchema,
  CreateProfileInputSchema,
  UpdateProfileInputSchema,
  ProfileDirectorySchema,
  DefaultBrowserSelectorSchema,
  AttachProfileInputSchema,
  LaunchProfileInputSchema,
  CreateClientInputSchema,
  UpdateClientScopeInputSchema,
  PauseNodesInputSchema,
  PatchPolicyByIdInputSchema,
  ApplyCompanionPresetInputSchema,
  UpdateDefaultActionRulesInputSchema,
  TelemetryUpdateInputSchema,
  ResetGuestDataInputSchema,
  ReadPageInputSchema,
  InspectPageInputSchema,
  ScreenshotInputSchema,
  InteractToolInputShape,
  InteractInputSchema,
  NavigateInputSchema,
  DAEMON_LOG_SCOPES,
  type DaemonLogScope,
  DaemonLogScopeSchema,
  DAEMON_LOG_MAX_LIMIT,
  DAEMON_LOG_MAX_SINCE_MINUTES,
  ReadDaemonLogsInputSchema,
  type ReadDaemonLogsInput,
} from "@hansonhub/contracts/schemas";

/** Return true only when explicit local dev/E2E loopback opt-in is active. */
export function isLoopbackOriginsAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return isLoopbackOriginsAllowedPure(env);
}

/** Return true when `hostname` is blocked by default SSRF rules (honoring `HANSONHUB_ALLOW_LOOPBACK_ORIGINS`). */
export function isSsrfBlockedHostname(
  hostname: string,
  options?: { allowLoopback?: boolean },
): boolean {
  return isSsrfBlockedHostnamePure(hostname, {
    allowLoopback: options?.allowLoopback ?? isLoopbackOriginsAllowed(),
  });
}

/** Parse canonical http/https origin, honoring `HANSONHUB_ALLOW_LOOPBACK_ORIGINS` when unspecified. */
export function parseCanonicalOrigin(
  input: string,
  options?: { allowLoopback?: boolean },
): string {
  return parseCanonicalOriginPure(input, {
    allowLoopback: options?.allowLoopback ?? isLoopbackOriginsAllowed(),
  });
}

/** Parse canonical ws/wss/http/https origin, honoring `HANSONHUB_ALLOW_LOOPBACK_ORIGINS` when unspecified. */
export function parseWebSocketCanonicalOrigin(
  input: string,
  options?: { allowLoopback?: boolean },
): string {
  return parseWebSocketCanonicalOriginPure(input, {
    allowLoopback: options?.allowLoopback ?? isLoopbackOriginsAllowed(),
  });
}

export const OriginInputSchema = z.string().trim().min(1).transform((raw, ctx) => {
  try {
    return parseCanonicalOrigin(raw);
  } catch (err) {
    ctx.addIssue({
      code: "custom",
      message: err instanceof Error ? err.message : "Invalid origin",
    });
    return z.NEVER;
  }
});

/** Accepts exact canonical origins or canonical wildcard base-domain origins (`https://*.example.com`). */
export const PolicyOriginInputSchema = z.string().trim().min(1).transform((raw, ctx) => {
  try {
    return parsePolicyOrigin(raw);
  } catch (err) {
    ctx.addIssue({
      code: "custom",
      message: err instanceof Error ? err.message : "Invalid policy origin",
    });
    return z.NEVER;
  }
});

export const ClearCookiesInputSchema = z.object({
  origin: OriginInputSchema,
});

export const GrantPolicyInputSchema = z.object({
  clientId: z.string().trim().min(1),
  profileId: SafeIdentifierSchema,
  origin: PolicyOriginInputSchema,
  readAllowed: z.boolean().default(true),
  interactMode: InteractModeSchema.default("deny"),
  actionRules: ActionRuleMapSchema.optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

export const UpdatePolicyTierInputSchema = z.object({
  clientId: z.string().trim().min(1),
  profileId: SafeIdentifierSchema,
  origin: PolicyOriginInputSchema,
  readAllowed: z.boolean().default(true),
  interactMode: InteractModeSchema,
  actionRules: ActionRuleMapSchema.optional(),
});

export const RevokePolicyInputSchema = z.object({
  clientId: z.string().trim().min(1),
  profileId: SafeIdentifierSchema,
  origin: PolicyOriginInputSchema,
});

export const SessionStatusInputSchema = z.object({
  waitForChallenge: SafeIdentifierSchema.optional(),
  profileId: SafeIdentifierSchema,
  origin: OriginInputSchema.optional(),
  tabId: SafeIdentifierSchema.optional(),
  popupIndex: z.number().int().min(0).max(16).optional(),
  expectedAccount: z.string().trim().min(1).max(160).optional(),
});

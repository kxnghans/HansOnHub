import { randomUUID } from "node:crypto";
import type { PopupDecision } from "@hansonhub/contracts/controls";
import {
  SAVE_TO_VAULT_PROVIDERS,
  type SaveToVaultProviderId,
  type SaveToVaultStatus,
} from "@hansonhub/contracts/agent-secrets";
import {
  TAKEOVER_DIALOG_TYPES,
  type BrowserPermissionPrompt,
  type TakeoverDialogPrompt,
  type TakeoverDialogType,
} from "@hansonhub/contracts/relay-protocol";
import type { PopupContextKind, PopupPolicyDecision } from "@hansonhub/policy";
import { HansonError, parseCanonicalOrigin } from "../contracts";

/** Strict allowlist of CDP `Browser.setPermission` names safe for policy-gated control. */
export const ALLOWED_BROWSER_PERMISSIONS = [
  "geolocation",
  "notifications",
  "clipboardReadWrite",
  "clipboardSanitizedWrite",
  "videoCapture",
  "audioCapture",
  "midi",
  "midiSysex",
  "sensors",
  "displayCapture",
  "idleDetection",
  "localFonts",
  "periodicBackgroundSync",
  "backgroundSync",
] as const;

export type AllowedBrowserPermission = (typeof ALLOWED_BROWSER_PERMISSIONS)[number];
export type BrowserPermissionSetting = "granted" | "denied" | "prompt";

const ALLOWED_PERMISSION_SET: ReadonlySet<string> = new Set<string>(ALLOWED_BROWSER_PERMISSIONS);
const ALLOWED_SETTING_SET: ReadonlySet<string> = new Set<string>(["granted", "denied", "prompt"]);
const TAKEOVER_DIALOG_TYPE_SET: ReadonlySet<string> = new Set<string>(TAKEOVER_DIALOG_TYPES);

/** Sensitive permissions escalated for human confirmation under `auto` instead of silently dismissed. */
export const SENSITIVE_BROWSER_PERMISSIONS: ReadonlySet<AllowedBrowserPermission> = new Set<AllowedBrowserPermission>([
  "geolocation",
  "videoCapture",
  "audioCapture",
  "clipboardReadWrite",
  "displayCapture",
  "midiSysex",
  "localFonts",
]);

/** Local external vault adapters allowed for operator-approved "Save to vault" handoffs. */
export const ALLOWED_SAVE_TO_VAULT_PROVIDERS = SAVE_TO_VAULT_PROVIDERS;

export type SaveToVaultProvider = SaveToVaultProviderId;
const ALLOWED_VAULT_PROVIDER_SET: ReadonlySet<string> = new Set<string>(ALLOWED_SAVE_TO_VAULT_PROVIDERS);

/** Minimal structural CDP session contract compatible with Playwright's `CDPSession`. */
export interface PermissionCdpSession {
  send(
    method: "Browser.setPermission",
    params: {
      origin: string;
      permission: { name: string };
      setting: BrowserPermissionSetting;
    },
  ): Promise<unknown>;
}

/** Minimal evaluator surface matching `PolicyEvaluator.evaluatePopups` without circular imports. */
export interface PopupPolicyEvaluatorLike {
  evaluatePopups(
    clientId: string,
    profileId: string,
    originInput: string,
    options?: { popupContext?: PopupContextKind; allowLoopback?: boolean },
  ): PopupPolicyDecision;
}

export interface AppliedBrowserPermission {
  origin: string;
  permission: AllowedBrowserPermission;
  setting: BrowserPermissionSetting;
}

export function isAllowedBrowserPermission(value: string): value is AllowedBrowserPermission {
  return ALLOWED_PERMISSION_SET.has(value);
}

export function isSensitiveBrowserPermission(permission: AllowedBrowserPermission): boolean {
  return SENSITIVE_BROWSER_PERMISSIONS.has(permission);
}

export function normalizeTakeoverDialogType(rawType: string): TakeoverDialogType {
  return TAKEOVER_DIALOG_TYPE_SET.has(rawType) ? (rawType as TakeoverDialogType) : "alert";
}

function normalizePermissionOrigin(origin: string, allowLoopback = false): string {
  try {
    return parseCanonicalOrigin(origin, { allowLoopback });
  } catch {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Browser permission origin must be a valid canonical http(s) origin.",
      { reasonCode: "INVALID_PERMISSION_ORIGIN" },
    );
  }
}

/**
 * Safe wrapper around CDP `Browser.setPermission`.
 * Enforces canonical origin parsing, strict permission name allowlist, and explicit setting enum.
 */
export async function applyBrowserPermission(
  cdp: PermissionCdpSession,
  origin: string,
  permission: string,
  setting: BrowserPermissionSetting,
  options?: { allowLoopback?: boolean },
): Promise<AppliedBrowserPermission> {
  const canonicalOrigin = normalizePermissionOrigin(origin, options?.allowLoopback === true);
  if (!isAllowedBrowserPermission(permission)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Unsupported browser permission "${permission}".`,
      { reasonCode: "UNSUPPORTED_BROWSER_PERMISSION" },
    );
  }
  if (!ALLOWED_SETTING_SET.has(setting)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Unsupported browser permission setting "${setting}".`,
      { reasonCode: "INVALID_PERMISSION_SETTING" },
    );
  }

  await cdp.send("Browser.setPermission", {
    origin: canonicalOrigin,
    permission: { name: permission === "videoCapture" ? "camera" : permission === "audioCapture" ? "microphone" : permission },
    setting,
  });

  return {
    origin: canonicalOrigin,
    permission,
    setting,
  };
}

export type BrowserPermissionRoute =
  | {
      outcome: "deny";
      decisionMode: PopupDecision;
      setting: "denied";
      origin: string | null;
      reasonCode: string;
    }
  | {
      outcome: "allow";
      decisionMode: PopupDecision;
      setting: "prompt";
      origin: string;
      reasonCode: string;
    }
  | {
      outcome: "escalate";
      target: "portal_live" | "agent_or_portal";
      decisionMode: PopupDecision;
      prompt: BrowserPermissionPrompt;
      reasonCode: string;
    };

/**
 * Route a browser permission prompt according to the effective `Pop-ups` policy (`auto | allow | ask | block`).
 * - `block`: daemon denies silently.
 * - Active Take Over (non-`block`): relays live directly to the Portal overlay without an agent hop.
 * - `ask`: escalates every prompt verbatim with unmodified origin and permission name.
 * - `allow`: lets the prompt proceed without silently auto-granting hardware permissions.
 * - `auto`: denies routine nags silently; escalates sensitive permissions (`geolocation`, camera, mic, clipboard, display).
 */
export function routeBrowserPermissionPrompt(params: {
  policy: PopupPolicyEvaluatorLike;
  clientId: string;
  profileId: string;
  origin: string;
  permission: string;
  takeoverActive?: boolean;
  popupContext?: PopupContextKind;
  allowLoopback?: boolean;
  promptId?: string;
}): BrowserPermissionRoute {
  if (!isAllowedBrowserPermission(params.permission)) {
    return {
      outcome: "deny",
      decisionMode: "block",
      setting: "denied",
      origin: null,
      reasonCode: "UNSUPPORTED_BROWSER_PERMISSION",
    };
  }

  const decision = params.policy.evaluatePopups(params.clientId, params.profileId, params.origin, {
    popupContext: params.popupContext,
    allowLoopback: params.allowLoopback,
  });

  if (decision.mode === "block" || !decision.origin) {
    return {
      outcome: "deny",
      decisionMode: "block",
      setting: "denied",
      origin: decision.origin,
      reasonCode: decision.reasonCode,
    };
  }

  const prompt: BrowserPermissionPrompt = {
    promptId: params.promptId ?? `perm_${randomUUID()}`,
    permission: params.permission,
    origin: decision.origin,
    decisionMode: decision.mode,
  };

  if (params.takeoverActive === true) {
    return {
      outcome: "escalate",
      target: "portal_live",
      decisionMode: decision.mode,
      prompt,
      reasonCode: "TAKEOVER_LIVE_PERMISSION_PROMPT",
    };
  }

  if (decision.mode === "ask") {
    return {
      outcome: "escalate",
      target: "agent_or_portal",
      decisionMode: "ask",
      prompt,
      reasonCode: decision.reasonCode,
    };
  }

  if (decision.mode === "allow") {
    return {
      outcome: "allow",
      decisionMode: "allow",
      setting: "prompt",
      origin: decision.origin,
      reasonCode: decision.reasonCode,
    };
  }

  // `auto`: escalate sensitive permissions verbatim; silently deny routine nag permissions.
  if (isSensitiveBrowserPermission(params.permission)) {
    return {
      outcome: "escalate",
      target: "agent_or_portal",
      decisionMode: "auto",
      prompt,
      reasonCode: "SENSITIVE_PERMISSION_ESCALATED",
    };
  }

  return {
    outcome: "deny",
    decisionMode: "auto",
    setting: "denied",
    origin: decision.origin,
    reasonCode: "ROUTINE_PERMISSION_DISMISSED",
  };
}

export type TakeoverDialogRoute =
  | {
      outcome: "dismiss";
      decisionMode: PopupDecision;
      dialogId: string;
      reasonCode: string;
    }
  | {
      outcome: "allow";
      decisionMode: PopupDecision;
      prompt: TakeoverDialogPrompt;
      reasonCode: string;
    }
  | {
      outcome: "escalate";
      target: "portal_live" | "agent_or_portal";
      decisionMode: PopupDecision;
      prompt: TakeoverDialogPrompt;
      reasonCode: string;
    };

/**
 * Route an active JavaScript dialog (`alert`, `confirm`, `prompt`, `beforeunload`) using `Pop-ups` policy.
 * Always preserves verbatim site `origin`, `message`, and `defaultValue` (zero prompt rewriting/injection).
 */
export function routeTakeoverDialogPrompt(params: {
  policy: PopupPolicyEvaluatorLike;
  clientId: string;
  profileId: string;
  dialog: TakeoverDialogPrompt;
  takeoverActive?: boolean;
  popupContext?: PopupContextKind;
  allowLoopback?: boolean;
}): TakeoverDialogRoute {
  const decision = params.policy.evaluatePopups(params.clientId, params.profileId, params.dialog.origin, {
    popupContext: params.popupContext,
    allowLoopback: params.allowLoopback,
  });

  const verbatimPrompt: TakeoverDialogPrompt = {
    dialogId: params.dialog.dialogId,
    dialogType: normalizeTakeoverDialogType(params.dialog.dialogType),
    origin: decision.origin ?? params.dialog.origin,
    message: params.dialog.message,
    ...(params.dialog.defaultValue !== undefined ? { defaultValue: params.dialog.defaultValue } : {}),
  };

  if (decision.mode === "block") {
    return {
      outcome: "dismiss",
      decisionMode: "block",
      dialogId: verbatimPrompt.dialogId,
      reasonCode: decision.reasonCode,
    };
  }

  if (params.takeoverActive === true) {
    return {
      outcome: "escalate",
      target: "portal_live",
      decisionMode: decision.mode,
      prompt: verbatimPrompt,
      reasonCode: "TAKEOVER_LIVE_DIALOG_PROMPT",
    };
  }

  if (decision.mode === "ask") {
    return {
      outcome: "escalate",
      target: "agent_or_portal",
      decisionMode: "ask",
      prompt: verbatimPrompt,
      reasonCode: decision.reasonCode,
    };
  }

  if (decision.mode === "allow") {
    return {
      outcome: "allow",
      decisionMode: "allow",
      prompt: verbatimPrompt,
      reasonCode: decision.reasonCode,
    };
  }

  // `auto`: silently dismiss simple `alert` nags; escalate `confirm` / `prompt` / `beforeunload`.
  if (verbatimPrompt.dialogType === "alert") {
    return {
      outcome: "dismiss",
      decisionMode: "auto",
      dialogId: verbatimPrompt.dialogId,
      reasonCode: "ROUTINE_ALERT_DISMISSED",
    };
  }

  return {
    outcome: "escalate",
    target: "agent_or_portal",
    decisionMode: "auto",
    prompt: verbatimPrompt,
    reasonCode: "INTERACTIVE_DIALOG_ESCALATED",
  };
}

export type { SaveToVaultStatus };

export const OPAQUE_SAVE_RECEIPT_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export interface SaveToVaultEntry {
  origin: string;
  username: string;
  secretValue: string;
  accountLabel?: string;
}

export interface SaveToVaultWriteResult {
  saved: boolean;
  status?: SaveToVaultStatus;
  receipt?: string;
  errorCode?: string;
  itemRef?: string;
}

export interface SaveToVaultAdapter {
  readonly provider: SaveToVaultProvider;
  readonly targetId?: string;
  readonly destinationLabel?: string;
  readonly configDigest?: string;
  writeEntry(entry: SaveToVaultEntry): Promise<SaveToVaultWriteResult>;
}

export interface SaveToVaultHandoffResult {
  saved: boolean;
  status: SaveToVaultStatus;
  provider: SaveToVaultProvider;
  origin: string;
  accountLabel: string;
  receipt?: string;
  errorCode?: string;
  itemRef?: string;
}

/**
 * Operator-approved local handoff to save credentials strictly into a configured local vault adapter
 * (Bitwarden, 1Password, Infisical, KeePassXC, CLI, or MCP adapter).
 * Never writes to Chrome's built-in password manager and never echoes secret values back to callers or LLMs.
 */
export async function executeSaveToVaultHandoff(params: {
  adapter: SaveToVaultAdapter;
  operatorApproved: boolean;
  origin: string;
  username: string;
  secretValue: string;
  accountLabel?: string;
}): Promise<SaveToVaultHandoffResult> {
  if (params.operatorApproved !== true) {
    throw new HansonError(
      "FORBIDDEN",
      "Saving credentials to a local vault requires explicit operator approval.",
      { reasonCode: "SAVE_TO_VAULT_APPROVAL_REQUIRED" },
    );
  }
  if (!ALLOWED_VAULT_PROVIDER_SET.has(params.adapter.provider)) {
    throw new HansonError(
      "FORBIDDEN",
      "Credentials can only be saved to a configured local vault adapter, never the browser password manager.",
      { reasonCode: "UNSUPPORTED_VAULT_PROVIDER" },
    );
  }

  const canonicalOrigin = normalizePermissionOrigin(params.origin, false);
  if (!canonicalOrigin.startsWith("https://")) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Save to vault requires an HTTPS origin.",
      { reasonCode: "HTTPS_REQUIRED" },
    );
  }

  const username = params.username.trim();
  if (!username || !params.secretValue) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Both username and secret value are required to save a vault entry.",
      { reasonCode: "MISSING_VAULT_ENTRY_FIELDS" },
    );
  }

  const accountLabel = params.accountLabel?.trim() || `${new URL(canonicalOrigin).hostname} (${username})`;
  const entry: SaveToVaultEntry = {
    origin: canonicalOrigin,
    username,
    secretValue: params.secretValue,
    accountLabel,
  };

  try {
    const result = await params.adapter.writeEntry(entry);
    const status: SaveToVaultStatus =
      result.status === "saved" || result.status === "failed" || result.status === "unknown"
        ? result.status
        : result.saved === true
          ? "saved"
          : "failed";
    const receipt =
      typeof result.receipt === "string" && OPAQUE_SAVE_RECEIPT_PATTERN.test(result.receipt)
        ? result.receipt
        : undefined;
    const errorCode =
      typeof result.errorCode === "string" && OPAQUE_SAVE_RECEIPT_PATTERN.test(result.errorCode)
        ? result.errorCode
        : undefined;
    return {
      saved: status === "saved",
      status,
      provider: params.adapter.provider,
      origin: canonicalOrigin,
      accountLabel,
      ...(receipt ? { receipt } : {}),
      ...(errorCode ? { errorCode } : {}),
      ...(result.itemRef ? { itemRef: result.itemRef } : {}),
    };
  } finally {
    // Clear the ephemeral secret reference on the handoff object immediately after adapter execution.
    entry.secretValue = "";
  }
}

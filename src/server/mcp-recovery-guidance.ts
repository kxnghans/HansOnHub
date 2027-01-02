import { vaultState } from "@hansonhub/contracts/provider-issues";
import type { AgentAuthBlockerPayload, VisibleAuthOption } from "../contracts/agent-secrets";
import type { DetectedVaultSummary } from "../contracts/types";
import type { VisibilityBlocker, VisibilityRecovery } from "../contracts";

export type VaultHint = {
  connected: boolean;
  providers: string[];
  hasBoundLogin: boolean;
  /** Count of scoped descriptors observed in the latest explicit, still-valid lookup. */
  folderKeyCount: number;
};

const PROVIDER_IDS = ["infisical", "1password", "bitwarden", "keepassxc"] as const;

export function verifiedVaultProviders(summaries: readonly DetectedVaultSummary[]): string[] {
  const verified = summaries.filter(s => vaultState(s, true) === "ready");
  return [
    ...PROVIDER_IDS.filter(id => verified.some(s => s.id === id && !s.custom)),
    ...(verified.some(s => s.custom) ? ["custom"] : []),
  ];
}

const HEADLESS_HOSTILE_IDP_ORIGINS = new Set([
  "https://accounts.google.com",
  "https://appleid.apple.com",
  "https://idmsa.apple.com",
  "https://appstoreconnect.apple.com",
]);

export function authReadSteps(
  hint: VaultHint,
  canLookUp: boolean,
  canSubmitOtp: boolean,
  canTakeOver: boolean,
  context?: { origin?: string; headless?: boolean | null },
): string[] {
  const isHeadlessHostileIdp =
    typeof context?.origin === "string" &&
    HEADLESS_HOSTILE_IDP_ORIGINS.has(context.origin.toLowerCase());
  const needsHeadedIdp = context?.headless === true && isHeadlessHostileIdp;

  const firstStep = canLookUp
    ? needsHeadedIdp
      ? "Call list_vault_accounts(origin, query?) -> sign_in(account_handle, tabId). On headless_rejected, switch once via restart_profile(mode: 'headed') if sole holder and retry."
      : hint.hasBoundLogin
        ? "Call list_vault_accounts(origin, query?) -> sign_in(account_handle, tabId), or advance non-secret steps (email + Next, SSO buttons, 'Use another account', 'Try another way' / 'Use password')."
        : isHeadlessHostileIdp
          ? "Call list_vault_accounts(origin, query?) -> sign_in(account_handle, tabId), or advance non-secret steps ('Use another account', email + Next, 'Try another way' / 'Use password', or 2FA method picker)."
          : hint.providers.includes("bitwarden")
            ? "Call list_vault_accounts(origin, query?) first (Bitwarden/1Password/Infisical discover bound & non-domain items) -> sign_in(account_handle, tabId), or click a federated SSO button (Continue with Google, GitHub, Apple, or SSO)."
            : "Call list_vault_accounts(origin, query?) or click a federated SSO button (Continue with Google, GitHub, Apple, or SSO), then sign_in on the IdP."
    : null;

  return [
    ...(firstStep ? [firstStep] : []),
    canSubmitOtp
      ? "On 2FA, advance method pickers ('Try another way', 'Tap Yes on your phone or tablet', Authenticator, Email/SMS); once an OTP/QR/push card is active, let the operator respond in Portal (or submit_otp with an authorized encrypted response)."
      : "On 2FA, advance method pickers ('Try another way', 'Tap Yes on your phone or tablet', Authenticator, Email/SMS); once an active challenge appears, let the operator respond in Portal.",
    ...(canTakeOver ? ["Use takeoverUrl last if the operator needs to finish sign-in."] : []),
  ];
}

const VISIBLE_AUTH_OPTIONS: readonly VisibleAuthOption[] = [
  "try_another_way", "try_signing_in_another_way", "use_password", "email_code", "send_sms",
];

export function authOutcomeGuidance(
  outcome: AgentAuthBlockerPayload,
  canSubmitOtp: boolean,
  context?: { headless?: boolean | null },
): { available_auth_options?: VisibleAuthOption[]; recommended_next_steps?: string[] } {
  // Filter even runtime internals. The new MCP fields may never include DOM text, account labels, or values.
  const options = VISIBLE_AUTH_OPTIONS.filter(value => outcome.available_auth_options?.includes(value));
  const takeover = "Use takeover_url only if the operator needs to finish sign-in.";
  if (outcome.status === "verification_required") {
    return { recommended_next_steps: [
      "Continue in this tab with read_page and interact. Select the operator’s preferred verification method, then check for an active challenge. Do not resubmit credentials.",
    ] };
  }
  if (outcome.status === "captcha_required") {
    return { recommended_next_steps: ["Hand the verification back to the operator via takeover_url."] };
  }
  if (outcome.status === "consent_required") {
    return {
      recommended_next_steps: [
        "Operator 1-tap confirmation is pending in Portal Notifications for challenge_id. Ask the operator to approve it, then retry once with challenge_id.",
        takeover,
      ],
    };
  }
  if (outcome.status === "vault_locked") {
    return {
      recommended_next_steps: [
        "The local vault is locked on the host machine. Ask the operator to unlock it, or use takeover_url to sign in directly.",
      ],
    };
  }
  if (outcome.status === "multi_account") {
    return {
      recommended_next_steps: [
        "Multiple origin-bound logins match this origin. Ask the operator in chat which account_handle to use, then call sign_in with that handle.",
      ],
    };
  }
  if (outcome.status === "secret_selection_required") {
    return {
      recommended_next_steps: [
        "Multiple vault secrets match this origin. Ask the operator in chat which secret_handle to use, then call insert_secret with that handle.",
      ],
    };
  }
  if (outcome.status === "otp_required") {
    return { ...(options.length ? { available_auth_options: options } : {}), recommended_next_steps: [
      canSubmitOtp
        ? "Ask the operator to respond in the Portal challenge card, or use submit_otp only with an authorized encrypted response."
        : "Ask the operator to respond in the Portal challenge card.",
      takeover,
    ] };
  }
  if (outcome.status === "qr_required" || outcome.status === "push_approval_required") {
    return { recommended_next_steps: outcome.challenge_id
      ? ["Ask the operator to review the active challenge in the Portal; do not open raw QR payloads.", takeover]
      : [takeover] };
  }
  if (options.length && (outcome.status === "blocked" || outcome.status === "passkey_required")) {
    const hasPasswordPath = options.some(
      (opt) => opt === "try_another_way" || opt === "try_signing_in_another_way" || opt === "use_password",
    );
    return {
      available_auth_options: options,
      recommended_next_steps: hasPasswordPath
        ? [
            "Agents cannot complete OS/device passkeys directly. Use read_page and interact to click 'Try another way' -> 'Use password' (or choose a remote 2FA method like 'Tap Yes on your phone or tablet' / Authenticator), then call sign_in so the bound vault password and active 2FA flow run automatically.",
            "If no password or remote 2FA option is available or the operator prefers another method, ask them to choose or finish via takeover_url; never request codes in chat.",
            takeover,
          ]
        : [
            "Use read_page to confirm the available choices. Ask the operator to choose an alternative; never request verification codes in chat.",
            "For a user-approved password option, follow the normal interact and sign_in policies.",
            takeover,
          ],
    };
  }
  if (outcome.status === "blocked" && outcome.headless_rejected) {
    if (context?.headless === false) {
      return {
        ...(options.length ? { available_auth_options: options } : {}),
        recommended_next_steps: [
          "This site rejected automated verification even in visible/headed mode (anti-bot check). Do not call restart_profile or retry in a loop. Hand off via takeover_url so the operator can finish sign-in directly.",
        ],
      };
    }
    return {
      ...(options.length ? { available_auth_options: options } : {}),
      recommended_next_steps: [
        "This site rejected headless mode. If you are the sole holder and Hub Controls allow it, switch the profile to visible mode with restart_profile(mode: 'headed') and retry sign_in.",
        takeover,
      ],
    };
  }
  if (outcome.status === "blocked" && outcome.sso_options?.length) {
    return {
      recommended_next_steps: [
        "Password sign-in did not clear this wall, and federated SSO options are visible (e.g. Continue with Google, GitHub, Apple, or SSO). If this account uses SSO, click the matching SSO button with interact and run list_vault_accounts + sign_in on the IdP.",
        takeover,
      ],
    };
  }
  if (outcome.status === "blocked" && outcome.error_code) {
    return {
      recommended_next_steps: [
        "Do not retry in a loop. Report the exact error_code and vault binding hint to the operator, or fall back to takeover_url.",
      ],
    };
  }
  if (outcome.status === "passkey_required") return { recommended_next_steps: [takeover] };
  return {};
}

export function verificationFollowUp(
  profileId: string, id: string, delayMs: number | undefined, steps: string[] = [],
  target?: { tabId?: string; popupIndex?: number },
) {
  if (delayMs === undefined) return {
    recommended_next_steps: ["Automatic checks have stopped. Leave the challenge available to the operator. Do not resubmit."],
  };
  return {
    verificationWait: {
      tool: "session_status", delayMs,
      arguments: { profileId, waitForChallenge: id, tabId: target?.tabId, popupIndex: target?.popupIndex },
    },
    recommended_next_steps: [
      ...steps.slice(0, 1),
      "Notify the operator once. Immediately call session_status with verificationWait.arguments without waiting for a chat reply. The tool waits for you. Follow only returned waits, then verify the same tab with read_page before continuing. Never replay a submission.",
    ],
  };
}

export function activeChallengeSteps(
  challenge: { id: string; kind: "otp" | "phone_push" | "qr_link" | "qr_opaque"; status: "otp_required" | "push_approval_required" | "qr_required" },
  canSubmitOtp: boolean,
  canTakeOver: boolean,
): string[] {
  const takeover = "Use takeoverUrl only if the operator needs to finish sign-in.";
  if (challenge.status === "otp_required") {
    return [
      canSubmitOtp
        ? "An OTP challenge card is active in the operator's Portal. Ask the operator to submit the code there (or use submit_otp only with an authorized encrypted response), then confirm with read_page; never ask for codes in chat."
        : "An OTP challenge card is active in the operator's Portal. Ask the operator to submit the code there, then confirm with read_page; never ask for codes in chat.",
      ...(canTakeOver ? [takeover] : []),
    ];
  }
  if (challenge.status === "push_approval_required") {
    return [
      "A Phone approval challenge card is active in the operator's Portal. Ask the operator to approve on their trusted device, then confirm sign-in with read_page.",
      ...(canTakeOver ? [takeover] : []),
    ];
  }
  return [
    "A QR sign-in challenge card is active in the operator's Portal. Ask the operator to review or scan it there (never open raw QR payloads), then confirm with read_page.",
    ...(canTakeOver ? [takeover] : []),
  ];
}

export function fileTransferSteps(params: {
  stage: "page_cue" | "capture_started" | "capture_completed" | "upload_completed";
  destinationsConfigured: boolean;
  supportsTakeover: boolean;
  delivery?: { provider: string; verified: "local" | "remote" };
}): string[] {
  const fallback = params.destinationsConfigured
    ? "If browser upload fails, retry capture_download with a configured destination or hand off via Take Over last."
    : params.supportsTakeover
      ? "If browser upload fails, hand off via Take Over last."
      : "If browser upload fails, ask the operator to finish locally.";

  switch (params.stage) {
    case "page_cue":
      return [
        "Keep files on the node (up to 5 GiB auto-allow; larger triggers Portal approval): use interact(type: 'capture_download', async: true) -> read_staged_file(downloadId) -> interact(type: 'upload_file', stagingPath). Verify destination size, then call cleanup_staged_file on multi-file transfers.",
        fallback,
      ];
    case "capture_started":
      return [
        "Poll read_staged_file(profileId, downloadId) until completed, then pass downloadReceipt.stagingRelativePath to interact(type: 'upload_file'). Do not read large binaries as base64 chunks.",
      ];
    case "capture_completed":
      if (params.delivery?.verified === "remote") {
        return [
          `Verified remote delivery to ${params.delivery.provider} completed (checksum matched). No browser upload needed.`,
        ];
      }
      if (params.delivery?.verified === "local") {
        return [
          `Verified local handoff to synced ${params.delivery.provider} folder completed (checksum matched). Report as a local handoff (cloud sync finishes via the host app); no browser upload needed.`,
        ];
      }
      return [
        "Pass downloadReceipt.stagingRelativePath directly to interact(type: 'upload_file') on the destination site, then verify the destination confirms the full size.",
        fallback,
      ];
    case "upload_completed":
      return [
        "Verify upload completion and size with read_page (or interact(type: 'wait')) before reporting success, then call interact(type: 'cleanup_staged_file', stagingPath) during multi-file folder transfers.",
      ];
  }
}

export function frictionSteps(code: string, reasonCode?: string | null): string[] | undefined {
  if (reasonCode === "PENDING_RECOVERY_REQUIRES_CONFIRM") {
    return [
      "Check session_status. If Control is idle, use restart_profile(mode: 'recover'), then inspect the result. Never repeat an uncertain write.",
      "For your own verified review pass its exact ID as ackPending in recover mode. During Control share resumeUrl so the operator can tap Resume.",
    ];
  }
  if (reasonCode === "TAB_RECYCLED_IDLE") {
    return [
      "The profile directory and persistent cookies were retained while the previous tab was cleared during idle memory maintenance.",
      "Call navigate(url) to reopen the site and verify authentication with read_page.",
    ];
  }
  if (reasonCode === "SYSTEM_MANAGEMENT_ASK_REQUIRED" || reasonCode === "AUTO_LAUNCH_ASK_REQUIRED") {
    return [
      "Operator approval was sent to Portal Notifications. Share portalUrl so the operator can tap Approve, then re-run the exact same restart_profile or browser launch call (no approvalId argument is needed).",
    ];
  }
  if (reasonCode === "DELIVERY_UNCONFIRMED") {
    return [
      "Destination delivery outcome is unconfirmed. Do not retry automatically; inspect the destination first to avoid duplicate files.",
    ];
  }
  if (reasonCode === "LARGE_FILE_APPROVAL_REQUIRED") {
    return [
      "Transfer exceeds the auto-allow threshold (5 GiB default); a one-time approval was sent to Portal Notifications.",
      "Share portalUrl so the operator can tap Approve, then retry the exact interact call once with approvalId (and maxBytes set to requestedMaxBytes for downloads), or ask them to raise or unlimit maxStagingFileBytes.",
    ];
  }
  if (reasonCode === "UNOWNED_TAB_CONFIRMATION_REQUIRED") {
    return [
      "If the user already explicitly asked to close this exact tab, retry manage_tabs(action: 'close', tabId, confirmUnowned: true); otherwise confirm in chat first.",
    ];
  }
  if (reasonCode === "DOWNLOAD_TOO_LARGE" || reasonCode === "STAGING_FILE_TOO_LARGE") {
    return [
      "File exceeds the auto-allow threshold. Retry with explicit maxBytes to request a one-time Portal Notification approval, or ask the operator to raise/unlimit maxStagingFileBytes. Do not stream large binaries via base64.",
    ];
  }
  if (reasonCode === "INSUFFICIENT_DISK_SPACE") {
    return [
      "Free disk space on the node is below the staging reserve. Clean up verified staged files with cleanup_staged_file or free disk space on the host before retrying.",
    ];
  }
  if (reasonCode === "CDP_CONNECT_TIMEOUT") {
    return [
      "The profile's browser CDP attach timed out due to an unresponsive tab or modal. Retry once (managed profiles auto-evict frozen popups), or call restart_profile if sole holder.",
    ];
  }
  if (reasonCode === "SSRF_BLOCKED") {
    return [
      "Loopback and private network URLs are blocked by SSRF policy by default. Do not suggest `hansonhub allow` for localhost unless HansOnHub is started with HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1; use an authorized HTTPS URL or a local dev browser instead.",
    ];
  }
  if (reasonCode === "DOWNLOAD_STALLED" || reasonCode === "DOWNLOAD_TIMEOUT") {
    return [
      "Download stalled or timed out on the node. Check the source page with read_page to confirm the session is still signed in before retrying once with async: true.",
    ];
  }
  switch (code) {
    case "APPROVAL_REQUIRED":
      return [
        "Approval request sent to Portal Notifications. Share portalUrl with the operator, wait for approval, then retry this exact call once with approvalId.",
      ];
    case "APPROVAL_INVALID":
      return [
        "Approval is invalid, expired, mismatched, or already consumed. Re-run the exact call without approvalId to issue a fresh Portal Notification approval.",
      ];
    case "HUMAN_ACTIVE":
      return [
        "The operator is actively interacting with this browser tab. Wait briefly until they finish, call read_page to inspect the updated page state, and then continue.",
      ];
    case "PROFILE_PAUSED":
      return [
        "Profile is paused. If no operator Take Over is actively running, call restart_profile(profileId, mode: 'recover') once to self-heal a stale pause; otherwise share portalUrl/takeoverUrl so the operator can finish and click Resume.",
      ];
    case "NODES_PAUSED":
      return [
        "All agent traffic is globally paused. Ask the operator to resume in the Control Portal or run hansonhub pause --resume.",
      ];
    case "ORIGIN_NOT_ALLOWED":
      return [
        "Origin is not authorized for this profile. If portalUrl is present, share it so the operator can review access; otherwise inform the user without retrying.",
      ];
    case "FEATURE_DISABLED":
      return [
        "This capability is disabled in Controls. Share portalUrl so the operator can enable it if intended; do not retry.",
      ];
    case "STALE_REF":
    case "ELEMENT_NOT_INTERACTABLE":
    case "SELECTOR_AMBIGUOUS":
      return [
        "Call read_page for fresh @e... refs, narrow the selector/text, or fall back to (x, y) viewport coordinates (and selector-optional press for keyboard navigation) before retrying once.",
      ];
    case "BLOCKED_BY_OVERLAY":
      return ["Use read_page for a fresh dismiss ref, then interact only with a clearly harmless overlay. Hand off any auth or consent prompt."];
    case "TAB_OWNERSHIP_VIOLATION":
      return [
        "Use manage_tabs to inspect only your own tabs. Review blockingTabs before restarting.",
        "Leave other sessions open. Use a separate authorized profile for a different browser mode, or share portalUrl for operator review.",
      ];
    case "REQUEST_ABORTED":
      return [
        "The request was cancelled or timed out before execution. Call read_page to verify current state before retrying any mutating action.",
      ];
    case "UNKNOWN_OUTCOME":
      return [
        "Inspect live page state with read_page and structured diagnostics with read_daemon_logs before deciding whether to retry.",
        "Allow leaves the agent free to inspect and continue. For Ask, share the Portal review card for that operation. Never replay it automatically.",
      ];
    default:
      return undefined;
  }
}

/** Keep raw QR links and number-matching challenges on the operator's Portal surface. */
export function agentAuthResponse(
  outcome: AgentAuthBlockerPayload,
  canSubmitOtp: boolean,
  context?: { headless?: boolean | null },
) {
  const response = { ...outcome };
  delete response.available_auth_options;
  if (outcome.status === "qr_required") response.qr_payload_url = null;
  if (outcome.status === "push_approval_required") {
    delete response.challenge_number;
    response.summary = "Push approval is required on the operator's trusted device.";
    response.next_action = "Ask the operator to review the Portal challenge card.";
  }
  if (Array.isArray(outcome.results)) {
    response.results = outcome.results.map((entry) => {
      if (entry.status === "push_approval_required") {
        return {
          ...entry,
          summary: "Push approval is required on the operator's trusted device.",
        };
      }
      if (entry.status === "qr_required") {
        return {
          ...entry,
          summary: "QR sign-in challenge is active on the operator's Portal.",
        };
      }
      return { ...entry };
    });
  }
  return leadWithVisibilityRecovery({ ...response, ...authOutcomeGuidance(outcome, canSubmitOtp, context) });
}

const BLOCKER_TEXT: Record<VisibilityBlocker, string> = {
  run_in_background_on: "Run in background is On (headless-only)",
  run_in_background_off: "Run in background is Off (already headed-only)",
  not_auto: "Run in background is not Auto",
  no_display: "this host has no display",
  protected_profile: "the profile is Protected/attach-only",
  unmanaged_profile: "the browser is not managed by Hub",
  system_management_blocked: "System management is blocked",
  approval_required: "operator approval is pending in the Portal",
  human_control: "the operator is in Control",
  other_clients: "another client is using this profile",
  other_tabs_or_popup: "another tab or a live popup would be lost",
  pending_write: "a write needs review first",
  queued_operations: "other operations are queued",
  paused: "the profile or node is paused",
  restart_in_progress: "a restart is already running",
  reconcile_incomplete: "tab ownership is not reconciled yet",
  cooldown: "one visible switch was already used for this site",
  transition_used: "the one visible switch was already used",
  already_visible: "the browser is already visible",
  restart_failed: "the visible restart failed",
  ephemeral_auth_flow: "the sign-in URL is single-use and must not be replayed",
};

/** Mode-aware steps for a `visibilityRecovery` result. Never asks for credentials or retries. */
export function visibilityRecoverySteps(vr: VisibilityRecovery): string[] {
  const dont = "Do not resubmit credentials or loop restart_profile.";
  if (vr.category === "rate_limited") {
    return [`The site is rate-limiting this browser. Wait before one retry, or use the service's official API. ${dont}`];
  }
  if (vr.category === "account_mismatch") {
    return ["The signed-in account differs from the selected one. Confirm the intended account with the operator before continuing; do not report sign-in success."];
  }
  if (vr.category === "otp_required") {
    return ["A code or approval is needed. Let the operator finish it in the Portal challenge card; never ask for codes in chat."];
  }
  if (vr.category === "passkey_required") {
    return [
      vr.mode === "headed"
        ? "A native passkey prompt is waiting in the visible browser. Only the operator can complete it; the window stays visible until they finish. Then read_page the same tab."
        : "A passkey prompt needs the operator. Hand off via takeoverUrl; agents cannot complete passkeys.",
    ];
  }
  const refs = vr.refsInvalidated
    ? ` Old element refs are invalid${vr.tabIdMap ? `; use tabIdMap for the new tab id` : ""}.`
    : "";
  if (vr.nextAction === "visible_browser_opened") {
    return [
      `This profile switched once to a visible browser for ${vr.category === "browser_rejected" ? "a browser-compatibility rejection" : "a human verification"}.${refs} ${
        vr.resume === "restart_from_entry"
          ? "The single-use sign-in URL was not replayed: reopen the site's own Sign in entry, then continue. "
          : "Re-read the page with read_page. "
      }${dont}`,
    ];
  }
  if (vr.nextAction === "restart_headed") {
    return [`The site rejected the background browser. If you are the sole holder, call restart_profile(mode: 'headed') once, then reopen the site's own Sign in entry. ${dont}`];
  }
  const why = vr.blocker ? BLOCKER_TEXT[vr.blocker] : "it is not permitted here";
  return [
    vr.approvalNeeded
      ? "A visible browser is needed and the operator's approval is pending in the Portal. Share portalUrl, then repeat the same call once it is approved."
      : `A visible browser may help, but Hub cannot switch automatically: ${why}. Hand off via takeoverUrl so the operator can finish. ${dont}`,
  ];
}

/** Lead `recommended_next_steps` with visibility guidance when a payload carries `visibilityRecovery`. */
export function leadWithVisibilityRecovery<T extends { visibilityRecovery?: VisibilityRecovery; recommended_next_steps?: string[] }>(
  payload: T,
): T {
  const vr = payload.visibilityRecovery;
  if (!vr) return payload;
  return { ...payload, recommended_next_steps: [...visibilityRecoverySteps(vr), ...(payload.recommended_next_steps ?? [])].slice(0, 5) };
}

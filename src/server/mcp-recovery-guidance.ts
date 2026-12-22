import type { AgentAuthBlockerPayload, VisibleAuthOption } from "../contracts/agent-secrets";
import type { DetectedVaultSummary } from "../contracts/types";

export type VaultHint = {
  connected: boolean;
  providers: string[];
  hasBoundLogin: boolean;
  /** Count of scoped descriptors observed in the latest explicit, still-valid lookup. */
  folderKeyCount: number;
};

const PROVIDER_IDS = ["infisical", "1password", "bitwarden", "keepassxc"] as const;

export function verifiedVaultProviders(summaries: readonly DetectedVaultSummary[]): string[] {
  const verified = summaries.filter(s => s.configured && s.verification === "verified" && s.state === "ready");
  return [
    ...PROVIDER_IDS.filter(id => verified.some(s => s.id === id && !s.custom)),
    ...(verified.some(s => s.custom) ? ["custom"] : []),
  ];
}

export function authReadSteps(hint: VaultHint, canLookUp: boolean, canSubmitOtp: boolean, canTakeOver: boolean): string[] {
  return [
    ...(canLookUp ? [hint.hasBoundLogin
      ? "Check this origin with list_vault_accounts, then use sign_in for the approved login."
      : "Check this origin with list_vault_accounts; use sign_in for a matching login or insert_secret only with explicit destination approval."] : []),
    canSubmitOtp
      ? "For an active OTP challenge use the operator's Portal card or submit_otp with an authorized encrypted response; use the Portal for in-page QR or push."
      : "If an in-page challenge appears, let the operator respond through the Portal.",
    ...(canTakeOver ? ["Use takeoverUrl last if the operator needs to complete sign-in."] : []),
  ];
}

const VISIBLE_AUTH_OPTIONS: readonly VisibleAuthOption[] = [
  "try_another_way", "try_signing_in_another_way", "use_password", "email_code", "send_sms",
];

export function authOutcomeGuidance(
  outcome: AgentAuthBlockerPayload,
  canSubmitOtp: boolean,
): { available_auth_options?: VisibleAuthOption[]; recommended_next_steps?: string[] } {
  // Filter even runtime internals. The new MCP fields may never include DOM text, account labels, or values.
  const options = VISIBLE_AUTH_OPTIONS.filter(value => outcome.available_auth_options?.includes(value));
  const takeover = "Use takeover_url only if the operator needs to finish sign-in.";
  if (outcome.status === "captcha_required") {
    return { recommended_next_steps: ["Hand the verification back to the operator via takeover_url."] };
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
    return {
      available_auth_options: options,
      recommended_next_steps: [
        "Use read_page to confirm the available choices. Ask the operator to choose an alternative; never request verification codes in chat.",
        "For a user-approved password option, follow the normal interact and sign_in policies.",
        takeover,
      ],
    };
  }
  if (outcome.status === "blocked" && outcome.headless_rejected) {
    return {
      ...(options.length ? { available_auth_options: options } : {}),
      recommended_next_steps: [
        "This site rejected headless mode. If you are the sole holder and Hub Controls allow it, switch the profile to visible mode with restart_profile and retry sign_in.",
        takeover,
      ],
    };
  }
  if (outcome.status === "passkey_required") return { recommended_next_steps: [takeover] };
  return {};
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

export function frictionSteps(code: string): string[] | undefined {
  switch (code) {
    case "HUMAN_ACTIVE":
      return [
        "The operator is actively interacting with this browser tab. Wait briefly until they finish, call read_page to inspect the updated page state, and then continue.",
      ];
    case "BLOCKED_BY_OVERLAY":
      return ["Use read_page for a fresh dismiss ref, then interact only with a clearly harmless overlay. Hand off any auth or consent prompt."];
    case "TAB_OWNERSHIP_VIOLATION":
      return ["Use manage_tabs to inspect and switch only your own tabs.", "Use restart_profile only when permitted and you are the sole holder."];
    case "UNKNOWN_OUTCOME":
      return ["Reconcile prior writes with read_page and read_daemon_logs; do not repeat an uncertain write."];
    default:
      return undefined;
  }
}

/** Keep raw QR links and number-matching challenges on the operator's Portal surface. */
export function agentAuthResponse(outcome: AgentAuthBlockerPayload, canSubmitOtp: boolean) {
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
  return { ...response, ...authOutcomeGuidance(outcome, canSubmitOtp) };
}

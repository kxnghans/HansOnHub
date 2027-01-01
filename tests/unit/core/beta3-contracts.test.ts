import { describe, expect, test } from "bun:test";
import {
  BETA3_CONTROL_KEYS,
  BETA_PORTAL_ORIGIN,
  BrowserPermissionPromptSchema,
  COMPLETE_FORM_FIELD_INPUT_TYPES,
  ChallengeResponsePayloadSchema,
  CompleteFormFieldSpecSchema,
  CompleteFormPayloadSchema,
  DAEMON_LOG_MAX_LIMIT,
  DAEMON_LOG_MAX_SINCE_MINUTES,
  DEFAULT_PORTAL_ORIGIN,
  InteractActionTypeSchema,
  MCP_RECOVERY_INSTRUCTIONS,
  POPUP_DECISIONS,
  PORTAL_CHALLENGE_KINDS,
  PORTAL_ONLY_CHALLENGE_KINDS,
  ReadDaemonLogsInputSchema,
  RequestFormInputActionSchema,
  RequestVerificationInputSchema,
  TakeoverDialogPromptSchema,
  controlsSchema,
  defaults,
  deriveAgentActionsPreset,
  derivePermissionsPreset,
  isPortalOnlyChallengeKind,
  popupDecisionSchema,
  relayLane,
  resolveChallengeDeliverySurface,
  resolveControls,
  resolvePortalOrigin,
  stripControlsForLegacyDaemon,
  type Controls,
} from "@hansonhub/contracts";
import {
  NO_VAULT_SELECTION,
  VAULT_SELECTIONS,
  isNoVaultSelection,
  providerIssues,
} from "@hansonhub/contracts/provider-issues";
import {
  NoVaultSelectionSchema,
  VaultSelectionSchema,
} from "@hansonhub/contracts/vault-setup";
import { evaluatePopups } from "@hansonhub/policy";
import { PolicyEvaluator, SqliteStateStore, mapInteractActionToCategory } from "../../../src/core";

function emptyControls(overrides?: Partial<Controls>): Controls {
  return {
    hub: {},
    node: {},
    profiles: {},
    sites: {},
    clients: {},
    advanced: [],
    grants: [],
    ...overrides,
  };
}

describe("Beta.3 contracts: portalOrigin parameterization", () => {
  test("resolvePortalOrigin normalizes valid overrides and falls back safely to DEFAULT_PORTAL_ORIGIN", () => {
    expect(DEFAULT_PORTAL_ORIGIN).toBe("https://hansonhub.dev");
    expect(BETA_PORTAL_ORIGIN).toBe("https://beta.hansonhub.dev");
    expect(resolvePortalOrigin()).toBe(DEFAULT_PORTAL_ORIGIN);
    expect(resolvePortalOrigin("")).toBe(DEFAULT_PORTAL_ORIGIN);
    expect(resolvePortalOrigin("   ")).toBe(DEFAULT_PORTAL_ORIGIN);
    expect(resolvePortalOrigin("https://portal.corp.example/sub/path?a=1")).toBe("https://portal.corp.example");
    expect(resolvePortalOrigin("http://localhost:5173/portal")).toBe("http://localhost:5173");
    expect(resolvePortalOrigin("http://127.0.0.1:4173")).toBe("http://127.0.0.1:4173");
    // Unsafe or malformed overrides fall back cleanly.
    expect(resolvePortalOrigin("http://insecure.example.com")).toBe(DEFAULT_PORTAL_ORIGIN);
    expect(resolvePortalOrigin("https://user:pass@portal.example.com")).toBe(DEFAULT_PORTAL_ORIGIN);
    expect(resolvePortalOrigin("javascript:alert(1)")).toBe(DEFAULT_PORTAL_ORIGIN);
    expect(resolvePortalOrigin("not-a-url")).toBe(DEFAULT_PORTAL_ORIGIN);
  });

  test("relayLane preserves hosted defaults and honors optional portalOverride", () => {
    expect(relayLane(null)).toEqual({ lane: "local", relayHost: null, portalOrigin: null });
    expect(relayLane("https://relay.hansonhub.dev")).toEqual({
      lane: "production",
      relayHost: "relay.hansonhub.dev",
      portalOrigin: DEFAULT_PORTAL_ORIGIN,
    });
    expect(relayLane("https://beta-relay.hansonhub.dev")).toEqual({
      lane: "beta",
      relayHost: "beta-relay.hansonhub.dev",
      portalOrigin: BETA_PORTAL_ORIGIN,
    });
    expect(relayLane("https://my-relay.example.com")).toEqual({
      lane: "custom",
      relayHost: "my-relay.example.com",
      portalOrigin: null,
    });
    expect(relayLane("https://my-relay.example.com", "https://my-portal.example.com/app")).toEqual({
      lane: "custom",
      relayHost: "my-relay.example.com",
      portalOrigin: "https://my-portal.example.com",
    });
    expect(relayLane("https://relay.hansonhub.dev", "https://alt.example.com")).toEqual({
      lane: "production",
      relayHost: "relay.hansonhub.dev",
      portalOrigin: "https://alt.example.com",
    });
  });
});

describe("Beta.3 contracts & policy: Pop-ups 4-state control", () => {
  test("schema, defaults, 4-tier inheritance, sibling deny-wins, presets untouched, and legacy strip", () => {
    expect(POPUP_DECISIONS).toEqual(["auto", "allow", "ask", "block"]);
    expect(defaults.popups).toBe("auto");
    expect(popupDecisionSchema.parse("ask")).toBe("ask");
    expect(popupDecisionSchema.safeParse("invalid").success).toBe(false);

    const base = controlsSchema.parse(
      emptyControls({
        hub: { popups: "allow" },
        node: { popups: "ask" },
        profiles: { work: { popups: "auto" } },
        sites: { "https://bank.example.com": { popups: "block" } },
        clients: { agent_a: { popups: "allow" }, agent_b: { popups: "ask" } },
      }),
    );

    // Missing lower scopes inherit cleanly without stamping defaults.
    expect(resolveControls(emptyControls())).toMatchObject({ popups: "auto" });
    expect(resolveControls(emptyControls({ hub: { popups: "ask" } }), { profileId: "work" }).popups).toBe("ask");
    expect(resolveControls(base, { profileId: "other" }).popups).toBe("ask");
    expect(resolveControls(base, { profileId: "work" }).popups).toBe("auto");
    // Sibling deny-wins: block > ask > auto > allow
    expect(
      resolveControls(base, {
        profileId: "work",
        origin: "https://bank.example.com",
        clientId: "agent_a",
      }).popups,
    ).toBe("block");
    expect(
      resolveControls(base, {
        profileId: "work",
        origin: "https://app.example.com",
        clientId: "agent_b",
      }).popups,
    ).toBe("ask");

    // Pop-ups must never affect permissionsPreset or agentActionsPreset.
    const withPopupsBlock = resolveControls(emptyControls({ hub: { popups: "block" } }));
    expect(derivePermissionsPreset(withPopupsBlock)).toBe("ask");
    expect(deriveAgentActionsPreset(withPopupsBlock)).toBe("ask");

    // Legacy daemon stripping removes popups without mutating source.
    expect(BETA3_CONTROL_KEYS).toContain("popups");
    const stripped = stripControlsForLegacyDaemon(base);
    expect(stripped.hub.popups).toBeUndefined();
    expect(stripped.node.popups).toBeUndefined();
    expect(stripped.profiles.work?.popups).toBeUndefined();
    expect(stripped.sites?.["https://bank.example.com"]?.popups).toBeUndefined();
    expect(stripped.clients?.agent_a?.popups).toBeUndefined();
    expect(base.hub.popups).toBe("allow");
  });

  test("evaluatePopups shares one authoritative decision across @hansonhub/policy and PolicyEvaluator", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-work" });
      store.createProfile({ id: "vault", name: "Vault", userDataDir: "/tmp/hh-vault", isProtected: true });
      const { client } = store.createClient("Agent");
      const evaluator = new PolicyEvaluator(store);
      const origin = "https://app.example.com";

      const controls = emptyControls({
        sites: { [origin]: { popups: "ask" } },
        clients: { [client.id]: { popups: "allow" } },
      });
      store.controls.save(store.controls.read().revision, controls);

      const pkg = evaluatePopups({
        controls,
        target: { clientId: client.id, profileId: "work", origin },
      });
      const daemon = evaluator.evaluatePopups(client.id, "work", origin);

      expect(pkg.mode).toBe("ask");
      expect(pkg.allowed).toBe(false);
      expect(pkg.requiresApproval).toBe(true);
      expect(pkg.reasonCode).toBe("POPUPS_ASK_REQUIRED");
      expect(pkg.winningScope).toBe("site");
      expect(pkg.conflict?.winner).toBe("site");
      expect(pkg.explanation).toContain("Pop-ups");

      expect(daemon).toMatchObject({
        mode: pkg.mode,
        allowed: pkg.allowed,
        requiresApproval: pkg.requiresApproval,
        reasonCode: pkg.reasonCode,
        winningScope: pkg.winningScope,
        explanation: pkg.explanation,
      });

      const dialog = { clientId: client.id, profileId: "work", currentUrl: origin,
        actionType: "dialog" as const, targetHash: "dialog-target" };
      expect(evaluator.evaluateInteraction(dialog).requiresApproval).toBe(true);
      for (const popups of ["block", "allow"] as const) {
        store.controls.save(store.controls.read().revision, emptyControls({ hub: { popups } }));
        expect(evaluator.evaluateInteraction(dialog).allowed).toBe(popups === "allow");
      }
      store.controls.save(store.controls.read().revision, controls);

      // Under `auto`, same-origin/auth_idp/user_gesture allow; third_party/unsolicited ask.
      const autoControls = emptyControls({ hub: { popups: "auto" } });
      expect(
        evaluatePopups({
          controls: autoControls,
          target: { clientId: client.id, profileId: "work", origin },
          popupContext: "auth_idp",
        }).allowed,
      ).toBe(true);
      expect(
        evaluatePopups({
          controls: autoControls,
          target: { clientId: client.id, profileId: "work", origin },
          popupContext: "unsolicited",
        }),
      ).toMatchObject({ allowed: false, requiresApproval: true, reasonCode: "POPUPS_ASK_REQUIRED" });

      // Protected profile fails closed without explicit sitePolicy.
      expect(evaluator.evaluatePopups(client.id, "vault", origin)).toMatchObject({
        mode: "block",
        allowed: false,
        requiresApproval: false,
        reasonCode: "PROFILE_PROTECTED",
      });

      // Missing client/profile fail closed accurately.
      expect(evaluator.evaluatePopups("missing", "work", origin).reasonCode).toBe("CLIENT_NOT_FOUND");
      expect(evaluator.evaluatePopups(client.id, "missing", origin).reasonCode).toBe("PROFILE_NOT_FOUND");
    } finally {
      store.close();
    }
  });
});

describe("Beta.3 contracts: 3-tier escalation ladder, dual-surface, dialogs, logs, and no-vault", () => {
  test("Tier 1 request_verification schema validates bounded inputs", () => {
    const parsed = RequestVerificationInputSchema.parse({
      profileId: "Work",
      tabId: "tab-1",
      kind: "otp",
      origin: "https://login.example.com",
      destinationHint: "••• 42",
      digitCount: 6,
      expiresInSeconds: 180,
      prompt: "Enter your 6-digit code",
      surface: "dual",
    });
    expect(parsed.profileId).toBe("work");
    expect(RequestVerificationInputSchema.safeParse({ profileId: "work", kind: "invalid" }).success).toBe(false);
    expect(RequestVerificationInputSchema.safeParse({ profileId: "work", kind: "otp", digitCount: 2 }).success).toBe(false);
  });

  test("dual-surface invariant keeps sensitive kinds strictly portal_only", () => {
    expect(PORTAL_CHALLENGE_KINDS).toContain("complete_form");
    expect(PORTAL_CHALLENGE_KINDS).toContain("takeover_handoff");
    expect(PORTAL_ONLY_CHALLENGE_KINDS).toEqual(["otp", "secret_insert", "payment_fill", "complete_form"]);

    for (const kind of PORTAL_ONLY_CHALLENGE_KINDS) {
      expect(isPortalOnlyChallengeKind(kind)).toBe(true);
      expect(resolveChallengeDeliverySurface(kind, "dual")).toBe("portal_only");
      expect(resolveChallengeDeliverySurface(kind)).toBe("portal_only");
    }

    expect(isPortalOnlyChallengeKind("phone_push")).toBe(false);
    expect(resolveChallengeDeliverySurface("phone_push")).toBe("dual");
    expect(resolveChallengeDeliverySurface("phone_push", "portal_only")).toBe("portal_only");
    expect(resolveChallengeDeliverySurface("qr_link", "dual")).toBe("dual");
  });

  test("Tier 2 complete_form & request_form_input schemas validate JWE and field specs", () => {
    expect(COMPLETE_FORM_FIELD_INPUT_TYPES).toEqual([
      "text",
      "password",
      "ssn",
      "cvv",
      "tel",
      "date",
      "select",
    ]);

    const field = CompleteFormFieldSpecSchema.parse({
      fieldId: "ssn_last4",
      ref: "@e12",
      label: "SSN",
      inputType: "ssn",
      mask: "###-##-####",
      maxLength: 11,
      required: true,
      sensitive: true,
      saveToVaultKey: "tax_ssn",
    });
    expect(field.fieldId).toBe("ssn_last4");

    const action = RequestFormInputActionSchema.parse({
      type: "request_form_input",
      title: "Verify identity",
      description: "Provide required fields securely.",
      saveToVaultEligible: true,
      fields: [{ ref: "@e12", label: "SSN", inputType: "ssn", required: true }],
    });
    expect(action.type).toBe("request_form_input");
    expect(InteractActionTypeSchema.parse("request_form_input")).toBe("request_form_input");
    expect(mapInteractActionToCategory("request_form_input")).toBe("fill");

    const payload = CompleteFormPayloadSchema.parse({
      title: "Complete form",
      fields: [field],
      saveToVaultEligible: true,
      e2eePublicKey: { kty: "RSA", n: "abc", e: "AQAB" },
      nonce: "1234567890abcdef",
      expiresAt: "2027-01-01T00:05:00.000Z",
    });
    expect(payload.fields).toHaveLength(1);

    const response = ChallengeResponsePayloadSchema.parse({
      challengeId: "ch_123",
      decision: "submit",
      sealedFormValues: "eyJhbGciOiJSU0EtT0FFUCJ9.abc.def.ghi.jkl",
      saveToVault: true,
      resolvedBySurface: "portal",
    });
    expect(response.resolvedBySurface).toBe("portal");
    expect(
      ChallengeResponsePayloadSchema.safeParse({
        challengeId: "ch_123",
        sealedFormValues: "not-a-compact-jwe",
      }).success,
    ).toBe(false);
  });

  test("TakeoverDialogPrompt, BrowserPermissionPrompt, read_daemon_logs filters, no-vault choice, and lean MCP guidance", () => {
    expect(
      TakeoverDialogPromptSchema.parse({
        dialogId: "dlg_1",
        dialogType: "prompt",
        origin: "https://example.com",
        message: "Enter workspace name",
        defaultValue: "main",
      }).dialogType,
    ).toBe("prompt");

    expect(
      BrowserPermissionPromptSchema.parse({
        promptId: "perm_1",
        permission: "notifications",
        origin: "https://example.com",
        decisionMode: "ask",
      }).decisionMode,
    ).toBe("ask");

    expect(
      ReadDaemonLogsInputSchema.parse({
        scope: "recovery",
        profileId: "work",
        reasonCode: "UNKNOWN_OUTCOME",
        sinceMinutes: 120,
        limit: DAEMON_LOG_MAX_LIMIT,
      }).scope,
    ).toBe("recovery");
    expect(
      ReadDaemonLogsInputSchema.safeParse({ limit: DAEMON_LOG_MAX_LIMIT + 1 }).success,
    ).toBe(false);
    expect(
      ReadDaemonLogsInputSchema.safeParse({ sinceMinutes: DAEMON_LOG_MAX_SINCE_MINUTES + 1 }).success,
    ).toBe(false);

    expect(NO_VAULT_SELECTION).toBe("none");
    expect(VAULT_SELECTIONS).toContain("none");
    expect(isNoVaultSelection("none")).toBe(true);
    expect(isNoVaultSelection("bitwarden")).toBe(false);
    expect(NoVaultSelectionSchema.parse("none")).toBe("none");
    expect(VaultSelectionSchema.parse("none")).toBe("none");
    expect(providerIssues([{ id: "none", configured: false, diagnostic: "runtime_error" }])).toEqual([]);

    expect(MCP_RECOVERY_INSTRUCTIONS).toContain("request_verification");
    expect(MCP_RECOVERY_INSTRUCTIONS).toContain("request_form_input");
    expect(MCP_RECOVERY_INSTRUCTIONS).toContain("takeover_handoff");
    expect(MCP_RECOVERY_INSTRUCTIONS).toContain("portal_only");
  });
});

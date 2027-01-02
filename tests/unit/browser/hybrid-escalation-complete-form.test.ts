import { describe, expect, test } from "bun:test";
import type { ElementHandle, Frame, Page } from "playwright-core";
import { SignInChallengeRegistry, SignInCircuitBreaker } from "../../../src/browser/login/challenge-registry";
import { classifyEscalationTier } from "../../../src/browser/runtime/auth-challenges";
import {
  CompleteFormHandoffManager,
  SECRET_FIELD_ATTR,
  encryptCompleteFormValues,
} from "../../../src/browser/runtime/form-handoff";
import {
  runtimeListAuthChallenges,
  runtimeRequestFormInput,
  runtimeRequestVerification,
  runtimeRespondAuthChallenge,
  type RuntimeVaultChallengesHost,
} from "../../../src/browser/runtime/vault-challenges";
import type { ChallengePublicJwk } from "../../../src/crypto/challenge-e2ee";
import { ChallengeE2eeBox } from "../../../src/crypto/challenge-e2ee";
import { SessionKeepAlive } from "../../../src/browser/session-keepalive";
import {
  classifyDirectPeerUrl,
  clearDirectPeerRouteCache,
  probeDirectPeerReachability,
  resolveDirectPeerRoute,
} from "../../../src/cloud/peer-direct";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core";
import { dispatchRelayOperatorAction } from "../../../src/server/daemon/relay-operator-actions";
import { LocalNotificationEventBus } from "../../../src/server/event-bus";
import type { IBrowserRuntime } from "../../../src/contracts";

interface SyntheticElementState {
  id: string;
  tag: string;
  name?: string;
  value: string;
  connected: boolean;
  attrs: Record<string, string>;
}

function createSyntheticPage(origin: string, initialUrl?: string) {
  const urlState = { current: initialUrl ?? `${origin}/synthetic-form`, closed: false };
  const submitState = { clicked: false };
  const mainFrameUrl = { current: urlState.current };
  const iframeUrl = { current: "https://js.stripe.com/secure-field" };
  const iframeDetached = { current: false };
  const iframeHostAttrs: Record<string, string> = {};

  const mainFrame = {
    url: () => mainFrameUrl.current,
    isDetached: () => false,
    frameElement: async () => {
      throw new Error("main frame has no frameElement");
    },
  } as unknown as Frame;

  const iframeFrame = {
    url: () => iframeUrl.current,
    parentFrame: () => mainFrame,
    isDetached: () => iframeDetached.current,
    frameElement: async () =>
      ({
        evaluate: async <T>(fn: (el: { setAttribute: (k: string, v: string) => void }, arg: string) => T, arg: string) =>
          fn({ setAttribute: (k, v) => { iframeHostAttrs[k] = v; } }, arg),
      }) as unknown as ElementHandle,
  } as unknown as Frame;

  const makeHandle = (state: SyntheticElementState, frame: Frame) => {
    const fakeEl = {
      id: state.id,
      tagName: state.tag.toUpperCase(),
      isConnected: state.connected,
      ownerDocument: undefined,
      getAttribute: (k: string) => (k === "name" ? state.name ?? null : state.attrs[k] ?? null),
      setAttribute: (k: string, v: string) => { state.attrs[k] = v; },
    };
    const handle = {
      ownerFrame: async () => frame,
      evaluateHandle: async () => ({ ...handle }),
      fill: async (val: string) => {
        if (!state.connected) throw new Error("Element detached");
        state.value = val;
      },
      selectOption: async (val: string) => {
        if (!state.connected) throw new Error("Element detached");
        state.value = val;
      },
      evaluate: async (fn: (el: typeof fakeEl, arg?: unknown) => unknown, arg?: unknown) => {
        fakeEl.isConnected = state.connected;
        return fn(fakeEl, arg);
      },
    };
    return handle as unknown as ElementHandle<HTMLElement | SVGElement>;
  };

  const elements: Record<string, SyntheticElementState> = {
    "@e1": { id: "tax_id_input", tag: "input", name: "tax_id", value: "", connected: true, attrs: {} },
    "@e2": { id: "pin_iframe_input", tag: "input", name: "secret_pin", value: "", connected: true, attrs: {} },
    "@e3": { id: "country_select", tag: "select", name: "country", value: "", connected: true, attrs: {} },
  };
  const frames: Record<string, Frame> = {
    "@e1": mainFrame,
    "@e2": iframeFrame,
    "@e3": mainFrame,
  };
  const handles: Record<string, ElementHandle<HTMLElement | SVGElement>> = {
    "@e1": makeHandle(elements["@e1"]!, mainFrame),
    "@e2": makeHandle(elements["@e2"]!, iframeFrame),
    "@e3": makeHandle(elements["@e3"]!, mainFrame),
  };

  const page = {
    url: () => urlState.current,
    isClosed: () => urlState.closed,
    mainFrame: () => mainFrame,
    on: () => {},
    once: () => {},
    off: () => {},
  } as unknown as Page;

  return {
    page,
    urlState,
    iframeUrl,
    iframeDetached,
    iframeHostAttrs,
    elements,
    submitState,
    resolveRef: async (_page: Page, ref: string) => {
      const handle = handles[ref];
      const frame = frames[ref];
      if (!handle || !frame) throw new Error(`Unknown ref ${ref}`);
      return { handle, targetUrl: frame.url() };
    },
  };
}

function createTestHost(params: {
  origin: string;
  clientId?: string;
  profileId?: string;
  page: Page;
  policyMode?: "allow" | "ask" | "block";
}) {
  const clientId = params.clientId ?? "client_alpha";
  const profileId = params.profileId ?? "work";
  const authChallenges = new SignInChallengeRegistry();
  const formHandoffs = new CompleteFormHandoffManager();
  const challengeE2ee = new ChallengeE2eeBox();
  const policy = {
    normalizeOrigin: (url: string) => {
      try { return new URL(url).origin; } catch { return null; }
    },
    evaluateNavigation: (_c: string, _p: string, url: string) => {
      const allowed = url.startsWith(params.origin);
      return { allowed, requiresApproval: false, reasonCode: allowed ? "ALLOWED" : "ORIGIN_NOT_ALLOWED", policyId: null, origin: params.origin };
    },
    evaluateInteraction: () => ({ allowed: true, requiresApproval: false }),
    evaluateAgentSecretsSignIn: () => ({
      mode: params.policyMode ?? "ask",
      allowed: (params.policyMode ?? "ask") === "allow",
      requiresApproval: (params.policyMode ?? "ask") === "ask",
      reasonCode: params.policyMode === "block" ? "POLICY_BLOCK" : "OK",
      origin: params.origin,
    }),
  } as unknown as RuntimeVaultChallengesHost["policy"];

  const host: RuntimeVaultChallengesHost = {
    homeDir: "/tmp/hh-beta3-test",
    policy,
    authChallenges,
    signInBreaker: new SignInCircuitBreaker(),
    challengeE2ee,
    challengeE2eePublicJwk: null,
    formHandoffs,
    keepAlive: new SessionKeepAlive({ isProfileIdle: () => true, getAttachedContext: () => null }),
    buildTakeoverUrl: (id) => `https://portal.example.test/?focus=takeover:${id}`,
    enqueueClientOp: async (_p, _c, op) => op(),
    requireExistingClientTab: async () => ({
      tabId: "tab_1",
      clientId,
      profileId,
      page: params.page,
      interceptor: { getAllowedPopups: () => [] },
    }) as unknown as Awaited<ReturnType<RuntimeVaultChallengesHost["requireExistingClientTab"]>>,
    resolveBoundChallengePage: () => params.page,
    watchPageChallenges: () => {},
  };

  return { host, authChallenges, formHandoffs, clientId, profileId };
}

describe("Beta.3 Tier 1: standalone request_verification", () => {
  test("creates otp (forced portal_only + E2EE JWK) and dual-surface push/qr challenges", async () => {
    const origin = "https://auth.synthetic.test";
    const mock = createSyntheticPage(origin);
    const { host, clientId, profileId } = createTestHost({ origin, page: mock.page });

    const otp = await runtimeRequestVerification(host, clientId, profileId, {
      kind: "otp",
      origin,
      destinationHint: "••• 42",
      digitCount: 6,
      surface: "dual", // MUST be overridden to portal_only!
    });
    expect(otp.status).toBe("otp_required");
    expect(otp.deliverySurface).toBe("portal_only");

    await expect(runtimeRequestVerification(host, clientId, profileId, {
      kind: "qr_link", origin, qrUrl: "https://user:pass@example.org/",
    })).rejects.toThrow(/HTTPS/);
    await expect(runtimeRequestVerification(host, clientId, profileId, {
      kind: "otp", origin: "https://other.example.org",
    })).rejects.toThrow();
    const push = await runtimeRequestVerification(host, clientId, profileId, {
      kind: "phone_push",
      origin,
      challengeNumber: "42",
    });
    expect(push.status).toBe("push_approval_required");
    expect(push.deliverySurface).toBe("dual");

    const qrLink = await runtimeRequestVerification(host, clientId, profileId, {
      kind: "qr_link",
      origin,
      qrUrl: "https://verify.synthetic.test/step",
    });
    expect(qrLink.status).toBe("qr_required");
    expect(qrLink.deliverySurface).toBe("dual");

    const qrOpaque = await runtimeRequestVerification(host, clientId, profileId, {
      kind: "qr_opaque",
      origin,
      qrData: "data:image/png;base64,AAAA",
    });
    expect(qrOpaque.status).toBe("qr_required");
    expect(qrOpaque.deliverySurface).toBe("dual");

    const listed = runtimeListAuthChallenges(host);
    const otpCard = listed.find((c) => c.id === otp.challengeId);
    expect(otpCard).toMatchObject({ kind: "otp", deliverySurface: "portal_only" });
    expect(otpCard?.e2eePublicKey).toBeDefined();

    // Policy block rejects cleanly
    const blocked = createTestHost({ origin, page: mock.page, policyMode: "block" });
    await expect(
      runtimeRequestVerification(blocked.host, clientId, profileId, { kind: "otp", origin }),
    ).rejects.toThrow(/blocked by policy/i);
  });
});

describe("Beta.3 Tier 2: Complete Form E2EE (synthetic form)", () => {
  test("happy path hybrid RSA-OAEP-256 + A256GCM JWE fill, cross-origin iframe, redaction attr, fill-only, zero leaked values", async () => {
    const origin = "https://app.synthetic.test";
    const mock = createSyntheticPage(origin);
    const { host, authChallenges, formHandoffs, clientId, profileId } = createTestHost({ origin, page: mock.page });

    const created = await formHandoffs.createChallenge({
      authChallenges,
      clientId,
      profileId,
      tabId: "tab_1",
      page: mock.page,
      origin,
      title: "Synthetic identity check",
      saveToVaultEligible: true,
      portalUrl: "https://portal.synthetic.test/?focus=takeover:work",
      resolveFieldRef: mock.resolveRef,
      fields: [
        { ref: "@e1", fieldId: "tax_id", label: "Tax ID", inputType: "ssn", required: true, saveToVaultKey: "syn_tax_id" },
        { ref: "@e2", fieldId: "secret_pin", label: "PIN", inputType: "cvv", maxLength: 6, required: true },
        { ref: "@e3", fieldId: "country", label: "Country", inputType: "select", options: ["US", "GH", "GB"], required: true },
      ],
    });
    expect(created.deliverySurface).toBe("portal_only");
    expect(created.fieldCount).toBe(3);

    const listedCard = runtimeListAuthChallenges(host).find((c) => c.id === created.challengeId);
    expect(listedCard).toMatchObject({ kind: "complete_form", deliverySurface: "portal_only" });
    // Raw local selectors MUST NEVER leak to Portal / cloud!
    const serializedCard = JSON.stringify(listedCard);
    expect(serializedCard).not.toContain("#tax_id_input");
    expect(serializedCard).not.toContain("#pin_iframe_input");

    const jwk = listedCard!.e2eePublicKey as ChallengePublicJwk;
    const bound = formHandoffs.getBinding(created.challengeId)!;
    const secretTaxId = "000-11-2222";
    const secretPin = "9876";

    const sealed = await encryptCompleteFormValues({
      publicKeyJwk: jwk,
      challengeId: created.challengeId,
      profileId,
      origin,
      nonce: bound.nonce,
      expiresAtMs: bound.expiresAt,
      values: { tax_id: secretTaxId, secret_pin: secretPin, country: "GH" },
    });

    const fulfilled = await runtimeRespondAuthChallenge(host, created.challengeId, {
      action: "submit",
      sealedFormValues: sealed,
      resolvedBySurface: "portal",
      saveToVault: true,
    });

    expect(fulfilled).toEqual({
      ok: true,
      status: "filled",
      challengeId: created.challengeId,
      filledFieldIds: ["tax_id", "secret_pin", "country"],
      saveToVaultAvailable: false,
    });
    // Zero leaked raw values in result!
    const resJson = JSON.stringify(fulfilled);
    expect(resJson).not.toContain(secretTaxId);
    expect(resJson).not.toContain(secretPin);
    // Bound elements filled blindly, marked with redaction attribute, and form NEVER submitted!
    expect(mock.elements["@e1"]!.value).toBe(secretTaxId);
    expect(mock.elements["@e2"]!.value).toBe(secretPin);
    expect(mock.elements["@e3"]!.value).toBe("GH");
    expect(mock.elements["@e1"]!.attrs[SECRET_FIELD_ATTR]).toBe("1");
    expect(mock.elements["@e2"]!.attrs[SECRET_FIELD_ATTR]).toBe("1");
    expect(mock.elements["@e3"]!.attrs[SECRET_FIELD_ATTR]).toBe("1");
    expect(mock.iframeHostAttrs[SECRET_FIELD_ATTR]).toBe("1");
    expect(mock.submitState.clicked).toBe(false);

    // Replay attempt MUST fail!
    const replay = await formHandoffs.fulfillChallenge({
      authChallenges,
      challengeId: created.challengeId,
      sealedFormValues: sealed,
      resolvedBySurface: "portal",
    });
    expect(replay.ok).toBe(false);
    expect(replay.status).toBe("already_used");
  });

  test("negative security tests: wrong nonce, expired, origin mismatch, plaintext, unknown fieldId, chat surface, stale target", async () => {
    const origin = "https://app.synthetic.test";
    const mock = createSyntheticPage(origin);
    const { host, authChallenges, formHandoffs, clientId, profileId } = createTestHost({ origin, page: mock.page });

    const created = await formHandoffs.createChallenge({
      authChallenges,
      clientId,
      profileId,
      page: mock.page,
      origin,
      portalUrl: "https://portal.synthetic.test/",
      resolveFieldRef: mock.resolveRef,
      fields: [{ ref: "@e1", fieldId: "tax_id", label: "Tax ID", inputType: "ssn", required: true }],
    });
    const bound = formHandoffs.getBinding(created.challengeId)!;

    // 1. Chat surface rejected fail-closed
    const chatAttempt = await runtimeRespondAuthChallenge(host, created.challengeId, {
      action: "submit",
      resolvedBySurface: "chat",
      sealedFormValues: "a.b.c.d.e",
    });
    expect(chatAttempt).toMatchObject({ ok: false, status: "portal_only_required" });

    // 2. Plaintext formValues rejected fail-closed
    const plaintextAttempt = await runtimeRespondAuthChallenge(host, created.challengeId, {
      action: "submit",
      formValues: { tax_id: "000-00-0000" },
      resolvedBySurface: "portal",
    });
    expect(plaintextAttempt).toMatchObject({ ok: false, status: "e2ee_required" });

    // 3. Wrong nonce rejected
    const wrongNonceJwe = await encryptCompleteFormValues({
      publicKeyJwk: bound.publicJwk,
      challengeId: created.challengeId,
      profileId,
      origin,
      nonce: "wrong-nonce-value-0123456789",
      expiresAtMs: bound.expiresAt,
      values: { tax_id: "111-11-1111" },
    });
    const wrongNonceRes = await formHandoffs.fulfillChallenge({
      authChallenges,
      challengeId: created.challengeId,
      sealedFormValues: wrongNonceJwe,
    });
    expect(wrongNonceRes).toMatchObject({ ok: false, status: "binding_mismatch" });

    // 4. Origin mismatch in JWE rejected
    const wrongOriginJwe = await encryptCompleteFormValues({
      publicKeyJwk: bound.publicJwk,
      challengeId: created.challengeId,
      profileId,
      origin: "https://evil.synthetic.test",
      nonce: bound.nonce,
      expiresAtMs: bound.expiresAt,
      values: { tax_id: "111-11-1111" },
    });
    const wrongOriginRes = await formHandoffs.fulfillChallenge({
      authChallenges,
      challengeId: created.challengeId,
      sealedFormValues: wrongOriginJwe,
    });
    expect(wrongOriginRes).toMatchObject({ ok: false, status: "origin_mismatch" });

    // 5. Unknown fieldId rejected
    const unknownFieldJwe = await encryptCompleteFormValues({
      publicKeyJwk: bound.publicJwk,
      challengeId: created.challengeId,
      profileId,
      origin,
      nonce: bound.nonce,
      expiresAtMs: bound.expiresAt,
      values: { tax_id: "111-11-1111", injected: "bad" },
    });
    const unknownFieldRes = await formHandoffs.fulfillChallenge({
      authChallenges,
      challengeId: created.challengeId,
      sealedFormValues: unknownFieldJwe,
    });
    expect(unknownFieldRes).toMatchObject({ ok: false, status: "validation_failed" });

    // 6. Expired challenge rejected
    const expiredRes = await formHandoffs.fulfillChallenge({
      authChallenges,
      challengeId: created.challengeId,
      sealedFormValues: wrongNonceJwe,
      nowMs: bound.expiresAt + 1_000,
    });
    expect(expiredRes).toMatchObject({ ok: false, status: "expired" });
    expect(mock.elements["@e1"]!.value).toBe("");

    // 7. Stale target triggers STALE_FORM_TARGET + Tier 3 takeover_handoff fallback!
    const staleMock = createSyntheticPage(origin);
    const staleCreated = await formHandoffs.createChallenge({
      authChallenges,
      clientId,
      profileId,
      page: staleMock.page,
      origin,
      portalUrl: "https://portal.synthetic.test/",
      resolveFieldRef: staleMock.resolveRef,
      fields: [{ ref: "@e1", fieldId: "tax_id", label: "Tax ID", inputType: "ssn", required: true }],
    });
    const staleBound = formHandoffs.getBinding(staleCreated.challengeId)!;
    const validStaleJwe = await encryptCompleteFormValues({
      publicKeyJwk: staleBound.publicJwk,
      challengeId: staleCreated.challengeId,
      profileId,
      origin,
      nonce: staleBound.nonce,
      expiresAtMs: staleBound.expiresAt,
      values: { tax_id: "222-22-2222" },
    });
    staleMock.elements["@e1"]!.connected = false;
    const staleRes = await formHandoffs.fulfillChallenge({
      authChallenges,
      challengeId: staleCreated.challengeId,
      sealedFormValues: validStaleJwe,
    });
    expect(staleRes).toMatchObject({
      ok: false,
      status: "stale_form_target",
      errorCode: "STALE_FORM_TARGET",
      fallbackTier: 3,
    });

    await expect(formHandoffs.createChallenge({
      authChallenges, clientId, profileId, page: mock.page, origin,
      portalUrl: "https://portal.synthetic.test/", resolveFieldRef: mock.resolveRef,
      fields: [{ ref: "@e2", label: "Login", inputType: "password" }],
    })).rejects.toThrow(/another origin/);
    mock.iframeUrl.current = "https://other.example.org/";
    await expect(formHandoffs.createChallenge({
      authChallenges, clientId, profileId, page: mock.page, origin,
      portalUrl: "https://portal.synthetic.test/", resolveFieldRef: mock.resolveRef,
      fields: [{ ref: "@e2", label: "PIN", inputType: "cvv" }],
    })).rejects.toThrow(/another origin/);

    // 8. runtimeRequestFormInput fails closed on HTTP origin
    const httpMock = createSyntheticPage("http://insecure.synthetic.test");
    const httpHost = createTestHost({ origin: "http://insecure.synthetic.test", page: httpMock.page });
    await expect(
      runtimeRequestFormInput(httpHost.host, clientId, profileId, {
        fields: [{ ref: "@e1", label: "Field", inputType: "text" }],
      }),
    ).rejects.toThrow(/HTTPS/i);
  });
});

describe("Beta.3 Dual-Surface First-Answer-Wins & Relay fail-closed checks", () => {
  test("chat resolves phone_push first -> portal sees already_resolved; portal resolves account_select first -> chat sees already_resolved", async () => {
    const origin = "https://auth.synthetic.test";
    const mock = createSyntheticPage(origin);
    const { host, authChallenges, clientId, profileId } = createTestHost({ origin, page: mock.page });

    const push = authChallenges.create({ clientId, profileId, origin, kind: "phone_push" });
    expect(push.deliverySurface).toBe("dual");

    const first = await runtimeRespondAuthChallenge(host, push.challengeId, {
      action: "approve",
      resolvedBySurface: "chat",
    });
    expect(first).toMatchObject({ ok: true, status: "approved", resolvedBySurface: "chat" });

    const second = await runtimeRespondAuthChallenge(host, push.challengeId, {
      action: "approve",
      resolvedBySurface: "portal",
    });
    expect(second).toMatchObject({
      ok: true,
      alreadyResolved: true,
      status: "already_resolved",
      resolvedBySurface: "chat",
    });

    const acct = authChallenges.create({
      clientId,
      profileId,
      origin,
      kind: "sign_in",
      portalKind: "account_select",
      accountHandle: "acct_1",
    });
    expect(acct.deliverySurface).toBe("dual");
    const acctFirst = await runtimeRespondAuthChallenge(host, acct.challengeId, {
      action: "approve",
      accountHandle: "acct_1",
      resolvedBySurface: "portal",
    });
    expect(acctFirst).toMatchObject({ ok: true, status: "approved", resolvedBySurface: "portal" });

    const acctSecond = await runtimeRespondAuthChallenge(host, acct.challengeId, {
      action: "approve",
      accountHandle: "acct_1",
      resolvedBySurface: "chat",
    });
    expect(acctSecond).toMatchObject({
      ok: true,
      alreadyResolved: true,
      status: "already_resolved",
      resolvedBySurface: "portal",
    });

    // Sensitive kinds reject chat unconditionally
    for (const kind of ["otp", "insert_secret", "payment_fill", "complete_form"] as const) {
      const ch = authChallenges.create({ clientId, profileId, origin, kind });
      expect(ch.deliverySurface).toBe("portal_only");
      const chatRes = await runtimeRespondAuthChallenge(host, ch.challengeId, {
        action: kind === "otp" || kind === "complete_form" ? "submit" : "approve",
        resolvedBySurface: "chat",
      });
      expect(chatRes).toMatchObject({ ok: false, status: "portal_only_required" });
    }
  });

  test("relay-operator-actions rejects plaintext formValues, enforces 403 for chat on portal_only, and returns 404 for self-clear", async () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const policy = new PolicyEvaluator(store);
      const origin = "https://app.synthetic.test";
      const mock = createSyntheticPage(origin);
      const { host, authChallenges } = createTestHost({ origin, page: mock.page });
      const browser = {
        respondAuthChallenge: (id: string, p: Parameters<typeof runtimeRespondAuthChallenge>[2]) =>
          runtimeRespondAuthChallenge(host, id, p),
      } as unknown as IBrowserRuntime;

      const deps = {
        homeDir: "/tmp/hh-relay-test",
        store,
        policy,
        browser,
        eventBus: new LocalNotificationEventBus(),
        relayConfig: { relayUrl: "https://relay.synthetic.test", nodeId: "n1", nodeSecret: "sec" } as never,
        getVaultHealth: () => undefined,
        refreshVaultHealth: async () => {},
        connectBitwarden: async () => {},
        triggerDaemonUpdate: async () => ({}),
        loginService: null,
      };

      const plaintext = await dispatchRelayOperatorAction(
        deps,
        { action: "challenge_respond", profileId: "work", payload: { challengeId: "chg_1", action: "submit", formValues: { ssn: "000" } } },
        undefined,
        () => null,
      );
      expect(plaintext?.status).toBe(400);

      const otp = authChallenges.create({ clientId: "c1", profileId: "work", origin, kind: "otp" });
      const chatOnOtp = await dispatchRelayOperatorAction(
        deps,
        { action: "challenge_respond", profileId: "work", payload: { challengeId: otp.challengeId, action: "submit", resolvedBySurface: "chat" } },
        undefined,
        () => null,
      );
      expect(chatOnOtp?.status).toBe(403);

      const missing = await dispatchRelayOperatorAction(
        deps,
        { action: "challenge_respond", profileId: "work", payload: { challengeId: "chg_missing", action: "approve" } },
        undefined,
        () => null,
      );
      expect(missing?.status).toBe(404);
    } finally {
      store.close();
    }
  });
});

describe("Beta.3 Tier 3 last-resort gating & Direct LAN/Tailscale preference", () => {
  test("classifyEscalationTier enforces Tier 1 -> Tier 2 -> Tier 3 strictly", () => {
    expect(classifyEscalationTier({ activeChallengeKind: "otp" })).toMatchObject({ tier: 1, tool: "request_verification" });
    expect(classifyEscalationTier({ activeChallengeKind: "phone_push" })).toMatchObject({ tier: 1, tool: "request_verification" });
    expect(classifyEscalationTier({ activeChallengeKind: "qr_link" })).toMatchObject({ tier: 1, tool: "request_verification" });
    expect(classifyEscalationTier({ activeChallengeKind: "complete_form" })).toMatchObject({ tier: 2, tool: "request_form_input" });
    expect(classifyEscalationTier({ hasFormFields: true })).toMatchObject({ tier: 2, tool: "request_form_input" });
    expect(classifyEscalationTier({ isCaptcha: true })).toMatchObject({ tier: 3, tool: "takeover_handoff" });
    expect(classifyEscalationTier({ isPasskey: true })).toMatchObject({ tier: 3, tool: "takeover_handoff" });
    expect(classifyEscalationTier({ isStaleSelector: true })).toMatchObject({ tier: 3, tool: "takeover_handoff" });
    expect(classifyEscalationTier({ isComplexInteraction: true })).toMatchObject({ tier: 3, tool: "takeover_handoff" });
    expect(classifyEscalationTier({ explicitUserTakeover: true })).toMatchObject({ tier: 3, tool: "takeover_handoff" });
  });

  test("peer-direct classifies LAN/Tailscale, caches reachable LAN, falls back to Tailscale then Relay", async () => {
    clearDirectPeerRouteCache();
    expect(classifyDirectPeerUrl("http://192.168.1.42:4321")).toBe("lan");
    expect(classifyDirectPeerUrl("http://10.0.0.5:4321")).toBe("lan");
    expect(classifyDirectPeerUrl("http://macbook.local:4321")).toBe("lan");
    expect(classifyDirectPeerUrl("http://100.100.50.10:4321")).toBe("tailscale");
    expect(classifyDirectPeerUrl("https://my-mac.tail1234.ts.net")).toBe("tailscale");
    expect(classifyDirectPeerUrl("https://public.example.com")).toBeNull();
    expect(classifyDirectPeerUrl("http://user:pass@192.168.1.42:4321")).toBeNull();

    // Reachable LAN wins and caches
    let calls = 0;
    const lanOkFetch = async () => {
      calls += 1;
      return new Response("ok", { status: 200 });
    };
    const r1 = await resolveDirectPeerRoute(
      { lanUrl: "http://192.168.1.10:4321", tailscaleUrl: "https://mac.tail1.ts.net", relayUrl: "https://relay.hansonhub.dev", cacheTtlMs: 10_000 },
      { fetchImpl: lanOkFetch, nowMs: 1_000 },
    );
    expect(r1).toMatchObject({ kind: "lan", url: "http://192.168.1.10:4321", cached: false });
    const r2 = await resolveDirectPeerRoute(
      { lanUrl: "http://192.168.1.10:4321", tailscaleUrl: "https://mac.tail1.ts.net", relayUrl: "https://relay.hansonhub.dev", cacheTtlMs: 10_000 },
      { fetchImpl: lanOkFetch, nowMs: 2_000 },
    );
    expect(r2).toMatchObject({ kind: "lan", cached: true });
    expect(calls).toBe(1);

    // LAN fails -> Tailscale wins
    const tsOnlyFetch = async (url: string) => {
      if (url.includes("192.168.")) throw new Error("ECONNREFUSED");
      return new Response("ok", { status: 200 });
    };
    const r3 = await resolveDirectPeerRoute(
      { lanUrl: "http://192.168.1.10:4321", tailscaleUrl: "https://mac.tail1.ts.net", relayUrl: "https://relay.hansonhub.dev" },
      { fetchImpl: tsOnlyFetch, bypassCache: true },
    );
    expect(r3).toMatchObject({ kind: "tailscale", url: "https://mac.tail1.ts.net", cached: false });

    // Both direct peers unreachable -> transparent Relay fallback
    const allFailFetch = async () => {
      throw new Error("timeout");
    };
    const r4 = await resolveDirectPeerRoute(
      { lanUrl: "http://192.168.1.10:4321", tailscaleUrl: "https://mac.tail1.ts.net", relayUrl: "https://relay.hansonhub.dev" },
      { fetchImpl: allFailFetch, bypassCache: true },
    );
    expect(r4).toMatchObject({ kind: "relay", url: "https://relay.hansonhub.dev", cached: false });

    const invalidProbe = await probeDirectPeerReachability("https://public.example.com");
    expect(invalidProbe).toMatchObject({ reachable: false, error: "INVALID_DIRECT_PEER_URL" });
  });
});

test("only a sealed choice for the displayed provider writes a login after fill", async () => {
  const origin = "https://app.synthetic.test";
  for (const saveProvider of [undefined, "1password", "bitwarden"] as const) {
    const mock = createSyntheticPage(origin);
    const { authChallenges, formHandoffs, clientId, profileId } = createTestHost({origin, page: mock.page});
    const {challengeId} = await formHandoffs.createChallenge({
      authChallenges, profileId, clientId, origin, page: mock.page, tabId: "tab_1",
      portalUrl: "https://portal.synthetic.test", resolveFieldRef: mock.resolveRef, saveToVaultEligible: true, saveProvider: "bitwarden",
      fields: [
        {ref: "@e1", fieldId: "login", label: "Login", inputType: "text", saveToVaultKey: "username"},
        {ref: "@e3", fieldId: "pass", label: "Password", inputType: "password", saveToVaultKey: "password"},
      ],
    });
    const bound = formHandoffs.getBinding(challengeId)!;
    const sealedFormValues = await encryptCompleteFormValues({
      challengeId, profileId, origin, publicKeyJwk: bound.publicJwk, nonce: bound.nonce,
      expiresAtMs: bound.expiresAt, saveProvider, values: {login:"synthetic", pass:"sample-value"},
    });
    const writes: unknown[] = [];
    const result = await formHandoffs.fulfillChallenge({
      authChallenges, challengeId, sealedFormValues, resolvedBySurface: "portal", saveToVault: true,
      writer: () => ({provider:"bitwarden", writeEntry: async entry => { writes.push({...entry}); return {saved:true}; }}),
    });
    expect(result.status).toBe("filled");
    expect(JSON.stringify(result)).not.toContain("sample-value");
    expect(writes.length).toBe(saveProvider === "bitwarden" ? 1 : 0);
    if (writes.length) expect(writes[0]).toMatchObject({username:"synthetic", secretValue:"sample-value", origin});
  }
});

test("exact targetId + configDigest mismatch fails closed on save while keeping form fill succeeded", async () => {
  const origin = "https://app.synthetic.test";
  const mock = createSyntheticPage(origin);
  const { authChallenges, formHandoffs, clientId, profileId } = createTestHost({ origin, page: mock.page });
  const digest = "a".repeat(64);
  const otherDigest = "b".repeat(64);
  const { challengeId } = await formHandoffs.createChallenge({
    authChallenges, profileId, clientId, origin, page: mock.page, tabId: "tab_1",
    portalUrl: "https://portal.synthetic.test", resolveFieldRef: mock.resolveRef,
    saveToVaultEligible: true,
    saveProvider: "1password",
    saveTargetId: "1password:work1234",
    saveDestinationLabel: "1Password (Work)",
    saveConfigDigest: digest,
    fields: [
      { ref: "@e1", fieldId: "login", label: "Login", inputType: "text", saveToVaultKey: "username" },
      { ref: "@e3", fieldId: "pass", label: "Password", inputType: "password", saveToVaultKey: "password" },
    ],
  });
  const bound = formHandoffs.getBinding(challengeId)!;
  const sealedFormValues = await encryptCompleteFormValues({
    challengeId, profileId, origin, publicKeyJwk: bound.publicJwk, nonce: bound.nonce,
    expiresAtMs: bound.expiresAt,
    saveProvider: "1password",
    saveTargetId: "1password:work1234",
    saveConfigDigest: digest,
    values: { login: "synthetic", pass: "sample-value" },
  });
  let writeCalled = false;
  const result = await formHandoffs.fulfillChallenge({
    authChallenges, challengeId, sealedFormValues, resolvedBySurface: "portal", saveToVault: true,
    writer: () => ({
      provider: "1password",
      targetId: "1password:work1234",
      destinationLabel: "1Password (Work)",
      configDigest: otherDigest,
      writeEntry: async () => { writeCalled = true; return { saved: true, status: "saved" }; },
    }),
  });
  expect(writeCalled).toBe(false);
  expect(result).toMatchObject({
    ok: true,
    status: "filled",
    saved: false,
    saveStatus: "failed",
    saveErrorCode: "SAVE_TARGET_MISMATCH",
    filledFieldIds: ["login", "pass"],
  });
  expect(JSON.stringify(result)).not.toContain("sample-value");
});

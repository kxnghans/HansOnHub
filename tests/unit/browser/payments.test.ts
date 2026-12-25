import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  executeBlindPaymentFill,
  inferCardBrand,
  inspectPaymentHealth,
  listBitwardenPaymentMethods,
  listPaymentMethods,
  readBitwardenCardForApprovedFill,
  verifyPaymentHealth,
  wipeEphemeralCard,
} from "../../../src/browser/vault/payments";
import { SignInChallengeRegistry } from "../../../src/browser/login/challenge-registry";
import { runtimeFillPaymentMethod, runtimeListAuthChallenges } from "../../../src/browser/runtime/vault-challenges";
import { controlsSchema, resolveControls, type Controls } from "../../../src/contracts/controls";
import { resolvePolicyControls } from "../../../packages/policy/src/resolve";
import { PolicyEvaluator } from "../../../src/core/policy";
import { sanitizeControlsForDaemon } from "../../../portal/src/utils/controls-compat";

function makeTempHomeWithBw() {
  const home = mkdtempSync(path.join(tmpdir(), "hh-pay-"));
  const bwBin = path.join(home, process.platform === "win32" ? "bw.exe" : "bw");
  writeFileSync(
    bwBin,
    process.platform === "win32" ? "" : "#!/usr/bin/env node\nprocess.exit(0);\n",
    { mode: 0o700 },
  );
  writeFileSync(
    path.join(home, "credential-providers.json"),
    JSON.stringify({
      providers: {
        bitwarden: {
          kind: "cli",
          executable: bwBin,
          args: ["get", "password", "$key"],
          checks: [],
          valuePath: [],
        },
      },
      providerOrder: ["bitwarden"],
      logins: [],
    }),
    { mode: 0o600 },
  );
  return { home, bwBin };
}

describe("Blind local payment bridges (zero custom card vault)", () => {
  test("infers card brands cleanly from leading digits or metadata", () => {
    expect(inferCardBrand("", "4242424242424242")).toBe("Visa");
    expect(inferCardBrand("", "5555555555554444")).toBe("Mastercard");
    expect(inferCardBrand("", "378282246310005")).toBe("Amex");
    expect(inferCardBrand("", "6011111111111117")).toBe("Discover");
    expect(inferCardBrand("jcb", "")).toBe("JCB");
    expect(inferCardBrand("", "9999")).toBe("Card");
  });

  test("discovers Bitwarden Type 3 cards strictly without leaking PAN, CVV, or notes", async () => {
    const { home } = makeTempHomeWithBw();
    const rawPan = "4111222233334242";
    const rawCvv = "987";
    try {
      const bwOutput = JSON.stringify([
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          type: 3,
          name: "Work Visa",
          deletedDate: null,
          notes: "SECRET_CARD_NOTE",
          fields: [{ name: "pin", value: "SECRET_PIN_1234" }],
          card: {
            cardholderName: "Jane Operator",
            brand: "",
            number: rawPan,
            expMonth: "4",
            expYear: "28",
            code: rawCvv,
          },
        },
        // Non-card login item must be ignored.
        {
          id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          type: 1,
          name: "Not A Card",
          login: { username: "a@b.com", password: "pw" },
        },
        // Deleted card must be ignored.
        {
          id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          type: 3,
          name: "Old Card",
          deletedDate: "2026-01-01T00:00:00.000Z",
          card: { number: "5555000011112222", code: "111" },
        },
        // Invalid UUID must be ignored.
        {
          id: "not-a-uuid",
          type: 3,
          name: "Bad ID",
          card: { number: "4111000011119999", code: "222" },
        },
      ]);

      const resolved = await listBitwardenPaymentMethods(home, undefined, async (_src, args) => {
        expect(args).toEqual(["list", "items", "--nointeraction"]);
        return bwOutput;
      });
      expect(resolved).toHaveLength(1);
      expect(resolved[0]!.descriptor).toMatchObject({
        provider: "bitwarden",
        label: "Work Visa",
        brand: "Visa",
        last4: "4242",
        expMonth: "04",
        expYear: "2028",
        cardholderName: "Jane Operator",
      });
      const serialized = JSON.stringify(resolved.map((r) => r.descriptor));
      expect(serialized).not.toContain(rawPan);
      expect(serialized).not.toContain(rawCvv);
      expect(serialized).not.toContain("SECRET_CARD_NOTE");
      expect(serialized).not.toContain("SECRET_PIN_1234");
      expect(serialized).not.toContain("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

      // Disabling bitwarden in controls.payments suppresses discovery cleanly.
      const disabled = await listBitwardenPaymentMethods(
        home,
        [{ id: "bitwarden", enabled: false }],
        async () => {
          throw new Error("should not invoke bw when disabled");
        },
      );
      expect(disabled).toEqual([]);

      // Stripe Link is surfaced as a built-in zero-vault handoff method by default.
      const all = await listPaymentMethods(home, undefined, { runBw: async () => bwOutput });
      expect(all.some((m) => m.provider === "stripe_link" && m.handle === "pm_stripe_link")).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("reads approved Bitwarden card by UUID and wipes ephemeral payload cleanly", async () => {
    const { home } = makeTempHomeWithBw();
    try {
      const res = await readBitwardenCardForApprovedFill(
        home,
        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        undefined,
        async (_src, args) => {
          expect(args).toEqual(["get", "item", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "--nointeraction"]);
          return JSON.stringify({
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            type: 3,
            card: {
              cardholderName: "Jane Operator",
              number: "4242 4242 4242 4242",
              expMonth: "04",
              expYear: "2028",
              code: "123",
            },
            fields: [{ name: "Postal Code", value: "94107" }],
          });
        },
      );
      expect(res.locked).toBe(false);
      expect(res.card).toEqual({
        cardholderName: "Jane Operator",
        number: "4242424242424242",
        expMonth: "04",
        expYear: "2028",
        code: "123",
        postalCode: "94107",
      });
      wipeEphemeralCard(res.card!);
      expect(res.card).toEqual({
        cardholderName: "",
        number: "",
        expMonth: "",
        expYear: "",
        code: "",
        postalCode: "",
      });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("executeBlindPaymentFill tags secret fields, handles trusted payment iframes, rejects hostile cross-origin and ad-nested payment iframes, never clicks Pay, and wipes card", async () => {
    const filledSelectors: Array<{ sel: string; masked: boolean; url: string }> = [];
    const mainFrameEvalCalls: string[] = [];

    const makeFrame = (matchSel: string, url: string, parent: unknown = null) => ({
      url: () => url,
      parentFrame: () => parent,
      isDetached: () => false,
      evaluate: async (_fn: unknown, arg?: { sel?: string; nextVal?: string; mask?: boolean }) => {
        if (arg?.sel?.includes(matchSel)) {
          filledSelectors.push({ sel: matchSel, masked: Boolean(arg.mask), url });
          return true;
        }
        return false;
      },
      locator: () => ({ first: () => ({ count: async () => 0 }) }),
    });

    const mainFrame = makeFrame("cc-name", "https://checkout.example.com/pay", null);
    // Hostile third-party ad iframe AND an attacker-owned Stripe iframe nested inside that ad iframe,
    // both listed BEFORE the legitimate checkout-embedded Stripe iframes.
    const hostileAdFrame = makeFrame("cc-number", "https://evil-ad.example.com/banner", mainFrame);
    const attackerNestedStripeFrame = makeFrame(
      "cc-number",
      "https://js.stripe.com/v3/attacker-nested-card.html",
      hostileAdFrame,
    );
    const page = {
      url: () => "https://checkout.example.com/pay",
      evaluate: async () => {
        mainFrameEvalCalls.push("tagged-iframes");
      },
      frames: () => [
        hostileAdFrame,
        attackerNestedStripeFrame,
        makeFrame("cc-number", "https://js.stripe.com/v3/elements-inner-card-1.html", mainFrame),
        makeFrame("cc-exp", "https://js.stripe.com/v3/elements-inner-card-2.html", mainFrame),
        makeFrame("cc-csc", "https://checkout.example.com/pay", mainFrame),
      ],
      mainFrame: () => mainFrame,
    };

    const card = {
      cardholderName: "Jane Operator",
      number: "4242424242424242",
      expMonth: "04",
      expYear: "2028",
      code: "321",
    };

    const outcome = await executeBlindPaymentFill({
      page: page as never,
      expectedOrigin: "https://checkout.example.com",
      card,
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.filledFields).toEqual(expect.arrayContaining(["number", "exp", "code"]));
    expect(mainFrameEvalCalls).toEqual(["tagged-iframes"]);
    // Neither the hostile third-party ad iframe NOR a Stripe iframe nested inside it may receive card data.
    expect(filledSelectors.some((f) => f.url.includes("evil-ad.example.com"))).toBe(false);
    expect(filledSelectors.some((f) => f.url.includes("attacker-nested-card"))).toBe(false);
    expect(filledSelectors.find((f) => f.sel === "cc-number")?.url).toContain("elements-inner-card-1");
    expect(filledSelectors.find((f) => f.sel === "cc-number")?.masked).toBe(true);
    expect(filledSelectors.find((f) => f.sel === "cc-csc")?.masked).toBe(true);
    // Ephemeral card MUST be wiped unconditionally.
    expect(card.number).toBe("");
    expect(card.code).toBe("");

    // Origin mismatch must fail closed and wipe the card.
    const card2 = { ...card, number: "4111111111111111", code: "999" };
    const mismatch = await executeBlindPaymentFill({
      page: page as never,
      expectedOrigin: "https://other.example.com",
      card: card2,
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.reason).toBe("ORIGIN_MISMATCH");
    expect(card2.number).toBe("");
    expect(card2.code).toBe("");
  });

  test("inspectPaymentHealth & verifyPaymentHealth report non-secret readiness and cardCount", async () => {
    const { home } = makeTempHomeWithBw();
    try {
      const base = inspectPaymentHealth(home);
      expect(base.find((p) => p.id === "bitwarden")?.installed).toBe(true);
      expect(base.find((p) => p.id === "stripe_link")?.state).toBe("ready");

      const verified = await verifyPaymentHealth(home, base, {
        runBw: async (_src, args) => {
          if (args[0] === "status") return JSON.stringify({ status: "unlocked" });
          return JSON.stringify([
            {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              type: 3,
              name: "Card 1",
              card: { number: "4242424242424242", code: "999" },
            },
          ]);
        },
        runOp: async () => "[]",
      });
      const bw = verified.find((p) => p.id === "bitwarden");
      expect(bw?.state).toBe("ready");
      expect(bw?.cardCount).toBe(1);
      expect(JSON.stringify(verified)).not.toContain("4242424242424242");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("agentPayments governance, inheritance, compat, and approval gating", () => {
  test("schema supports block | ask | allow, defaults to ask, and inherits block across scopes with deny-wins", () => {
    const parsedAllow = controlsSchema.parse({
      hub: { agentPayments: "allow" },
      node: {},
      profiles: {},
      advanced: [],
      grants: [],
    });
    expect(parsedAllow.hub.agentPayments).toBe("allow");
    expect(resolveControls(parsedAllow).agentPayments).toBe("allow");

    const controls: Controls = {
      hub: { agentPayments: "ask" },
      node: {},
      profiles: { work: { agentPayments: "block" } },
      sites: { "https://shop.example.com": { agentPayments: "ask" } },
      clients: { "claude": { agentPayments: "block" } },
      payments: [{ id: "bitwarden", kind: "bitwarden", enabled: true }],
      advanced: [],
      grants: [],
    };
    expect(resolveControls(controls).agentPayments).toBe("ask");
    expect(resolveControls(controls, { profileId: "work" }).agentPayments).toBe("block");
    // Sibling conflict: client=block beats site=ask
    expect(
      resolvePolicyControls(controls, {
        profileId: "default",
        origin: "https://shop.example.com",
        clientId: "claude",
      }).controls.agentPayments,
    ).toBe("block");
  });

  test("strips agentPayments and top-level payments for <= beta.17 daemons", () => {
    const beta17Scope = z
      .object({
        write: z.boolean().optional(),
        files: z.boolean().optional(),
      })
      .strict();
    const beta17Doc = z
      .object({
        hub: beta17Scope,
        node: beta17Scope,
        profiles: z.record(z.string(), beta17Scope),
        advanced: z.array(z.string()),
        grants: z.array(z.unknown()),
      })
      .strict();

    const doc: Controls = {
      hub: { write: true, agentPayments: "block" },
      node: { agentPayments: "ask" },
      profiles: { work: { files: false, agentPayments: "block" } },
      payments: [{ id: "stripe_link", kind: "stripe_link", enabled: true }],
      advanced: [],
      grants: [],
    };
    const sanitized = sanitizeControlsForDaemon(doc, "0.1.0-beta.17");
    expect(() => beta17Doc.parse(sanitized)).not.toThrow();
    expect("payments" in sanitized).toBe(false);
    expect("agentPayments" in sanitized.hub).toBe(false);

    const preserved = sanitizeControlsForDaemon(doc, "0.1.0-beta.18");
    expect(preserved.hub.agentPayments).toBe("block");
    expect(preserved.payments?.[0]?.id).toBe("stripe_link");
  });

  test("PolicyEvaluator.evaluateAgentPayments respects block | ask | allow and enforces HTTPS/protected/block", () => {
    const mockStore = {
      getClient: (id: string) => (id === "c1" ? { id: "c1", revokedAt: null } : null),
      getProfile: (id: string) => ({ id, isProtected: id === "prot" }),
      getPaused: () => false,
      controls: {
        read: () => ({
          revision: 1,
          controls: {
            hub: { agentPayments: "ask" as const },
            node: {},
            profiles: {
              blocked: { agentPayments: "block" as const },
              fast: { agentPayments: "allow" as const },
            },
            advanced: [],
            grants: [],
          },
        }),
      },
    };
    const evaluator = new PolicyEvaluator(mockStore as never);
    expect(evaluator.evaluateAgentPayments("c1", "work", "https://shop.example.com").mode).toBe("ask");
    expect(evaluator.evaluateAgentPayments("c1", "fast", "https://shop.example.com")).toMatchObject({
      mode: "allow",
      allowed: true,
      requiresApproval: false,
    });
    expect(evaluator.evaluateAgentPayments("c1", "fast", "http://shop.example.com").mode).toBe("block");
    expect(evaluator.evaluateAgentPayments("c1", "prot", "https://shop.example.com").mode).toBe("block");
    expect(evaluator.evaluateAgentPayments("c1", "blocked", "https://shop.example.com").mode).toBe("block");
  });

  test("runtimeFillPaymentMethod enforces Ask portal challenge and respects Allow directly without prompting", async () => {
    const { home } = makeTempHomeWithBw();
    try {
      const registry = new SignInChallengeRegistry();
      const baseHost = {
        homeDir: home,
        store: {
          getClient: () => ({ id: "c1", name: "Claude Desktop", revokedAt: null }),
          getProfile: () => ({ id: "work", name: "Work", isProtected: false }),
          controls: { read: () => ({ revision: 1, controls: { hub: {}, node: {}, profiles: {}, advanced: [], grants: [] } }) },
        },
        authChallenges: registry,
        signInBreaker: {},
        challengeE2ee: {},
        challengeE2eePublicJwk: null,
        keepAlive: {},
        buildTakeoverUrl: (id: string) => `https://hansonhub.dev/portal?takeover=${id}`,
        enqueueClientOp: <T,>(_p: string, _c: string, fn: () => Promise<T>) => fn(),
        requireExistingClientTab: async () => ({
          tabId: "tab_pay",
          page: { isClosed: () => false, url: () => "https://shop.example.com/checkout" },
        }),
        resolveBoundChallengePage: () => null,
        watchPageChallenges: () => {},
      };

      const askHost = {
        ...baseHost,
        policy: {
          evaluateNavigation: () => ({ allowed: true, requiresApproval: false, reasonCode: "OK", policyId: "p1", origin: "https://shop.example.com" }),
          evaluateAgentPayments: () => ({ mode: "ask" as const, allowed: false, requiresApproval: true, reasonCode: "PAYMENT_APPROVAL_REQUIRED", origin: "https://shop.example.com" }),
        },
      };

      const res = await runtimeFillPaymentMethod(
        askHost as never,
        "c1",
        "work",
        "https://shop.example.com",
        "pm_stripe_link",
        { amountHint: "$42.00", merchantHint: "Acme Hosting" },
      );
      expect(res.status).toBe("consent_required");
      expect(res.challenge_id).toBeTruthy();

      const listed = runtimeListAuthChallenges(askHost as never);
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({
        kind: "payment_fill",
        paymentHandle: "pm_stripe_link",
        provider: "stripe_link",
        amountHint: "$42.00",
        merchantHint: "Acme Hosting",
      });

      // Under Allow, runtimeFillPaymentMethod skips the Portal confirmation prompt and proceeds directly.
      const allowHost = {
        ...baseHost,
        policy: {
          evaluateNavigation: () => ({ allowed: true, requiresApproval: false, reasonCode: "OK", policyId: "p1", origin: "https://shop.example.com" }),
          evaluateAgentPayments: () => ({ mode: "allow" as const, allowed: true, requiresApproval: false, reasonCode: "ALLOWED", origin: "https://shop.example.com" }),
        },
      };
      const allowRes = await runtimeFillPaymentMethod(
        allowHost as never,
        "c1",
        "work",
        "https://shop.example.com",
        "pm_stripe_link",
      );
      expect(allowRes.status).toBe("handoff_required");
      expect(allowRes.challenge_id).toBeNull();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

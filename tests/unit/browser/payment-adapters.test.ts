import { expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SignInChallengeRegistry } from "../../../src/browser/login/challenge-registry";
import { runtimeFillPaymentMethod, runtimeListAuthChallenges, type RuntimeVaultChallengesHost } from "../../../src/browser/runtime/vault-challenges";
import {
  inspectPaymentHealth, listOnePasswordPaymentMethods, listPaymentMethods,
  readOnePasswordCardForApprovedFill, verifyPaymentHealth,
} from "../../../src/browser/vault/payments";
import type { PaymentProviderEntry } from "../../../src/contracts/controls";

const origin = "https://checkout.example";
const scope = { clientId: "client-1", profileId: "work", origin };
const fixtureCard = {
  id: "fixture-card", number: "0000000000000042", code: "000", expMonth: "04", expYear: "2099",
};

test("1Password lists safe card metadata, verifies zero cards, and rejects a different item, vault, or version", async () => {
  const home = mkdtempSync(join(tmpdir(), "hh-op-fixture-"));
  try {
    const executable = join(home, "fixture-op");
    writeFileSync(executable, "");
    writeFileSync(join(home, "credential-providers.json"), JSON.stringify({
      providers: { "1password": { kind: "cli", executable, valuePath: [] } }, logins: [],
    }));
    const list = await listOnePasswordPaymentMethods(home, undefined, async (_source, args) => {
      expect(args).toEqual(["item", "list", "--categories", "Credit Card", "--format=json"]);
      const item = {
        id: "fixture-card", category: "CREDIT_CARD", vault: { id: "fixture-vault" }, version: 7,
        title: fixtureCard.number, additional_information: "Visa •••• 0042", fields: [fixtureCard],
      };
      return JSON.stringify([item, item, { ...item, id: "--bad" }, { ...item, id: "login", category: "LOGIN" }]);
    });
    expect(list).toHaveLength(1);
    expect(list[0]?.descriptor).toMatchObject({ provider: "1password", brand: "Visa", last4: "0042" });
    const descriptor = JSON.stringify(list[0]?.descriptor);
    for (const privateValue of [fixtureCard.number, fixtureCard.id, "fixture-vault", executable]) {
      expect(descriptor).not.toContain(privateValue);
    }
    const item = {
      id: fixtureCard.id, category: "CREDIT_CARD", vault: { id: "fixture-vault" }, version: 7,
      fields: [{ id: "ccnum", value: fixtureCard.number }],
    };
    for (const altered of [
      { id: "wrong-card" }, { category: "LOGIN" }, { vault: { id: "wrong-vault" } }, { version: 8 },
    ]) {
      const result = await readOnePasswordCardForApprovedFill(home, fixtureCard.id, undefined, async (_source, args) => {
        expect(args).toEqual(["item", "get", fixtureCard.id, "--format", "json", "--vault", "fixture-vault"]);
        return JSON.stringify({ ...item, ...altered });
      }, list[0]?.onePasswordIdentity);
      expect(result).toEqual({ locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" });
    }
    const detected = inspectPaymentHealth(home).filter(row => row.id === "1password");
    const ready = await verifyPaymentHealth(home, detected, { runOp: async () => "[]" });
    expect(ready[0]).toMatchObject({ state: "ready", cardCount: 0, verification: "verified" });
    const locked = await verifyPaymentHealth(home, ready, {
      runOp: async () => { throw new Error("locked"); },
    });
    expect(locked[0]).toMatchObject({ state: "locked", verification: "locked" });
    expect(locked[0]?.cardCount).toBeUndefined();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test.skipIf(process.platform === "win32")("custom CLI card reads honor exact scope, explicit access, one-use approval, and adapter version", async () => {
  const home = mkdtempSync(join(tmpdir(), "hh-custom-payment-fixture-"));
  try {
    const executable = join(home, "fixture-bridge");
    const reads = join(home, "fixture-reads");
    writeFileSync(executable, [
      "#!/bin/sh",
      '[ "$1" = fixture-card ] || exit 1',
      `printf r >> '${reads}'`,
      `printf '%s\\n' '${JSON.stringify(fixtureCard)}'`,
    ].join("\n") + "\n", { mode: 0o700 });
    writeFileSync(join(home, "payment-bridges.json"), JSON.stringify([{
      ...scope, controlId: "fixture-bridge",
      provider: { kind: "cli", executable, args: ["$key"], valuePath: [] },
      cards: [{ id: fixtureCard.id, last4: "0042" }],
    }]));
    const controls: PaymentProviderEntry[] = [
      { id: "bitwarden", kind: "bitwarden", enabled: false },
      { id: "1password", kind: "1password", enabled: false },
      { id: "stripe_link", kind: "stripe_link", enabled: false },
      { id: "fixture-bridge", kind: "cli", enabled: true },
    ];
    const [method] = await listPaymentMethods(home, controls, undefined, scope);
    expect(method).toMatchObject({ provider: "custom", last4: "0042" });
    expect(JSON.stringify(method)).not.toContain(fixtureCard.id);
    expect(JSON.stringify(method)).not.toContain(fixtureCard.number);
    for (const otherScope of [
      { ...scope, clientId: "other-client" }, { ...scope, profileId: "other-profile" },
      { ...scope, origin: "https://other.example" },
    ]) {
      expect(await listPaymentMethods(home, controls, undefined, otherScope)).toEqual([]);
    }
    expect(await listPaymentMethods(home, controls.slice(0, 3), undefined, scope)).toEqual([]);
    expect(inspectPaymentHealth(home).find(row => row.id === "custom")).toMatchObject({ cardCount: 1 });

    let mode: "block" | "ask" | "allow" = "ask";
    let pageUrl = origin + "/cart";
    const visitedFields: unknown[] = [];
    const makePage = () => {
      const frame = {
        url: () => pageUrl,
        evaluate: async (_fn: unknown, arg: { fieldKind: string; nextVal: string }) => {
          if (arg.fieldKind !== "number") return false;
          visitedFields.push(arg.nextVal);
          return true;
        },
      };
      return { url: () => pageUrl, isClosed: () => false, mainFrame: () => frame, frames: () => [frame] };
    };
    const pages = { primary: makePage(), secondary: makePage() };
    const registry = new SignInChallengeRegistry();
    const host = {
      homeDir: home,
      policy: {
        evaluateNavigation: () => ({ allowed: true }),
        evaluateAgentPayments: () => ({ mode }),
      },
      store: {
        getClient: () => undefined,
        getProfile: () => undefined,
        controls: { read: () => ({ controls: { payments: controls } }) },
      },
      authChallenges: registry,
      enqueueClientOp: (_profile: string, _client: string, run: () => unknown) => run(),
      requireExistingClientTab: async (_client: string, _profile: string, id: keyof typeof pages = "primary") => ({
        tabId: id, page: pages[id],
      }),
      buildTakeoverUrl: () => "https://portal.example",
    } as unknown as RuntimeVaultChallengesHost;
    const fill = (challengeId?: string, tabId = "primary") =>
      runtimeFillPaymentMethod(host, scope.clientId, scope.profileId, scope.origin, method!.handle, { challengeId, tabId });

    mode = "block";
    expect((await fill()).status).toBe("blocked");
    mode = "ask";
    const requested = await fill();
    expect(requested.status).toBe("consent_required");
    const challenge = requested.challenge_id!;
    expect(JSON.stringify(runtimeListAuthChallenges(host))).not.toContain(fixtureCard.number);
    expect((await fill(challenge)).status).toBe("blocked");
    expect(registry.approve(challenge)).toBeTruthy();
    expect((await fill(challenge, "secondary")).status).toBe("blocked");
    pageUrl = origin + "/other-cart";
    expect((await fill(challenge)).status).toBe("blocked");
    pageUrl = origin + "/cart";
    expect(existsSync(reads)).toBe(false);
    const filled = await fill(challenge);
    expect(filled).toMatchObject({ status: "payment_filled", filled_fields: ["number"] });
    expect(JSON.stringify(filled)).not.toContain(fixtureCard.number);
    expect(visitedFields).toEqual([fixtureCard.number]);
    expect((await fill(challenge)).status).toBe("blocked");

    const next = (await fill()).challenge_id!;
    expect(registry.approve(next)).toBeTruthy();
    appendFileSync(executable, "# new adapter version\n");
    expect((await fill(next)).status).toBe("blocked");
    expect(readFileSync(reads, "utf8")).toBe("r");

    mode = "allow";
    expect(await fill()).toMatchObject({ status: "payment_filled", challenge_id: null });
    expect(readFileSync(reads, "utf8")).toBe("rr");
    controls[3]!.enabled = false;
    expect((await fill()).status).toBe("blocked");
    expect(readFileSync(reads, "utf8")).toBe("rr");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DetectedPaymentHealthSummarySchema } from "../../../packages/contracts/src/cloud";
import {
  inspectCustomPaymentHealth,
  listCustomPaymentCards,
  readCustomPaymentCard,
} from "../../../src/browser/vault/custom-payment-bridges";
import { sanitizePaymentHealthSummaries } from "../../../src/cloud/sanitizer";

function writeExecutableScript(dir: string, name: string, scriptBody: string): string {
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, scriptBody, { mode: 0o700 });
  return filePath;
}

describe("custom payment bridge health honesty and fail-closed verification", () => {
  test("preserves verification: unverified through sanitizer and contract schema and supports old-node payloads", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-pay-health-"));
    try {
      const helperPath = writeExecutableScript(home, "custom-pay-helper.sh", "#!/bin/sh\necho '{}'\n");
      fs.writeFileSync(
        path.join(home, "payment-bridges.json"),
        JSON.stringify([
          {
            controlId: "corp_cards",
            clientId: "client_1",
            profileId: "work",
            origin: "https://checkout.example.com",
            provider: {
              kind: "cli",
              executable: helperPath,
              args: ["$key"],
              valuePath: [],
            },
            cards: [{ id: "card_1", last4: "4242" }],
          },
        ]),
      );

      const health = inspectCustomPaymentHealth(home);
      expect(health).toHaveLength(1);
      expect(health[0]?.id).toBe("custom");
      expect(health[0]?.verification).toBe("unverified");

      const sanitized = sanitizePaymentHealthSummaries(health);
      expect(sanitized).toEqual([
        {
          id: "custom",
          state: "ready",
          configured: true,
          cardCount: 1,
          verification: "unverified",
        },
      ]);

      // Even if a caller attempts to report custom as verified, sanitizer enforces unverified.
      const spoofed = sanitizePaymentHealthSummaries([
        { id: "custom", state: "ready", configured: true, cardCount: 1, verification: "verified" },
      ]);
      expect(spoofed?.[0]?.verification).toBe("unverified");

      // Backward compatibility: older nodes omitting verification still parse cleanly.
      const oldNodePayload = DetectedPaymentHealthSummarySchema.safeParse({
        id: "custom",
        state: "ready",
        configured: true,
        cardCount: 1,
      });
      expect(oldNodePayload.success).toBe(true);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  test.skipIf(process.platform === "win32")("fails closed on disabled/revoked providers, mismatched card identity/last4, tampered executable, and malicious metadata", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-pay-failclosed-"));
    try {
      const helperPath = writeExecutableScript(
        home,
        "bridge.sh",
        '#!/bin/sh\necho \'{"id":"card_1","number":"4242424242429999","expMonth":"12","expYear":"2029"}\'\n',
      );
      fs.writeFileSync(
        path.join(home, "payment-bridges.json"),
        JSON.stringify([
          {
            controlId: "corp_cards",
            clientId: "client_1",
            profileId: "work",
            origin: "https://checkout.example.com",
            provider: {
              kind: "cli",
              executable: helperPath,
              args: ["$key"],
              valuePath: [],
            },
            cards: [{ id: "card_1", last4: "4242" }],
          },
        ]),
      );

      const scope = { clientId: "client_1", profileId: "work", origin: "https://checkout.example.com" };

      // 1. Disabled/revoked provider in controls returns no cards and fails closed on read.
      expect(
        listCustomPaymentCards(home, scope, [{ id: "corp_cards", kind: "cli", enabled: false }]),
      ).toEqual([]);
      const revokedRead = await readCustomPaymentCard(home, "corp_cards", "any-version", "card_1", scope, [
        { id: "corp_cards", kind: "cli", enabled: false },
      ]);
      expect(revokedRead.card).toBeUndefined();
      expect(revokedRead.errorCode).toBe("VAULT_SECRET_NOT_FOUND");

      // 2. Enabled provider lists card metadata without raw PAN; mismatched last4 (9999 vs 4242) fails closed.
      const enabledControls = [{ id: "corp_cards", kind: "cli" as const, enabled: true }];
      const cards = listCustomPaymentCards(home, scope, enabledControls);
      expect(cards).toHaveLength(1);
      expect(JSON.stringify(cards)).not.toContain("4242424242429999");

      const mismatchRead = await readCustomPaymentCard(
        home,
        "corp_cards",
        cards[0]!.version,
        "card_1",
        scope,
        enabledControls,
      );
      expect(mismatchRead.card).toBeUndefined();
      expect(mismatchRead.errorCode).toBe("VAULT_SECRET_NOT_FOUND");

      // 3. Tampered executable invalidates fingerprint version.
      fs.appendFileSync(helperPath, "\n# tampered\n");
      const tamperedRead = await readCustomPaymentCard(
        home,
        "corp_cards",
        cards[0]!.version,
        "card_1",
        scope,
        enabledControls,
      );
      expect(tamperedRead.card).toBeUndefined();
      expect(tamperedRead.errorCode).toBe("VAULT_SECRET_NOT_FOUND");

      // 4. Malicious metadata (HTTP origin, reserved ID) is rejected completely.
      fs.writeFileSync(
        path.join(home, "payment-bridges.json"),
        JSON.stringify([
          {
            controlId: "bitwarden",
            clientId: "client_1",
            profileId: "work",
            origin: "http://insecure.example.com",
            provider: { kind: "cli", executable: helperPath, args: [], valuePath: [] },
            cards: [{ id: "card_1", last4: "4242" }],
          },
        ]),
      );
      expect(inspectCustomPaymentHealth(home)).toEqual([]);
      expect(listCustomPaymentCards(home, scope, enabledControls)).toEqual([]);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

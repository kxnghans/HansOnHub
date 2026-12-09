import { describe, expect, it } from "bun:test";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core";

describe("PolicyEvaluator", () => {
  it("normalizes canonical origins and rejects non-HTTP(S) schemes and embedded credentials", () => {
    const store = new SqliteStateStore(":memory:");
    const policy = new PolicyEvaluator(store);

    try {
      expect(policy.normalizeOrigin("HTTPS://Example.COM:443/a/b?c=1#d")).toBe("https://example.com");
      expect(policy.normalizeOrigin("http://127.0.0.1:80/test")).toBe("http://127.0.0.1");
      expect(policy.normalizeOrigin("http://127.0.0.1:4321/api")).toBe("http://127.0.0.1:4321");

      const rejectedUrls = [
        "file:///C:/Windows/System32/drivers/etc/hosts",
        "javascript:alert(1)",
        "data:text/html,<h1>hi</h1>",
        "chrome://settings",
        "chrome-extension://abcdefghijklmnop/popup.html",
        "about:blank",
        "ftp://example.com/file",
        "https://user:pass@example.com/dashboard",
        "not-a-valid-url",
        "",
      ];

      for (const candidate of rejectedUrls) {
        expect(policy.normalizeOrigin(candidate)).toBeNull();
      }
    } finally {
      store.close();
    }
  });

  it("enforces default-deny across navigations and network requests with exact origin matching", () => {
    const store = new SqliteStateStore(":memory:");
    const evaluator = new PolicyEvaluator(store);

    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/profiles/work",
      });
      const { client } = store.createClient("Reader Client");

      // Default deny before any grant.
      const beforeGrant = evaluator.evaluateNavigation(client.id, profile.id, "https://site-a.test/home");
      expect(beforeGrant.allowed).toBe(false);
      expect(beforeGrant.reasonCode).toBe("ORIGIN_NOT_ALLOWED");

      // Grant Site A only.
      const grant = store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://site-a.test",
        readAllowed: true,
        interactMode: "deny",
      });

      // Exact origin allowed for navigation and subresources.
      const navAllowed = evaluator.evaluateNavigation(
        client.id,
        profile.id,
        "https://site-a.test:443/inbox?page=2"
      );
      expect(navAllowed.allowed).toBe(true);
      expect(navAllowed.policyId).toBe(grant.id);
      expect(navAllowed.origin).toBe("https://site-a.test");

      expect(
        evaluator.evaluateNetworkRequest(client.id, profile.id, "https://site-a.test/api/me", "fetch")
          .allowed
      ).toBe(true);

      // Subdomain, different scheme, different port, and Site B MUST all be denied.
      const deniedTargets: Array<[string, "document" | "sub_frame" | "fetch" | "image" | "script"]> = [
        ["https://site-b.test/landing", "document"],
        ["https://sub.site-a.test/frame", "sub_frame"],
        ["http://site-a.test/downgrade", "document"],
        ["https://site-a.test:8443/alt-port", "fetch"],
        ["https://site-a.test.evil.com/pixel.png", "image"],
        ["https://cdn.thirdparty.test/app.js", "script"],
      ];

      for (const [url, resourceType] of deniedTargets) {
        const decision = evaluator.evaluateNetworkRequest(client.id, profile.id, url, resourceType);
        expect(decision.allowed).toBe(false);
        expect(decision.reasonCode).toBe("ORIGIN_NOT_ALLOWED");
      }

      // Non-HTTP schemes and credentialed URLs fail closed with specific reason codes.
      expect(
        evaluator.evaluateNavigation(client.id, profile.id, "file:///etc/passwd").reasonCode
      ).toBe("UNSUPPORTED_SCHEME");
      expect(
        evaluator.evaluateNavigation(client.id, profile.id, "about:blank").reasonCode
      ).toBe("UNSUPPORTED_SCHEME");
      expect(
        evaluator.evaluateNavigation(client.id, profile.id, "https://u:p@site-a.test/").reasonCode
      ).toBe("URL_CREDENTIALS_NOT_ALLOWED");

      // Unknown client or profile fails closed with explicit reason codes.
      expect(
        evaluator.evaluateNavigation("cli_missing", profile.id, "https://site-a.test/").reasonCode
      ).toBe("CLIENT_NOT_FOUND");
      expect(
        evaluator.evaluateNavigation(client.id, "prof_missing", "https://site-a.test/").reasonCode
      ).toBe("PROFILE_NOT_FOUND");

      // Policy with readAllowed=false denies both navigation and interaction.
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://no-read.test",
        readAllowed: false,
        interactMode: "allow",
      });
      expect(
        evaluator.evaluateNavigation(client.id, profile.id, "https://no-read.test/").reasonCode
      ).toBe("READ_NOT_ALLOWED");
      expect(
        evaluator.evaluateInteraction({
          clientId: client.id,
          profileId: profile.id,
          currentUrl: "https://no-read.test/",
          actionType: "click",
          targetHash: evaluator.hashActionTarget("click", "#btn"),
        }).reasonCode
      ).toBe("READ_NOT_ALLOWED");

      // Revoked client fails closed immediately even with an existing policy.
      store.revokeClient(client.id);
      const afterRevoke = evaluator.evaluateNavigation(client.id, profile.id, "https://site-a.test/");
      expect(afterRevoke.allowed).toBe(false);
      expect(afterRevoke.reasonCode).toBe("CLIENT_REVOKED");
    } finally {
      store.close();
    }
  });

  it("enforces deny, allow, and single-use approve interaction modes with deterministic target hashing", () => {
    const store = new SqliteStateStore(":memory:");
    const evaluator = new PolicyEvaluator(store);

    try {
      const profile = store.createProfile({
        id: "ops",
        name: "Ops",
        userDataDir: "/tmp/profiles/ops",
      });
      const { client } = store.createClient("Writer Client");

      const hash1 = evaluator.hashActionTarget("fill", "  #email-input ", "alice@example.com");
      const hash2 = evaluator.hashActionTarget("fill", "#email-input", "alice@example.com");
      const hashDifferentVal = evaluator.hashActionTarget("fill", "#email-input", "bob@example.com");
      expect(hash1).toBe(hash2);
      expect(hash1).toMatch(/^[0-9a-f]{64}$/);
      expect(hash1).not.toBe(hashDifferentVal);

      // Mode: deny
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://app.test",
        readAllowed: true,
        interactMode: "deny",
      });
      const denyDecision = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://app.test/form",
        actionType: "fill",
        targetHash: hash1,
      });
      expect(denyDecision.allowed).toBe(false);
      expect(denyDecision.requiresApproval).toBe(false);
      expect(denyDecision.reasonCode).toBe("INTERACTION_DENIED");

      // Mode: allow
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://app.test",
        readAllowed: true,
        interactMode: "allow",
      });
      const allowDecision = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://app.test/form",
        actionType: "fill",
        targetHash: hash1,
      });
      expect(allowDecision.allowed).toBe(true);
      expect(allowDecision.requiresApproval).toBe(false);
      expect(allowDecision.reasonCode).toBe("ALLOWED");

      // Mode: approve
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://app.test",
        readAllowed: true,
        interactMode: "approve",
      });

      // Without approvalId -> requiresApproval = true
      const needsApproval = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://app.test/form",
        actionType: "fill",
        targetHash: hash1,
      });
      expect(needsApproval.allowed).toBe(false);
      expect(needsApproval.requiresApproval).toBe(true);
      expect(needsApproval.reasonCode).toBe("APPROVAL_REQUIRED");

      // Create & approve a single-use approval bound to hash1
      const approval = store.createApproval({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://app.test",
        actionType: "fill",
        targetSummary: "Fill #email-input",
        targetHash: hash1,
      });
      store.decideApproval(approval.id, "approved");

      // Wrong targetHash is rejected without consuming approval
      const wrongTarget = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://app.test/form",
        actionType: "fill",
        targetHash: hashDifferentVal,
        approvalId: approval.id,
      });
      expect(wrongTarget.allowed).toBe(false);
      expect(wrongTarget.reasonCode).toBe("APPROVAL_INVALID");

      // Exact match consumes approval and allows execution once
      const approvedExec = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://app.test/form",
        actionType: "fill",
        targetHash: hash1,
        approvalId: approval.id,
      });
      expect(approvedExec.allowed).toBe(true);
      expect(approvedExec.reasonCode).toBe("APPROVAL_CONSUMED");

      // Replay with the same approvalId is denied
      const replayExec = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://app.test/form",
        actionType: "fill",
        targetHash: hash1,
        approvalId: approval.id,
      });
      expect(replayExec.allowed).toBe(false);
      expect(replayExec.reasonCode).toBe("APPROVAL_INVALID");
    } finally {
      store.close();
    }
  });
});

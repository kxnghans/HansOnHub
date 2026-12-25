import { describe, expect, it } from "bun:test";
import { PolicyEvaluator, SqliteStateStore, mapInteractActionToCategory } from "../../../src/core";

describe("PolicyEvaluator", () => {
  it("normalizes canonical origins, hard-blocks SSRF loopback/private IPs by default, and allows loopback only with explicit opt-in", () => {
    const store = new SqliteStateStore(":memory:");
    const policy = new PolicyEvaluator(store);
    const prevAllowLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;

    try {
      delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
      expect(policy.normalizeOrigin("HTTPS://Example.COM:443/a/b?c=1#d")).toBe("https://example.com");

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

      // Default SSRF hard-blocking: loopback, unspecified, RFC 1918, link-local, IPv6 ULA/link-local, IPv4-mapped.
      const ssrfBlockedByDefault = [
        "http://localhost:3000/app",
        "http://sub.localhost/api",
        "http://127.0.0.1:80/test",
        "http://127.0.0.1:4321/api",
        "http://[::1]:8080/admin",
        "http://0.0.0.0:8080/",
        "http://10.0.0.1/internal",
        "http://172.16.0.1/internal",
        "http://172.31.255.254/internal",
        "http://192.168.1.1/router",
        "http://169.254.169.254/latest/meta-data/",
        "http://[fe80::1]/link-local",
        "http://[fc00::1]/ula",
        "http://[fd12:3456::1]/ula",
        "http://[::ffff:127.0.0.1]/mapped-loopback",
        "http://[::ffff:192.168.1.10]/mapped-private",
      ];

      const profile = store.createProfile({
        id: "ssrf-prof",
        name: "SSRF Test",
        userDataDir: "/tmp/profiles/ssrf-prof",
      });
      const { client } = store.createClient("SSRF Tester");

      for (const candidate of ssrfBlockedByDefault) {
        expect(policy.normalizeOrigin(candidate)).toBeNull();
        const decision = policy.evaluateNavigation(client.id, profile.id, candidate);
        expect(decision.allowed).toBe(false);
        expect(decision.reasonCode).toBe("SSRF_BLOCKED");
      }

      // Explicit local dev/E2E opt-in allows ONLY loopback while keeping private/link-local blocked.
      process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";
      expect(policy.normalizeOrigin("http://127.0.0.1:80/test")).toBe("http://127.0.0.1");
      expect(policy.normalizeOrigin("http://127.0.0.1:4321/api")).toBe("http://127.0.0.1:4321");
      expect(policy.normalizeOrigin("http://localhost:3000/app")).toBe("http://localhost:3000");
      expect(policy.normalizeOrigin("http://[::1]:8080/app")).toBe("http://[::1]:8080");

      const stillBlockedPrivate = [
        "http://0.0.0.0:8080/",
        "http://10.0.0.1/internal",
        "http://172.16.0.1/internal",
        "http://192.168.1.1/router",
        "http://169.254.169.254/latest/meta-data/",
        "http://[fe80::1]/link-local",
        "http://[fc00::1]/ula",
        "http://[::ffff:192.168.1.10]/mapped-private",
      ];
      for (const candidate of stillBlockedPrivate) {
        expect(policy.normalizeOrigin(candidate)).toBeNull();
        expect(policy.evaluateNavigation(client.id, profile.id, candidate).reasonCode).toBe(
          "SSRF_BLOCKED"
        );
      }
    } finally {
      if (prevAllowLoopback === undefined) {
        delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
      } else {
        process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = prevAllowLoopback;
      }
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

      // Enable Strict Mode (site opt-in allowlist) to verify default-deny enforcement.
      const { revision, controls } = store.controls.read();
      store.controls.save(revision, { ...controls, hub: { ...controls.hub, strictMode: true } });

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

  it("maps generalized human-grade actions to Read/Write/Files categories and binds pointer targets in hashActionTarget", () => {
    expect(mapInteractActionToCategory("hover")).toBe("read");
    expect(mapInteractActionToCategory("copy")).toBe("read");
    expect(mapInteractActionToCategory("wheel")).toBe("scroll");
    expect(mapInteractActionToCategory("double_click")).toBe("click");
    expect(mapInteractActionToCategory("right_click")).toBe("click");
    expect(mapInteractActionToCategory("drag")).toBe("click");
    expect(mapInteractActionToCategory("evaluate")).toBe("evaluate");
    expect(mapInteractActionToCategory("paste")).toBe("fill");
    expect(mapInteractActionToCategory("fill_form")).toBe("fill");
    expect(mapInteractActionToCategory("check")).toBe("select");
    expect(mapInteractActionToCategory("uncheck")).toBe("select");
    expect(mapInteractActionToCategory("print_to_pdf")).toBe("download");

    const store = new SqliteStateStore(":memory:");
    const evaluator = new PolicyEvaluator(store);
    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/profiles/work",
      });
      const { client } = store.createClient("Reader Bot");

      // Read=On, Write=Off, Files=Off
      const cur = store.controls.read();
      store.controls.save(cur.revision, {
        ...cur.controls,
        hub: { strictMode: false, read: true, write: false, files: false, submitAndDelete: false },
      });

      // hover, copy & wheel remain allowed under Read-only posture (Principle #2: copy is pure in-page read)
      expect(
        evaluator.evaluateInteraction({
          clientId: client.id,
          profileId: profile.id,
          currentUrl: "https://app.test/docs",
          actionType: "hover",
          targetHash: evaluator.hashActionTarget("hover", "", undefined, undefined, { x: 10, y: 20 }),
        }).allowed,
      ).toBe(true);
      expect(
        evaluator.evaluateInteraction({
          clientId: client.id,
          profileId: profile.id,
          currentUrl: "https://app.test/docs",
          actionType: "copy",
          targetHash: evaluator.hashActionTarget("copy", "#item"),
        }).allowed,
      ).toBe(true);
      expect(
        evaluator.evaluateInteraction({
          clientId: client.id,
          profileId: profile.id,
          currentUrl: "https://app.test/docs",
          actionType: "wheel",
          targetHash: evaluator.hashActionTarget("wheel", ""),
        }).allowed,
      ).toBe(true);

      // Write actions are blocked when Write=Off
      for (const writeAction of ["double_click", "right_click", "drag", "paste", "fill_form", "check", "uncheck"] as const) {
        const res = evaluator.evaluateInteraction({
          clientId: client.id,
          profileId: profile.id,
          currentUrl: "https://app.test/docs",
          actionType: writeAction,
          targetHash: evaluator.hashActionTarget(writeAction, "#item"),
        });
        expect(res.allowed).toBe(false);
        expect(res.reasonCode).toBe("WRITE_DISABLED");
      }

      // evaluate is strictly Advanced-only (P0 #1)
      const evalDenied = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://app.test/docs",
        actionType: "evaluate",
        targetHash: evaluator.hashActionTarget("evaluate", "", undefined, undefined, { expression: "1+1" }),
      });
      expect(evalDenied.allowed).toBe(false);
      expect(evalDenied.reasonCode).toBe("ADVANCED_CLIENT_REQUIRED");

      // print_to_pdf is governed by Files (not Write)
      const pdfFilesOff = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://app.test/docs",
        actionType: "print_to_pdf",
        targetHash: evaluator.hashActionTarget("print_to_pdf", ""),
      });
      expect(pdfFilesOff.allowed).toBe(false);
      expect(pdfFilesOff.reasonCode).toBe("FILES_DISABLED");

      const next = store.controls.read();
      store.controls.save(next.revision, {
        ...next.controls,
        hub: { ...next.controls.hub, files: true },
      });
      expect(
        evaluator.evaluateInteraction({
          clientId: client.id,
          profileId: profile.id,
          currentUrl: "https://app.test/docs",
          actionType: "print_to_pdf",
          targetHash: evaluator.hashActionTarget("print_to_pdf", ""),
        }).allowed,
      ).toBe(true);

      // Write=On allows double_click, right_click, drag, copy, paste without extra popups
      const withWrite = store.controls.read();
      store.controls.save(withWrite.revision, {
        ...withWrite.controls,
        hub: { ...withWrite.controls.hub, write: true },
      });
      for (const writeAction of ["double_click", "right_click", "drag", "copy", "paste"] as const) {
        expect(
          evaluator.evaluateInteraction({
            clientId: client.id,
            profileId: profile.id,
            currentUrl: "https://app.test/docs",
            actionType: writeAction,
            targetHash: evaluator.hashActionTarget(writeAction, "#item"),
          }).allowed,
        ).toBe(true);
      }

      // Explicit site policy with Write=Off still permits hover (read)
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://readonly.test",
        readAllowed: true,
        interactMode: "allow",
      });
      const ro = store.controls.read();
      store.controls.save(ro.revision, {
        ...ro.controls,
        sites: { "https://readonly.test": { write: false } },
      });
      expect(
        evaluator.evaluateInteraction({
          clientId: client.id,
          profileId: profile.id,
          currentUrl: "https://readonly.test/view",
          actionType: "hover",
          targetHash: evaluator.hashActionTarget("hover", "#menu"),
        }).allowed,
      ).toBe(true);

      // hashActionTarget binds x, y, toX, toY, text, button and preserves legacy hash when omitted
      const baseHash = evaluator.hashActionTarget("click", "#btn");
      const emptyMetaHash = evaluator.hashActionTarget("click", "#btn", undefined, undefined, {});
      expect(emptyMetaHash).toBe(baseHash);

      const h1 = evaluator.hashActionTarget("drag", "", undefined, undefined, {
        x: 10,
        y: 20,
        toX: 100,
        toY: 200,
        button: "left",
      });
      const hDiffX = evaluator.hashActionTarget("drag", "", undefined, undefined, {
        x: 11,
        y: 20,
        toX: 100,
        toY: 200,
        button: "left",
      });
      const hDiffToY = evaluator.hashActionTarget("drag", "", undefined, undefined, {
        x: 10,
        y: 20,
        toX: 100,
        toY: 201,
        button: "left",
      });
      const hDiffButton = evaluator.hashActionTarget("drag", "", undefined, undefined, {
        x: 10,
        y: 20,
        toX: 100,
        toY: 200,
        button: "right",
      });
      const hTextA = evaluator.hashActionTarget("click", "", undefined, undefined, { text: "Save" });
      const hTextB = evaluator.hashActionTarget("click", "", undefined, undefined, { text: "Delete" });

      expect(h1).not.toBe(hDiffX);
      expect(h1).not.toBe(hDiffToY);
      expect(h1).not.toBe(hDiffButton);
      expect(hTextA).not.toBe(hTextB);
    } finally {
      store.close();
    }
  });
});

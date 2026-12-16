import { Readable } from "node:stream";
import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BlockedOriginTracker } from "../../../src/browser/interceptor";
import { normalizeUploadStagingPaths } from "../../../src/browser/page-ops";
import {
  MAX_STAGED_CHUNK_BYTES,
  listProfileStagedFiles,
  readProfileStagedFileChunk,
  saveCapturedDownload,
} from "../../../src/browser/staging";
import { buildServicePlan } from "../../../src/cli/service";
import { CloudSyncCoordinator } from "../../../src/cloud/coordinator";
import { sanitizeControlPlaneSnapshot } from "../../../src/cloud/sanitizer";
import {
  deriveWildcardBaseOrigin,
  isMultiTenantBaseDomain,
  isWildcardPolicyOrigin,
  matchesPolicyOrigin,
  parsePolicyOrigin,
} from "../../../src/contracts";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core";

describe("Hub-first wildcard scoping, actionRules, screenshot gate, and tracker bucketing", () => {
  it("parses safe wildcard origins and rejects multi-tenant shared hosts, public suffixes, and IPs", () => {
    expect(parsePolicyOrigin("https://*.google.com")).toBe("https://*.google.com");
    expect(parsePolicyOrigin("HTTPS://*.BBC.CO.UK")).toBe("https://*.bbc.co.uk");
    expect(parsePolicyOrigin("https://docs.google.com/document/d/123")).toBe("https://docs.google.com");
    expect(isWildcardPolicyOrigin("https://*.google.com")).toBe(true);
    expect(isWildcardPolicyOrigin("https://docs.google.com")).toBe(false);

    expect(isMultiTenantBaseDomain("pages.dev")).toBe(true);
    expect(isMultiTenantBaseDomain("app.pages.dev")).toBe(true);
    expect(isMultiTenantBaseDomain("co.uk")).toBe(true);
    expect(isMultiTenantBaseDomain("co.za")).toBe(true);
    expect(isMultiTenantBaseDomain("com.ar")).toBe(true);
    expect(isMultiTenantBaseDomain("org.gh")).toBe(true);
    expect(isMultiTenantBaseDomain("bbc.co.uk")).toBe(false);
    expect(isMultiTenantBaseDomain("example.co.za")).toBe(false);
    expect(isMultiTenantBaseDomain("google.com")).toBe(false);

    const rejected = [
      "https://*.pages.dev",
      "https://*.github.io",
      "https://*.vercel.app",
      "https://*.ts.net",
      "https://*.s3.amazonaws.com",
      "https://*.co.uk",
      "https://*.co.za",
      "https://*.com.ar",
      "https://*.co.il",
      "https://*.org.gh",
      "https://*.127.0.0.1",
      "http://*.localhost",
      "https://*.google.com:8443",
    ];
    for (const candidate of rejected) {
      expect(() => parsePolicyOrigin(candidate)).toThrow();
    }
  });

  it("derives safe wildcard base domains and enforces strict scheme + label boundaries", () => {
    expect(deriveWildcardBaseOrigin("https://docs.google.com")).toBe("https://*.google.com");
    expect(deriveWildcardBaseOrigin("https://news.bbc.co.uk")).toBe("https://*.bbc.co.uk");
    expect(deriveWildcardBaseOrigin("https://shop.example.co.za")).toBe("https://*.example.co.za");
    expect(deriveWildcardBaseOrigin("https://example.co.za")).toBe("https://*.example.co.za");
    expect(deriveWildcardBaseOrigin("https://co.za")).toBeNull();
    expect(deriveWildcardBaseOrigin("https://portal.gov.gh")).toBe("https://*.portal.gov.gh");
    expect(deriveWildcardBaseOrigin("https://gov.gh")).toBeNull();
    expect(deriveWildcardBaseOrigin("https://my-site.pages.dev")).toBeNull();
    expect(deriveWildcardBaseOrigin("https://app.github.io")).toBeNull();
    expect(deriveWildcardBaseOrigin("http://localhost:4321")).toBeNull();
    expect(deriveWildcardBaseOrigin("https://docs.google.com:8443")).toBeNull();

    expect(matchesPolicyOrigin("https://*.google.com", "https://google.com")).toBe(true);
    expect(matchesPolicyOrigin("https://*.google.com", "https://docs.google.com")).toBe(true);
    expect(matchesPolicyOrigin("https://*.google.com", "https://a.b.google.com")).toBe(true);
    expect(matchesPolicyOrigin("https://*.google.com", "https://evilgoogle.com")).toBe(false);
    expect(matchesPolicyOrigin("https://*.google.com", "http://docs.google.com")).toBe(false);
    expect(matchesPolicyOrigin("https://*.google.com", "https://docs.google.com:8443")).toBe(false);
  });

  it("matches wildcard policies in SQLite with exact-origin precedence and persists actionRules", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/profiles/work",
      });
      const { client } = store.createClient("Executor");

      const wildcard = store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://*.google.com",
        readAllowed: true,
        interactMode: "allow",
        actionRules: { screenshot: "block" },
      });
      expect(wildcard.origin).toBe("https://*.google.com");
      expect(wildcard.actionRules).toEqual({ screenshot: "block" });

      // Subdomains resolve to the wildcard policy.
      const docsPolicy = store.getActivePolicy(client.id, profile.id, "https://docs.google.com");
      expect(docsPolicy?.id).toBe(wildcard.id);
      expect(docsPolicy?.actionRules).toEqual({ screenshot: "block" });

      // Exact origin overrides wildcard precedence.
      const mailDeny = store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://mail.google.com",
        readAllowed: false,
        interactMode: "deny",
      });
      const mailPolicy = store.getActivePolicy(client.id, profile.id, "https://mail.google.com");
      expect(mailPolicy?.id).toBe(mailDeny.id);
      expect(mailPolicy?.readAllowed).toBe(false);

      // updatePolicyTier updates actionRules without losing tier state.
      const updated = store.updatePolicyTier({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://*.google.com",
        readAllowed: true,
        interactMode: "allow",
        actionRules: { screenshot: "block", download: "block" },
      });
      expect(updated.actionRules).toEqual({ screenshot: "block", download: "block" });
    } finally {
      store.close();
    }
  });

  it("enforces screenshot opt-out rules independently of read access", () => {
    const store = new SqliteStateStore(":memory:");
    const evaluator = new PolicyEvaluator(store);
    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/profiles/work",
      });
      const { client } = store.createClient("Executor");

      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://*.google.com",
        readAllowed: true,
        interactMode: "allow",
        actionRules: { screenshot: "block" },
      });

      const nav = evaluator.evaluateNavigation(client.id, profile.id, "https://docs.google.com/doc");
      expect(nav.allowed).toBe(true);

      const shot = evaluator.evaluateScreenshot(client.id, profile.id, "https://docs.google.com/doc");
      expect(shot.allowed).toBe(false);
      expect(shot.reasonCode).toBe("SCREENSHOT_BLOCKED");

      // Cascade lock on screenshot blocks even when origin policy allows everything.
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://github.com",
        readAllowed: true,
        interactMode: "allow",
      });
      expect(evaluator.evaluateScreenshot(client.id, profile.id, "https://github.com/").allowed).toBe(true);

      store.upsertPolicyCascadeRule({
        scopeLevel: "action",
        actionCategory: "screenshot",
        tier: "block",
        locked: true,
        note: "Disable screenshots globally",
      });
      const cascadeBlocked = evaluator.evaluateScreenshot(client.id, profile.id, "https://github.com/");
      expect(cascadeBlocked.allowed).toBe(false);
      expect(cascadeBlocked.reasonCode).toBe("SCREENSHOT_BLOCKED");
    } finally {
      store.close();
    }
  });

  it("buckets silent trackers separately from functional blocked origins unless includeTrackers is set", () => {
    const tracker = new BlockedOriginTracker();
    tracker.record({
      clientId: "cli_1",
      profileId: "work",
      requestUrl: "https://github.githubassets.com/app.js",
      resourceType: "script",
      isTracker: false,
    });
    tracker.record({
      clientId: "cli_1",
      profileId: "work",
      requestUrl: "https://www.google-analytics.com/g/collect",
      resourceType: "fetch",
      isTracker: true,
    });
    tracker.record({
      clientId: "cli_1",
      profileId: "work",
      requestUrl: "https://www.google-analytics.com/g/collect",
      resourceType: "xhr",
      isTracker: true,
    });

    const functionalOnly = tracker.list();
    expect(functionalOnly.length).toBe(1);
    expect(functionalOnly[0]?.origin).toBe("https://github.githubassets.com");
    expect(functionalOnly[0]?.isTracker).toBeUndefined();

    const withTrackers = tracker.list({ includeTrackers: true });
    expect(withTrackers.length).toBe(2);
    const ga = withTrackers.find((e) => e.origin === "https://www.google-analytics.com");
    expect(ga?.isTracker).toBe(true);
    expect(ga?.count).toBe(2);
  });

  it("preserves wildcard origins, actionRules, and isTracker cleanly in cloud sanitizers", () => {
    const snapshot = sanitizeControlPlaneSnapshot({
      nodeId: "node_1",
      nodeName: "LAPTOP",
      platform: "win32",
      daemonVersion: "0.1.0-beta.6",
      profiles: [{ id: "work", name: "Work", healthStatus: "authenticated" }],
      policies: [
        {
          id: "pol_1",
          clientId: "cli_1",
          profileId: "work",
          origin: "https://*.google.com",
          readAllowed: true,
          interactMode: "allow",
          actionRules: { screenshot: "block", upload: "block" },
          expiresAt: null,
          revokedAt: null,
        },
      ],
      approvals: [],
      auditEvents: [],
      blockedOrigins: [
        {
          clientId: "cli_1",
          profileId: "work",
          origin: "https://www.google-analytics.com",
          resourceTypes: ["fetch"],
          isTracker: true,
          count: 3,
          lastSeenAt: "2026-12-15T00:00:00.000Z",
        },
      ],
    });
    expect(snapshot.policies[0]?.origin).toBe("https://*.google.com");
    expect(snapshot.policies[0]?.actionRules).toEqual({ screenshot: "block", upload: "block" });
    expect(snapshot.blockedOrigins?.[0]?.isTracker).toBe(true);
    expect(snapshot.blockedOrigins?.[0]?.count).toBe(3);
  });

  it("orders overlapping wildcards by specificity ahead of recency (HH-43)", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/profiles/work",
      });
      const { client } = store.createClient("Executor");

      const narrow = store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://*.docs.google.com",
        readAllowed: true,
        interactMode: "deny",
      });
      // Update broader rule AFTER narrower rule; narrower wildcard must still win.
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://*.google.com",
        readAllowed: true,
        interactMode: "allow",
      });

      const resolved = store.getActivePolicy(client.id, profile.id, "https://v1.docs.google.com");
      expect(resolved?.id).toBe(narrow.id);
      expect(resolved?.interactMode).toBe("deny");
    } finally {
      store.close();
    }
  });

  it("clears local actionRules when cloud sends explicit {} and preserves them when undefined (HC-20)", async () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/profiles/work",
      });
      const { client } = store.createClient("Executor");
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://github.com",
        readAllowed: true,
        interactMode: "allow",
        actionRules: { screenshot: "block" },
      });

      let remoteRulesPayload: Record<string, string> | undefined = {};
      const coordinator = new CloudSyncCoordinator({
        config: {
          supabaseUrl: "https://example.supabase.co",
          supabaseAnonKey: "sb_publishable_test_key_1234567890",
          nodeId: "node-1",
          environment: "qa",
        },
        accessToken: "hsn_node_" + "a".repeat(64),
        store,
        browser: { listActiveProfileIds: async () => [] } as never,
        daemonVersion: "0.1.0-test",
        intervalMs: 60_000,
        runImmediately: false,
        fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
          const body = init?.body ? (JSON.parse(String(init.body)) as { p_operation?: string }) : {};
          if (body.p_operation === "GET/node_policies") {
            return new Response(
              JSON.stringify([
                {
                  id: "cloud_1",
                  node_id: "node-1",
                  client_id: client.id,
                  profile_id: profile.id,
                  origin: "https://github.com",
                  read_allowed: true,
                  interact_mode: "allow",
                  ...(remoteRulesPayload !== undefined ? { action_rules: remoteRulesPayload } : {}),
                  expires_at: null,
                  revoked_at: null,
                  source: "cloud",
                  updated_at: "2026-12-15T01:00:00Z",
                },
              ]),
              { status: 200, headers: { "content-type": "application/json" } }
            );
          }
          if (body.p_operation === "GET/operator_accounts") {
            return new Response(JSON.stringify([{ nodes_paused: false }]), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
        }) as unknown as typeof fetch,
      });

      // Explicit empty {} clears previous screenshot block.
      await coordinator.syncOnce();
      expect(store.getActivePolicy(client.id, profile.id, "https://github.com")?.actionRules).toEqual({});

      // Re-add local rule and simulate pre-0018 omitted action_rules -> local rule preserved.
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://github.com",
        readAllowed: true,
        interactMode: "allow",
        actionRules: { upload: "block" },
      });
      remoteRulesPayload = undefined;
      await coordinator.syncOnce();
      expect(store.getActivePolicy(client.id, profile.id, "https://github.com")?.actionRules).toEqual({
        upload: "block",
      });
    } finally {
      store.close();
    }
  });

  it("caps staged chunks under Free Relay budget and enforces per-client capture provenance (HH-44)", async () => {
    // 160 KiB raw -> ~219 KiB base64, safely below the 256 KiB Free Relay response cap with JSON framing.
    expect(Math.ceil((MAX_STAGED_CHUNK_BYTES * 4) / 3)).toBeLessThan(225 * 1024);

    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-prov-"));
    try {
      // Unknown-length bodies must fail during streaming and leave no partial or readable file.
      await expect(saveCapturedDownload({
        homeDir, profileId: "work", clientId: "cli_alpha", origin: "https://gemini.google.com",
        maxBytes: 6,
        download: {
          suggestedFilename: () => "large.mp4",
          createReadStream: async () => Readable.from([Buffer.alloc(5), Buffer.alloc(5)]),
          cancel: async () => {},
          delete: async () => {},
        },
      })).rejects.toMatchObject({ details: { reasonCode: "DOWNLOAD_TOO_LARGE" } });
      expect(fs.readdirSync(path.join(homeDir, "staging", "work"))).toEqual([]);

      const receipt = await saveCapturedDownload({
        homeDir,
        profileId: "work",
        clientId: "cli_alpha",
        origin: "https://gemini.google.com",
        download: {
          suggestedFilename: () => "clip.mp4",
          createReadStream: async () => Readable.from([Buffer.from("video-bytes")]),
          cancel: async () => {},
          delete: async () => {},
        },
      });

      expect(listProfileStagedFiles(homeDir, "work", "cli_alpha").length).toBe(1);
      expect(listProfileStagedFiles(homeDir, "work", "cli_beta").length).toBe(0);

      const alphaChunk = readProfileStagedFileChunk({
        homeDir,
        profileId: "work",
        stagingPath: receipt.stagingRelativePath,
        clientId: "cli_alpha",
      });
      expect(Buffer.from(alphaChunk.base64, "base64").toString()).toBe("video-bytes");

      expect(() =>
        readProfileStagedFileChunk({
          homeDir,
          profileId: "work",
          stagingPath: receipt.stagingRelativePath,
          clientId: "cli_beta",
        })
      ).toThrow();

      // Current origin authorization must be enforced on both list and chunk read (HH-44).
      expect(
        listProfileStagedFiles(homeDir, "work", "cli_alpha", (orig) => orig === "https://gemini.google.com")
          .length
      ).toBe(1);
      expect(
        listProfileStagedFiles(homeDir, "work", "cli_alpha", () => false).length
      ).toBe(0);
      expect(() =>
        readProfileStagedFileChunk({
          homeDir,
          profileId: "work",
          stagingPath: receipt.stagingRelativePath,
          clientId: "cli_alpha",
          canReadOrigin: () => false,
        })
      ).toThrow();

      // Unowned files inside staging must fail closed for MCP clients (HH-44).
      const unownedPath = path.join(homeDir, "staging", "work", "manual.txt");
      fs.writeFileSync(unownedPath, "secret");
      expect(listProfileStagedFiles(homeDir, "work", "cli_alpha").length).toBe(1);
      expect(() =>
        readProfileStagedFileChunk({
          homeDir,
          profileId: "work",
          stagingPath: "work/manual.txt",
          clientId: "cli_alpha",
        })
      ).toThrow();
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  it("converts policy scope transactionally while preserving expiresAt and actionRules (HH-43)", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/profiles/work",
      });
      const { client } = store.createClient("Executor");
      const futureExpiry = "2099-06-01T00:00:00.000Z";

      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://docs.google.com",
        readAllowed: true,
        interactMode: "allow",
        actionRules: { screenshot: "block" },
        expiresAt: futureExpiry,
      });

      const converted = store.convertPolicyScope({
        profileId: profile.id,
        fromOrigin: "https://docs.google.com",
        toOrigin: "https://*.google.com",
        clientIds: [client.id],
      });
      expect(converted.length).toBe(1);
      expect(converted[0]?.origin).toBe("https://*.google.com");
      expect(converted[0]?.expiresAt).toBe(futureExpiry);
      expect(converted[0]?.actionRules).toEqual({ screenshot: "block" });

      // Source exact origin is revoked and target wildcard covers docs.google.com with original TTL intact.
      const all = store.listPolicies({ clientId: client.id, profileId: profile.id, activeOnly: true });
      expect(all.length).toBe(1);
      expect(all[0]?.origin).toBe("https://*.google.com");
      expect(all[0]?.expiresAt).toBe(futureExpiry);
    } finally {
      store.close();
    }
  });

  it("normalizes upload inputs consistently and rejects conflicting forms (HH-45)", () => {
    expect(normalizeUploadStagingPaths({ stagingPath: "work/a.png" })).toEqual(["work/a.png"]);
    expect(normalizeUploadStagingPaths({ stagingPaths: ["work/a.png", "work/b.png"] })).toEqual([
      "work/a.png",
      "work/b.png",
    ]);
    expect(normalizeUploadStagingPaths({ value: "work/legacy.png" })).toEqual(["work/legacy.png"]);
    expect(() =>
      normalizeUploadStagingPaths({ stagingPath: "work/a.png", stagingPaths: ["work/b.png"] })
    ).toThrow();
    expect(() =>
      normalizeUploadStagingPaths({ stagingPath: "work/a.png", value: "work/b.png" })
    ).toThrow();
  });

  it("aligns macOS launchd and Linux systemd templates with clean stop and detached Chromium reattach (HH-47)", () => {
    const macPlan = buildServicePlan({
      platform: "darwin",
      homeDir: "/Users/test/.hansonhub",
      port: 4321,
      userHome: "/Users/test",
    });
    expect(macPlan.content).toContain("<key>SuccessfulExit</key>");
    expect(macPlan.content).toContain("<false/>");
    expect(macPlan.content).not.toContain("<key>KeepAlive</key>\n  <true/>");

    const linuxPlan = buildServicePlan({
      platform: "linux",
      homeDir: "/home/test/.hansonhub",
      port: 4321,
      userHome: "/home/test",
    });
    expect(linuxPlan.content).toContain("KillMode=process");
  });
});

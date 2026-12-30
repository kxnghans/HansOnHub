import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { SqliteStateStore, PolicyEvaluator } from "../../../src/core";
import { HansonError, type IBrowserRuntime } from "../../../src/contracts";
import { relayCompletion } from "../../../src/core/recovery";
import { deliver } from "../../../src/browser/delivery";
import { cancelDownloads, registerActiveDownload, startDownloadJob, downloadStatus } from "../../../src/browser/download-jobs";
import { createAdminApiHandler } from "../../../src/server/admin-api";

test("active in-flight write does not trigger false UNKNOWN_OUTCOME while crashed or dropped writes do", () => {
  const dir = mkdtempSync(join(tmpdir(), "hh10-active-"));
  const dbPath = join(dir, "test.db");
  let store = new SqliteStateStore(dbPath);
  try {
    store.createProfile({ id: "work", name: "Work", userDataDir: "test" });
    const op = store.recovery.begin("work", "clientA", "https://sub.example.org");
    // While live in-flight, unresolved() is null so concurrent observers don't report false UNKNOWN_OUTCOME.
    expect(store.recovery.unresolved("work")).toBeNull();
    // If finish is deferred (dropped relay socket), active clears while SQLite pending remains -> unresolved!
    relayCompletion.run([], () => store.recovery.finish("work", op));
    expect(store.recovery.unresolved("work")).toBe(op);
    store.close();
    // After restart, unresolved() still reports the orphaned op.
    store = new SqliteStateStore(dbPath);
    expect(store.recovery.unresolved("work")).toBe(op);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("takeover/resume admin API allows wildcard and revoked pending origins and reports real paused state on autofill", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hh10-api-"));
  const store = new SqliteStateStore(":memory:");
  try {
    const { client } = store.createClient("Agent");
    store.createProfile({ id: "work", name: "Work", userDataDir: "work" });
    const rule = store.upsertPolicy({
      clientId: client.id,
      profileId: "work",
      origin: "https://*.example.org",
      readAllowed: true,
      interactMode: "approve",
    });
    const op = store.recovery.begin("work", client.id, "https://app.example.org");
    relayCompletion.run([], () => store.recovery.finish("work", op));
    store.recovery.pause("work");
    // Even after revoking the wildcard rule, operator can reconcile the pending origin.
    store.revokePolicyById(rule.id);

    const browser = {
      takeOver: async () => {},
      autofill: async () => {},
      resumeProfile: async (id: string, pending: string | null) => {
        store.recovery.resume(id, pending);
      },
      getProfileRuntimeStatus: async () => ({ running: false, attached: false, runtime: null }),
    } as unknown as IBrowserRuntime;

    const handler = createAdminApiHandler({
      store,
      browser,
      homeDir: dir,
      version: "0.1.0-beta.10",
      getHost: () => "127.0.0.1",
      getPort: () => 4321,
      getStartedAt: () => new Date().toISOString(),
      getAdminToken: () => "tok",
      getDashboardSessionSecret: () => "sec",
      onRequestStop: async () => {},
    });

    // Re-grant wildcard so autofill check passes and verify autofill returns paused: true.
    store.upsertPolicy({
      clientId: client.id,
      profileId: "work",
      origin: "https://*.example.org",
      readAllowed: true,
      interactMode: "approve",
    });
    const autoReq = new Request("http://127.0.0.1:4321/api/profiles/work/autofill", {
      method: "POST",
      headers: { "x-hansonhub-admin-token": "tok", "content-type": "application/json" },
      body: JSON.stringify({ origin: "https://app.example.org" }),
    });
    const autoRes = await handler.handleRequest(autoReq, new URL(autoReq.url));
    expect(autoRes.status).toBe(200);
    expect((await autoRes.json()).paused).toBe(true);

    // The same expired-session status must reach a local portal for every takeover operation.
    const expired = async () => { throw new HansonError("SESSION_EXPIRED", "Session expired"); };
    browser.autofill = expired;
    browser.getTakeoverFrame = expired;
    browser.sendTakeoverInput = expired;
    for (const [path, body] of [
      ["autofill", { origin: "https://app.example.org" }],
      ["takeover/frame", undefined],
      ["takeover/input", { type: "type", text: "fixture" }],
    ] as const) {
      const req = new Request("http://127.0.0.1:4321/api/profiles/work/" + path, {
        method: body ? "POST" : "GET",
        headers: { "x-hansonhub-admin-token": "tok", "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const res = await handler.handleRequest(req, new URL(req.url));
      expect(res.status).toBe(410);
      expect((await res.json()).error.code).toBe("SESSION_EXPIRED");
    }

    // Revoke policy again and verify resume still clears the pending UNKNOWN_OUTCOME cleanly.
    store.revokePolicy(client.id, "work", "https://*.example.org");
    const resumeReq = new Request("http://127.0.0.1:4321/api/profiles/work/resume", {
      method: "POST",
      headers: { "x-hansonhub-admin-token": "tok", "content-type": "application/json" },
      body: JSON.stringify({ origin: "https://app.example.org", pending: op }),
    });
    const resumeRes = await handler.handleRequest(resumeReq, new URL(resumeReq.url));
    expect(resumeRes.status).toBe(200);
    expect((await resumeRes.json()).paused).toBe(false);
    expect(store.recovery.state("work").pending).toBeNull();
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("download cancellation aborts both sync and async transfers immediately on pause or policy revocation", async () => {
  const owner = { homeDir: "/tmp/hh", clientId: "c1", profileId: "work", origin: "https://example.org" };
  const syncController = new AbortController();
  const unregister = registerActiveDownload(owner, syncController);
  let asyncAborted = false;
  const jobId = startDownloadJob(owner, (signal) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => {
      asyncAborted = true;
      reject(new Error("aborted"));
    });
  }));
  try {
    cancelDownloads((o) => o.profileId === "work");
    expect(syncController.signal.aborted).toBe(true);
    expect(asyncAborted).toBe(true);
    expect(downloadStatus(jobId, owner, () => true)).toMatchObject({ status: "failed", reasonCode: "FEATURE_DISABLED" });
  } finally {
    unregister();
  }
});

test("a lost relay response survives restart until the exact pending operation is reconciled", () => {
  const dir = mkdtempSync(join(tmpdir(), "hh10-"));
  const path = join(dir, "test.db");
  let store = new SqliteStateStore(path);
  try {
    store.createProfile({ id: "work", name: "Work", userDataDir: "test" });
    const op = store.recovery.begin("work", "agent", "https://example.org");
    relayCompletion.run([], () => store.recovery.finish("work", op));
    store.close();
    store = new SqliteStateStore(path);
    expect(store.recovery.state("work").pending).toBe(op);
    expect(() => store.recovery.begin("work", "another", "https://example.org")).toThrow();
    store.recovery.pause("work", "https://other.test");
    expect(store.recovery.state("work").origin).toBe("https://example.org");
    expect(() => store.recovery.resume("work", null)).toThrow();
    store.recovery.resume("work", op);
    expect(store.recovery.state("work").paused).toBe(false);
    expect(store.recovery.state("work").origin).toBeNull();
    const next = store.recovery.begin("work", "agent", "https://example.org");
    store.recovery.finish("work", next);
    expect(store.recovery.state("work").origin).toBeNull();
    store.recovery.pause("work", "https://other.test");
    expect(store.recovery.state("work").origin).toBe("https://other.test");
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("controls preserve overrides, protect profiles and enforce resource-only grants", () => {
  const store = new SqliteStateStore(":memory:");
  try {
    const { client } = store.createClient("Agent");
    for (const id of ["work", "locked", "protected"])
      store.createProfile({ id, name: id, userDataDir: id, isProtected: id === "protected" });
    const base = { clientId: client.id, profileId: "work" };
    store.upsertPolicy({
      ...base,
      origin: "https://example.org",
      readAllowed: true,
      interactMode: "approve",
    });
    const { controls, revision } = store.controls.read();
    controls.hub.strictMode = true;
    controls.hub.stagingEnabled = true;
    controls.node.headlessMode = false;
    controls.profiles.locked = { stagingEnabled: false };
    controls.companions = [{ ...base, origin: "https://assets.example.org", resources: ["image"] }];
    store.controls.save(revision, controls);
    expect(() => store.controls.save(revision, controls)).toThrow();
    expect(store.getProfile("work")).toMatchObject({
      autoLaunch: true,
      stagingEnabled: true,
      headlessMode: false,
    });
    for (const id of ["locked", "protected"]) expect(store.getProfile(id)?.stagingEnabled).toBe(false);
    const policy = new PolicyEvaluator(store);
    const url = "https://assets.example.org";
    expect(policy.evaluateNetworkRequest(client.id, "work", url, "image").allowed).toBe(true);
    expect(policy.evaluateNetworkRequest(client.id, "work", url, "script").allowed).toBe(false);
    expect(policy.evaluateNavigation(client.id, "work", url).allowed).toBe(false);
  } finally {
    store.close();
  }
});

test("remembered export stays scoped to the exact target and is invalidated by revocation", () => {
  const store = new SqliteStateStore(":memory:");
  try {
    const { client } = store.createClient("Agent");
    store.createProfile({ id: "work", name: "Work", userDataDir: "test", stagingEnabled: true });
    store.controls.override("work", { strictMode: true, files: true });
    const base = { clientId: client.id, profileId: "work", origin: "https://example.org" };
    const rule = store.upsertPolicy({ ...base, readAllowed: true, interactMode: "approve" });
    const action = {
      ...base,
      actionType: "capture_download" as const,
      targetHash: "export",
      targetSummary: "Download to Drive",
    };
    store.rememberWorkflow(store.createApproval(action).id);
    const policy = new PolicyEvaluator(store);
    const ctx = { ...action, currentUrl: base.origin };
    expect(policy.evaluateInteraction(ctx).allowed).toBe(true);
    expect(policy.evaluateInteraction({ ...ctx, targetHash: "elsewhere" }).requiresApproval).toBe(true);
    store.revokePolicyById(rule.id);
    expect(policy.evaluateInteraction(ctx).allowed).toBe(false);
  } finally {
    store.close();
  }
});

test("verified folder handoff returns a receipt and aborts on revoke", async () => {
  const home = mkdtempSync(join(tmpdir(), "hh10-"));
  try {
    mkdirSync(join(home, "staging"));
    writeFileSync(join(home, "staging", "sample"), "data");
    const target = {
      provider: "drive" as const,
      folder: home,
      client: "a",
      profile: "work",
      origin: "https://example.org",
    };
    const receipt = {
      filename: "sample.txt",
      bytes: 4,
      sha256: createHash("sha256").update("data").digest("hex"),
      stagingRelativePath: "sample",
    };
    const signal = new AbortController().signal;
    const result = await deliver(home, receipt, target, signal, () => true);
    expect(readFileSync(join(home, result.name), "utf8")).toBe("data");
    await expect(deliver(home, receipt, target, signal, () => false)).rejects.toThrow();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

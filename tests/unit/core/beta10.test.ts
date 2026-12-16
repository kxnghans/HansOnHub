import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { SqliteStateStore, PolicyEvaluator } from "../../../src/core";
import { relayCompletion } from "../../../src/core/recovery";
import { deliver } from "../../../src/browser/delivery";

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
    store.recovery.pause("work");
    expect(() => store.recovery.resume("work", null)).toThrow();
    store.recovery.resume("work", op);
    expect(store.recovery.state("work").paused).toBe(false);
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
    store.createProfile({ id: "work", name: "Work", userDataDir: "test" });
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

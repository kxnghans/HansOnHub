import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { explainPermissionDenial } from "../../src/core/permission-diagnostics";
import { canonicalLayer, defaults } from "../../packages/contracts/src/resolve-controls";
import { mergeAfterFanout, saveControlEdits } from "../../portal/src/utils/control-save";
import { Database } from "bun:sqlite";
import {
  resolveControls,
  type Controls,
  type ResolvedControls,
} from "../../packages/contracts/src/controls";
import { ControlStore } from "../../src/core/controls";
import { evaluatePolicy } from "../../packages/policy/src/evaluate";
import { PolicyEvaluator } from "../../src/core/policy";
import { SqliteStateStore } from "../../src/core/store";
import { hasAnyEffectiveFileAccess, resolveEffectiveFilePolicy } from "../../src/browser/file-policy";
import { PAYMENT_IFRAME_HINT_PATTERN } from "../../src/browser/page/common";
import { IdleAutoUpdater } from "../../src/server/idle-updater";
import { restore } from "../../portal/src/utils/access";
import { isTrustedAuthFrameOrigin } from "../../src/browser/login/trusted-frames";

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

describe("Permissions & Hub Controls Contract Audit (Principles #2, #3, #9)", () => {
  test("zero shadow-override on DB migration: default profiles inherit Global Files=On and AutoLaunch=Allow", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "default", name: "Default", userDataDir: "/tmp/hh-default" });
      const { controls, revision } = store.controls.read();
      // Default creation must not stamp shadow `files: false` onto controls.profiles["default"].
      expect(controls.profiles.default?.files).toBeUndefined();
      expect(controls.profiles.default?.stagingEnabled).toBeUndefined();

      store.controls.save(revision, {
        ...controls,
        hub: { ...controls.hub, files: true },
      });

      const resolved = resolveEffectiveFilePolicy({ store, profileId: "default" });
      expect(resolved.enabled).toBe(true);
    } finally {
      store.close();
    }
  });

  test("updating a profile writes canonical keys and strips legacy stagingEnabled/autoLaunch aliases", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-work", stagingEnabled: false });
      const layer = store.controls.read().controls.profiles.work;
      expect(layer?.files).toBe(false);
      expect(layer?.stagingEnabled).toBeUndefined();

      store.updateProfile("work", { stagingEnabled: true, autoLaunch: true });
      const updated = store.controls.read().controls.profiles.work;
      expect(updated?.files).toBe(true);
      expect(updated?.stagingEnabled).toBeUndefined();
      expect(updated?.autoLaunchBrowser).toBe("allow");
      expect(updated?.autoLaunch).toBeUndefined();
    } finally {
      store.close();
    }
  });

  test("Files and Submit&Delete Hub Controls are authoritative across BOTH policy engines even with an explicit site policy", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-work" });
      const { client } = store.createClient("Agent");
      const origin = "https://aistudio.google.com";
      const policy = new PolicyEvaluator(store);

      // 1. Opt-out mode + Files = true -> capture_download / upload_file auto-allow on BOTH engines.
      let { controls, revision } = store.controls.read();
      store.controls.save(revision, { ...controls, hub: { ...controls.hub, files: true, submitAndDelete: false } });

      const coreDl = policy.evaluateInteraction({
        clientId: client.id,
        profileId: "work",
        currentUrl: `${origin}/prompts/1`,
        actionType: "capture_download",
        targetHash: "h1",
      });
      const pkgDl = evaluatePolicy({
        controls: store.controls.read().controls,
        target: { clientId: client.id, profileId: "work", origin },
        action: "download",
      });
      expect(coreDl.allowed).toBe(true);
      expect(pkgDl.allowed).toBe(true);

      // 2. Files = false -> even interactMode: "allow" site policy MUST return FILES_DISABLED on BOTH engines!
      const allowGrant = store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin,
        readAllowed: true,
        interactMode: "allow",
      });
      ({ controls, revision } = store.controls.read());
      store.controls.save(revision, { ...controls, hub: { ...controls.hub, files: false, submitAndDelete: false } });

      // An ordinary site write grant does not opt the operator into automatic submission.
      expect(policy.evaluateInteraction({
        clientId: client.id, profileId: "work", currentUrl: origin, actionType: "submit", targetHash: "submit",
      }).requiresApproval).toBe(true);
      expect(evaluatePolicy({
        controls: store.controls.read().controls, target: { clientId: client.id, profileId: "work", origin },
        action: "submit", sitePolicy: allowGrant,
      }).requiresApproval).toBe(true);
      const coreDlOff = policy.evaluateInteraction({
        clientId: client.id,
        profileId: "work",
        currentUrl: `${origin}/prompts/1`,
        actionType: "capture_download",
        targetHash: "h2",
      });
      const pkgDlOff = evaluatePolicy({
        controls: store.controls.read().controls,
        target: { clientId: client.id, profileId: "work", origin },
        action: "download",
        sitePolicy: allowGrant,
      });
      expect(coreDlOff.allowed).toBe(false);
      expect(coreDlOff.reasonCode).toBe("FILES_DISABLED");
      expect(pkgDlOff.allowed).toBe(false);
      expect(pkgDlOff.reasonCode).toBe("FILES_DISABLED");

      // 3. Explicit site Ask policy still requires approval even when Files = true (no bypass of site-level Ask!).
      const askGrant = store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin,
        readAllowed: true,
        interactMode: "approve",
      });
      ({ controls, revision } = store.controls.read());
      store.controls.save(revision, { ...controls, hub: { ...controls.hub, files: true, submitAndDelete: false } });

      const coreSiteAsk = policy.evaluateInteraction({
        clientId: client.id,
        profileId: "work",
        currentUrl: `${origin}/prompts/1`,
        actionType: "capture_download",
        targetHash: "h3",
      });
      const pkgSiteAsk = evaluatePolicy({
        controls: store.controls.read().controls,
        target: { clientId: client.id, profileId: "work", origin },
        action: "download",
        sitePolicy: askGrant,
      });
      expect(coreSiteAsk.requiresApproval).toBe(true);
      expect(pkgSiteAsk.requiresApproval).toBe(true);

      // 4. cleanup_staged_file is governed by Files (not Write), so write=false + files=true allows cleanup cleanly.
      store.revokePolicyById(askGrant.id);
      ({ controls, revision } = store.controls.read());
      store.controls.save(revision, { ...controls, hub: { ...controls.hub, write: false, files: true } });
      const coreCleanup = policy.evaluateInteraction({
        clientId: client.id,
        profileId: "work",
        currentUrl: `${origin}/prompts/1`,
        actionType: "cleanup_staged_file",
        targetHash: "h4",
      });
      expect(coreCleanup.allowed).toBe(true);

      // 5. evaluate requires advanced enrollment in packages/policy (parity with src/core/policy.ts).
      const pkgEval = evaluatePolicy({
        controls: store.controls.read().controls,
        target: { clientId: client.id, profileId: "work", origin },
        action: "evaluate",
        sitePolicy: allowGrant,
      });
      expect(pkgEval.allowed).toBe(false);
      expect(pkgEval.reasonCode).toBe("ADVANCED_CLIENT_REQUIRED");
    } finally {
      store.close();
    }
  });

  test("wildcard site Files=true enables tool discovery and Protected profiles honor explicit profile opt-in & wildcard denials", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-work" });
      store.createProfile({ id: "vault", name: "Vault", userDataDir: "/tmp/hh-vault", isProtected: true });
      const { client } = store.createClient("Agent");
      const policy = new PolicyEvaluator(store);

      const { controls, revision } = store.controls.read();
      store.controls.save(revision, {
        ...controls,
        hub: { ...controls.hub, files: false },
        profiles: { ...controls.profiles, vault: { files: true } },
        sites: {
          "https://*.example.com": { files: true },
          "https://*.blocked.example": { files: false },
        },
      });

      // Wildcard site override must make hasAnyEffectiveFileAccess return true.
      expect(hasAnyEffectiveFileAccess({ store, policy, profileId: "work", clientId: client.id })).toBe(true);

      const current = store.controls.read();
      store.controls.save(current.revision, { ...current.controls, hub: { files: false, strictMode: true } });
      expect(hasAnyEffectiveFileAccess({ store, policy, profileId: "work", clientId: client.id })).toBe(false);
      store.upsertPolicy({ clientId: client.id, profileId: "work", origin: "https://docs.example.com",
        readAllowed: true, interactMode: "allow" });
      expect(hasAnyEffectiveFileAccess({ store, policy, profileId: "work", clientId: client.id })).toBe(true);
      store.controls.overrideSite("https://docs.example.com", { files: false });
      expect(hasAnyEffectiveFileAccess({ store, policy, profileId: "work", clientId: client.id })).toBe(false);

      // Protected profile honors explicit profile-level `files: true` and still honors wildcard site `files: false`.
      expect(resolveEffectiveFilePolicy({ store, profileId: "vault", origin: "https://app.example.org" }).enabled).toBe(true);
      expect(resolveEffectiveFilePolicy({ store, profileId: "vault", origin: "https://sub.blocked.example" }).enabled).toBe(false);
    } finally {
      store.close();
    }
  });

  test("sibling Site/Client resource caps enforce deny-wins (smaller file cap, larger disk reserve)", () => {
    const controls = emptyControls({
      sites: {
        "https://app.example.com": {
          maxStagingFileBytes: 50 * 1024 * 1024,
          stagingDiskReserveBytes: 4 * 1024 * 1024 * 1024,
        },
      },
      clients: {
        cli_a: {
          maxStagingFileBytes: null, // unlimited on client must NOT loosen site's 50 MiB cap!
          stagingDiskReserveBytes: 512 * 1024 * 1024, // smaller reserve must NOT loosen site's 4 GiB reserve!
        },
      },
    });
    const resolved = resolveControls(controls, { origin: "https://app.example.com", clientId: "cli_a" });
    expect(resolved.maxStagingFileBytes).toBe(50 * 1024 * 1024);
    expect(resolved.stagingDiskReserveBytes).toBe(4 * 1024 * 1024 * 1024);
  });

  test("autoUpdate control gates IdleAutoUpdater checks and status", async () => {
    let checked = 0;
    let enabled = false;
    const updater = new IdleAutoUpdater({
      currentVersion: "0.1.0-beta.21",
      isIdle: () => true,
      isUpdateChecksEnabled: () => enabled,
      checkImpl: async () => {
        checked += 1;
        return {
          source: "github",
          status: "update_available",
          currentVersion: "0.1.0-beta.21",
          latestVersion: "0.2.0",
          updateAvailable: true,
          releaseUrl: "https://example.com/release",
          installSource: "npm",
          upgradeCommands: ["hansonhub update"],
          error: null,
        };
      },
    });

    const offStatus = await updater.tick();
    expect(checked).toBe(0);
    expect(offStatus.updateAvailable).toBe(false);

    enabled = true;
    const onStatus = await updater.tick();
    expect(checked).toBe(1);
    expect(onStatus.updateAvailable).toBe(true);

    // Turning autoUpdate off immediately suppresses updateAvailable notification.
    enabled = false;
    expect(updater.getStatus().updateAvailable).toBe(false);
  });

  test("Portal client restore(!key) clears managed client overrides cleanly without wiping hidden keys", () => {
    const controls = emptyControls({
      advanced: ["cli_1"],
      clients: {
        cli_1: { disabled: true, write: false, files: true },
      },
    });
    const reset = restore(controls, { id: "cli_1", name: "Agent", revokedAt: null });
    expect(reset.clients?.cli_1).toEqual({ files: true });
    expect(reset.advanced).toEqual([]);
  });

  test("payment iframe detector targets real hosted card frames without false-blocking Stripe Dashboard or ordinary UI cards", () => {
    // Must block real hosted card-tokenizer iframes:
    expect(PAYMENT_IFRAME_HINT_PATTERN.test("https://js.stripe.com/v3/elements-inner-card-123.html")).toBe(true);
    expect(PAYMENT_IFRAME_HINT_PATTERN.test("__privateStripeFrame1234")).toBe(true);
    expect(PAYMENT_IFRAME_HINT_PATTERN.test("https://assets.braintreegateway.com/web/dropin/hosted-fields")).toBe(true);
    expect(PAYMENT_IFRAME_HINT_PATTERN.test("https://checkoutshopper-live.adyen.com/checkoutshopper/securedfields")).toBe(true);
    expect(PAYMENT_IFRAME_HINT_PATTERN.test("cardNumber")).toBe(true);

    // Must NOT false-block non-card UI iframes or Stripe Dashboard panels:
    expect(PAYMENT_IFRAME_HINT_PATTERN.test("https://dashboard.stripe.com/payouts")).toBe(false);
    expect(PAYMENT_IFRAME_HINT_PATTERN.test("profile-card-widget")).toBe(false);
    expect(PAYMENT_IFRAME_HINT_PATTERN.test("ui-elements-preview")).toBe(false);
    expect(PAYMENT_IFRAME_HINT_PATTERN.test("order-checkout-summary")).toBe(false);
  });

  test("trusted auth frame rules cover both Apple and Microsoft first-party IdP embeds while rejecting arbitrary frames", () => {
    expect(isTrustedAuthFrameOrigin("https://appstoreconnect.apple.com", "https://idmsa.apple.com")).toBe(true);
    expect(isTrustedAuthFrameOrigin("https://portal.azure.com", "https://login.microsoftonline.com")).toBe(true);
    expect(isTrustedAuthFrameOrigin("https://portal.azure.com", "https://evil.example.com")).toBe(false);
  });

  test("each canonical control changes effective behavior, inherits and resets", () => {
    const mirrors = new Set(["autoLaunch", "stagingEnabled", "submitDelete", "headlessMode", "awake",
      "groupSubdomains", "permissionsPreset", "agentActionsPreset"]);
    const overrides = {
      strictMode: true, read: false, write: false, files: true, submitAndDelete: true,
      allowAgentsToAddSites: false, agentSecretsSignIn: "block", systemManagement: "block",
      securityConfig: "block", agentPayments: "block", internalPages: "ask", popups: "block",
      autoLaunchBrowser: "block", runInBackground: "off", keepAwake: "always", autoUpdate: false,
      maxStagingFileBytes: null, stagingDiskReserveBytes: 512 * 1024 * 1024, stagingRetentionMs: 60_000,
    } satisfies Partial<ResolvedControls>;
    // Require an enforcement consumer as well as checking resolution and inheritance.
    const consumers = [
      "src/core/policy.ts", "src/core/controls.ts", "src/browser/file-policy.ts", "src/browser/runtime.ts",
      "src/browser/runtime/headless-fallback.ts", "src/server/daemon.ts", "src/server/idle-updater.ts",
      "src/server/mcp-tools.ts", "packages/policy/src/evaluate.ts",
    ].map(file => readFileSync(join(import.meta.dir, "../..", file), "utf8")).join("\n");
    for (const key of Object.keys(overrides)) expect(consumers).toContain(key);
    expect(Object.keys(overrides).sort()).toEqual(Object.keys(defaults).filter(k => !mirrors.has(k)).sort());
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-work" });
      const target = { profileId: "work", clientId: "agent", origin: "https://example.org" };
      for (const key of Object.keys(overrides) as (keyof typeof overrides)[]) {
        const value = overrides[key];
        expect(value).not.toBe(defaults[key]);
        let snap = store.controls.read();
        snap = store.controls.save(snap.revision, emptyControls({ hub: { [key]: value } }));
        expect(store.controls.resolve(target)[key]).toBe(value);
        snap = store.controls.save(snap.revision, { ...snap.controls, node: { [key]: defaults[key] } });
        expect(store.controls.resolve(target)[key]).toBe(defaults[key]);
        store.controls.override("work", { [key]: value });
        expect(store.controls.resolve(target)[key]).toBe(key === "autoUpdate" ? defaults[key] : value);
        store.controls.override("work", null);
        expect(store.controls.resolve(target)[key]).toBe(defaults[key]);
      }
    } finally { store.close(); }
  });

  test("Protected transitions never persist inherited opt-ins and preserve deliberate profile choices", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-work" });
      store.controls.save(0, emptyControls({ hub: { files: true, autoLaunchBrowser: "allow" } }));
      store.updateProfile("work", { name: "Renamed" });
      const protectedProfile = store.updateProfile("work", { isProtected: true });
      expect(protectedProfile).toMatchObject({ autoLaunch: false, stagingEnabled: false });
      expect(store.controls.read().controls.profiles.work).toBeUndefined();
      expect(store.updateProfile("work", { isProtected: false })).toMatchObject({ autoLaunch: true, stagingEnabled: true });
      store.updateProfile("work", { autoLaunch: true, stagingEnabled: true });
      expect(store.updateProfile("work", { isProtected: true })).toMatchObject({ autoLaunch: true, stagingEnabled: true });
      store.controls.override("work", null);
      expect(store.getProfile("work")).toMatchObject({ autoLaunch: false, stagingEnabled: false });
    } finally { store.close(); }
  });

  test("shared and daemon decisions agree for protected and ordinary transfers, submit, write and site blocks", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const profileId = "work";
      store.createProfile({ id: profileId, name: "Work", userDataDir: "/tmp/hh-work" });
      const { client: { id: clientId } } = store.createClient("Agent");
      const origin = "https://a.example.org";
      const target = { profileId, clientId, origin };
      const policy = new PolicyEvaluator(store);
      for (const profileProtected of [true, false]) {
        store.updateProfile(profileId, { isProtected: profileProtected });
        for (const interactMode of ["allow", "approve", "deny"] as const) {
          const sitePolicy = store.upsertPolicy({ ...target, readAllowed: true, interactMode });
          for (const settings of [
            { hub: { files: true } },
            { hub: { files: true, write: false } },
            { profiles: { work: { files: true } }, sites: { "https://*.example.org": { files: false } } },
            { profiles: { work: { files: true } }, clients: { [clientId]: { files: false } } },
            { profiles: { work: { files: true } }, hub: { submitAndDelete: true } },
          ]) {
            const controls = emptyControls(settings);
            store.controls.save(store.controls.read().revision, controls);
            for (const [actionType, action] of [
              ["capture_download", "download"], ["cleanup_staged_file", "download"],
              ["upload_file", "upload"], ["submit", "submit"], ["click", "click"],
            ] as const) {
              const core = policy.evaluateInteraction({ profileId, clientId, currentUrl: origin, actionType, targetHash: "test" });
              const pkg = evaluatePolicy({ controls, target, profileProtected, sitePolicy, action });
              expect([core.allowed, core.requiresApproval, core.reasonCode]).toEqual([pkg.allowed, pkg.requiresApproval, pkg.reasonCode]);
              if (core.reasonCode === "FILES_DISABLED") {
                expect(explainPermissionDenial(store, clientId, profileId, origin, core.reasonCode))
                  .toMatchObject({ winningScope: pkg.winningScope, effectiveValue: false, control: "files" });
              }
            }
          }
        }
      }
    } finally { store.close(); }
  });

  test("expired grants are rejected without an injected clock and live grants cannot turn Files on", () => {
    const target = { profileId: "work", clientId: "agent", origin: "https://example.org" };
    const grant = { ...target, id: "temp", expiresAt: "2001-01-01T00:00:00Z" };
    const input = { target, action: "download" as const, controls: emptyControls({ hub: { files: true } }),
      sitePolicy: { readAllowed: true, interactMode: "approve" as const } };
    expect(evaluatePolicy({ ...input, temporaryGrants: [grant] }).requiresApproval).toBe(true);
    const live = { ...grant, expiresAt: "2099-01-01T00:00:00Z" };
    expect(evaluatePolicy({ ...input, temporaryGrants: [live] }).allowed).toBe(true);
    for (const sitePolicy of [input.sitePolicy, undefined]) {
      expect(evaluatePolicy({ ...input, sitePolicy, controls: emptyControls(), temporaryGrants: [live] }).reasonCode)
        .toBe("FILES_DISABLED");
    }
    expect(evaluatePolicy({ ...input, profileProtected: true,
      sitePolicy: { ...input.sitePolicy, expiresAt: grant.expiresAt } }).reasonCode).toBe("PROFILE_PROTECTED");
  });

  test("Files discovery reads a bounded snapshot even with 100 site overrides", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-work" });
      const sites = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`https://site${i}.example.org`, { files: false }]));
      store.controls.save(0, emptyControls({ sites }));
      const read = store.controls.read.bind(store.controls);
      let reads = 0;
      store.controls.read = () => { reads++; return read(); };
      expect(hasAnyEffectiveFileAccess({ store, profileId: "work" })).toBe(false);
      expect(reads).toBeLessThanOrEqual(2);
    } finally { store.close(); }
  });

  test("fleet adoption rebases reviewed changes, preserves unrelated edits and rejects overlap", async () => {
    const base = { revision: 1, controls: emptyControls({ profiles: { work: { stagingEnabled: false } } }) };
    const draft = { revision: 1, controls: emptyControls({ hub: { files: true } }) };
    const latest = { revision: 3, controls: emptyControls({ hub: { files: true }, node: { read: false },
      profiles: { work: { files: false, write: false } }, clients: { other: { disabled: true } } }) };
    const merged = mergeAfterFanout(base, draft, latest);
    expect(merged.controls.profiles.work).toEqual({ write: false });
    expect(merged.controls.clients).toEqual(latest.controls.clients);
    expect(merged.controls.node.read).toBe(false);
    expect(merged.revision).toBe(3);
    const edited = structuredClone(latest);
    edited.controls.profiles.work!.files = true;
    expect(() => mergeAfterFanout(base, draft, edited)).toThrow("Revision conflict");
    const saved: string[] = [];
    await expect(saveControlEdits({
      readControls: async id => id === "a" ? latest : id === "b" ? edited : null,
      saveControls: async (id, state) => { expect(state).toEqual(merged); saved.push(id); },
    }, { a: base, b: base, c: base }, { a: draft, b: draft, c: draft }, true)).rejects.toThrow("2 device");
    expect(saved).toEqual(["a"]);
    const reads: string[][] = [];
    await saveControlEdits({
      readControlsBatch: async ids => {
        reads.push(ids);
        return new Map(ids.map(id => [id, latest]));
      },
      saveControls: async (id, state) => { expect(state).toEqual(merged); saved.push(id); },
    }, { a: base, b: base, c: base }, { a: draft, b: draft, c: base }, true);
    expect(reads).toEqual([["a", "b"]]);
    expect(saved).toEqual(["a", "a", "b"]);
  });

  test("upgrading an ambiguous old override preserves denial until explicit Files inheritance", () => {
    const db = new Database(":memory:");
    try {
      db.exec("CREATE TABLE controls(id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL)");
      const old = emptyControls({ hub: { files: true }, profiles: { work: { autoLaunch: false, files: false, write: false } } });
      db.run("INSERT INTO controls VALUES(1, 2, ?)", [JSON.stringify(old)]);
      const store = new ControlStore(db);
      expect(store.resolve("work").files).toBe(false);
      const snap = store.read();
      const layer = canonicalLayer(snap.controls.profiles.work!);
      delete layer.files;
      snap.controls.profiles.work = layer;
      store.save(snap.revision, snap.controls);
      expect(store.resolve("work")).toMatchObject({ files: true, write: false, autoLaunchBrowser: "block" });
    } finally { db.close(); }
  });

  test("initial ControlStore migration on legacy SQLite schema never stamps shadow false overrides", () => {
    const db = new Database(":memory:");
    try {
      db.exec(`
        CREATE TABLE node_settings(id INTEGER PRIMARY KEY, headless_mode INTEGER, keep_awake INTEGER);
        CREATE TABLE profiles(id TEXT PRIMARY KEY, auto_launch INTEGER, staging_enabled INTEGER);
        INSERT INTO node_settings VALUES(1, 1, 0);
        INSERT INTO profiles VALUES('default', 0, 0),('opted', 1, 1);
      `);
      const cs = new ControlStore(db);
      const { controls } = cs.read();
      expect(controls.profiles.default?.files).toBeUndefined();
      expect(controls.profiles.default?.autoLaunchBrowser).toBe("block");
      expect(controls.profiles.opted).toEqual({ files: true });
    } finally {
      db.close();
    }
  });

  test("Protected profile isolation & deny-wins hold in PolicyEvaluator and remembered approvals cannot bypass FILES_DISABLED", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "vault", name: "Vault", userDataDir: "/tmp/hh-vault", isProtected: true });
      const { client } = store.createClient("Agent");
      const origin = "https://bank.example.com";
      const policy = new PolicyEvaluator(store);
      store.upsertPolicy({
        clientId: client.id,
        profileId: "vault",
        origin,
        readAllowed: true,
        interactMode: "allow",
      });

      // Even when Global hub.files = true, Protected profile with no explicit opt-in MUST block downloads!
      let { controls, revision } = store.controls.read();
      store.controls.save(revision, { ...controls, hub: { ...controls.hub, files: true } });

      const blockedProtected = policy.evaluateInteraction({
        clientId: client.id,
        profileId: "vault",
        currentUrl: `${origin}/statements`,
        actionType: "capture_download",
        targetHash: "h-prot-1",
      });
      expect(blockedProtected.allowed).toBe(false);
      expect(blockedProtected.reasonCode).toBe("FILES_DISABLED");

      // Even when Protected profile opts into files: true, a narrower site/client files: false STILL blocks!
      ({ controls, revision } = store.controls.read());
      store.controls.save(revision, {
        ...controls,
        profiles: { ...controls.profiles, vault: { files: true } },
        sites: { [origin]: { files: false } },
      });
      const narrowedProtected = policy.evaluateInteraction({
        clientId: client.id,
        profileId: "vault",
        currentUrl: `${origin}/statements`,
        actionType: "capture_download",
        targetHash: "h-prot-2",
      });
      expect(narrowedProtected.allowed).toBe(false);
      expect(narrowedProtected.reasonCode).toBe("FILES_DISABLED");

      // Remembered approval on an unprotected profile must NEVER bypass FILES_DISABLED when files=false.
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-work" });
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin,
        readAllowed: true,
        interactMode: "approve",
      });
      store.rememberWorkflow(
        store.createApproval({
          clientId: client.id,
          profileId: "work",
          origin,
          actionType: "capture_download",
          targetHash: "h-rem",
          targetSummary: "Download export",
        }).id,
      );
      ({ controls, revision } = store.controls.read());
      store.controls.save(revision, { ...controls, hub: { ...controls.hub, files: false } });
      const rememberedBlocked = policy.evaluateInteraction({
        clientId: client.id,
        profileId: "work",
        currentUrl: `${origin}/export`,
        actionType: "capture_download",
        targetHash: "h-rem",
      });
      expect(rememberedBlocked.allowed).toBe(false);
      expect(rememberedBlocked.reasonCode).toBe("FILES_DISABLED");
    } finally {
      store.close();
    }
  });

  test("evaluatePolicy explicit site block outranks activeTempGrant even when resolved.files is false", () => {
    const controls = emptyControls({ hub: { files: false } });
    const blocked = evaluatePolicy({
      controls,
      target: { clientId: "cli_1", profileId: "work", origin: "https://blocked.example.com" },
      action: "download",
      sitePolicy: {
        id: "pol_1",
        readAllowed: true,
        interactMode: "deny",
      },
      temporaryGrants: [
        {
          id: "tg_1",
          clientId: "cli_1",
          profileId: "work",
          origin: "https://blocked.example.com",
          categories: ["download"],
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        },
      ],
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reasonCode).toBe("INTERACTION_DENIED");
  });

  test("ControlStore.override normalizes legacy filesAndStaging alias cleanly", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-work" });
      store.controls.override("work", { filesAndStaging: true });
      const layer = store.controls.read().controls.profiles.work;
      expect(layer?.files).toBe(true);
      expect(layer?.filesAndStaging).toBeUndefined();
      expect(layer?.stagingEnabled).toBeUndefined();
    } finally {
      store.close();
    }
  });
});

test("reviewing an Ask operation leaves Control and other same-client operations intact", () => {
  const store = new SqliteStateStore(":memory:");
  try {
    store.createProfile({ id: "work", name: "Work", userDataDir: "work" });
    const journal = store.recovery;
    const interrupt = () => {
      const opId = journal.begin("work", "client", "https://example.org", { action: "click" });
      return journal.fenceOperation("work", { opId, clientId: "client", origin: "https://example.org",
        action: "click", targetSummary: null, subcode: "post_dispatch_timeout", dispatchOutcome: "possibly_dispatched" });
    };
    const first = interrupt();
    const second = interrupt();
    journal.pause("work");
    expect(journal.ackFencedOp("work", first.opId)).toBe(true);
    expect(journal.ackFencedOp("work", first.opId)).toBe(false);
    expect(journal.state("work").paused).toBe(true);
    journal.releasePause("work");
    expect(journal.listFencedOps("work")).toEqual([second]);
  } finally { store.close(); }
});

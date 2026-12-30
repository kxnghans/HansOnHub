import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

  test("zero dead-control guard: every canonical control in defaults is referenced in runtime/server enforcement", () => {
    const repoRoot = join(import.meta.dir, "../..");
    const enforcedSources = [
      "src/core/policy.ts",
      "src/core/controls.ts",
      "src/browser/file-policy.ts",
      "src/browser/runtime.ts",
      "src/browser/runtime/headless-fallback.ts",
      "src/server/daemon.ts",
      "src/server/idle-updater.ts",
      "src/server/mcp-tools.ts",
      "packages/policy/src/evaluate.ts",
    ]
      .map((rel) => readFileSync(join(repoRoot, rel), "utf8"))
      .join("\n");

    const canonicalControls: Array<keyof ResolvedControls> = [
      "strictMode",
      "read",
      "write",
      "files",
      "maxStagingFileBytes",
      "stagingDiskReserveBytes",
      "stagingRetentionMs",
      "submitAndDelete",
      "allowAgentsToAddSites",
      "agentSecretsSignIn",
      "systemManagement",
      "securityConfig",
      "agentPayments",
      "internalPages",
      "autoLaunchBrowser",
      "runInBackground",
      "keepAwake",
      "autoUpdate",
    ];
    for (const key of canonicalControls) {
      expect(enforcedSources.includes(key)).toBe(true);
    }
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

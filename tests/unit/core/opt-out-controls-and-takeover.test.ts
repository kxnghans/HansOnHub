import { describe, expect, it, spyOn } from "bun:test";
import {
  controlsSchema,
  defaults,
  resolveControls,
  type Controls,
} from "../../../src/contracts/controls";
import {
  SitePolicyDecisionSchema,
  normalizeSitePolicyDecision,
  toLegacyPermissionTier,
} from "../../../src/contracts/site-policy";
import {
  VAULT_PRESETS,
  buildVaultPresetProvider,
  buildVaultTotpProvider,
  readCredentialFromProviders,
  readTotpCode,
  readTotpFromProviders,
  type CredentialProvider,
} from "../../../src/browser/credential-provider";
import { TakeoverInputEventSchema, TakeoverSessionManager } from "../../../src/browser/takeover-session";
import { PlaywrightBrowserRuntime } from "../../../src/browser/runtime";
import { IdleAutoUpdater } from "../../../src/server/idle-updater";
import { validateTakeoverOrigin } from "../../../src/server/takeover-guard";
import { RelayFrameSchema } from "../../../src/contracts/relay";
import { parseRelayFrame } from "../../../relay/src/protocol";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core";

describe("Opt-out default controls, 4-tier inheritance, and legacy compatibility", () => {
  it("uses sensible opt-out defaults out of the box", () => {
    expect(defaults.autoLaunch).toBe(true);
    expect(defaults.runInBackground).toBe("auto");
    expect(defaults.keepAwake).toBe("running");
    expect(defaults.strictMode).toBe(false);
    expect(defaults.read).toBe(true);
    expect(defaults.write).toBe(true);
    expect(defaults.files).toBe(false);
    expect(defaults.submitAndDelete).toBe(false);
    expect(defaults.allowAgentsToAddSites).toBe(true);
  });

  it("inherits cleanly downward Global -> Device -> Profile -> Site -> Client", () => {
    const parsed = controlsSchema.parse({
      hub: { strictMode: false, write: true },
      node: { keepAwake: "always" },
      profiles: { work: { files: true } },
      sites: { "https://bank.example": { write: false, submitAndDelete: false } },
      clients: { readonly_agent: { write: false } },
      advanced: [],
      grants: [],
    });

    const base = resolveControls(parsed, { profileId: "work" });
    expect(base.keepAwake).toBe("always");
    expect(base.files).toBe(true);
    expect(base.write).toBe(true);

    const onBank = resolveControls(parsed, {
      profileId: "work",
      origin: "https://bank.example",
    });
    expect(onBank.write).toBe(false);
    expect(onBank.read).toBe(true);

    const readonlyClient = resolveControls(parsed, {
      profileId: "work",
      clientId: "readonly_agent",
    });
    expect(readonlyClient.write).toBe(false);
  });

  it("deserializes legacy control fields and retired plumbing keys without failing", () => {
    const legacy = controlsSchema.parse({
      hub: {
        headlessMode: false,
        awake: "job",
        stagingEnabled: true,
        destructive: true,
        groupSubdomains: true,
        backgroundSubresources: true,
      },
      node: {},
      profiles: {},
      companions: [],
      cascadeRules: [],
      advanced: [],
      grants: [],
    });

    const resolved = resolveControls(legacy);
    expect(resolved.runInBackground).toBe("off");
    expect(resolved.headlessMode).toBe(false);
    expect(resolved.keepAwake).toBe("running");
    expect(resolved.awake).toBe("running");
    expect(resolved.files).toBe(true);
    expect(resolved.stagingEnabled).toBe(true);
    expect(resolved.submitAndDelete).toBe(true);
  });
});

describe("Canonical site policy glossary", () => {
  it("normalizes canonical and legacy decisions cleanly", () => {
    expect(normalizeSitePolicyDecision("allow")).toBe("allow");
    expect(normalizeSitePolicyDecision("auto")).toBe("allow");
    expect(normalizeSitePolicyDecision("ask")).toBe("ask");
    expect(normalizeSitePolicyDecision("approve")).toBe("ask");
    expect(normalizeSitePolicyDecision("block")).toBe("block");
    expect(normalizeSitePolicyDecision("deny")).toBe("block");

    expect(SitePolicyDecisionSchema.parse("auto")).toBe("allow");
    expect(SitePolicyDecisionSchema.parse("deny")).toBe("block");
    expect(toLegacyPermissionTier("allow")).toBe("auto");
    expect(toLegacyPermissionTier("block")).toBe("block");
  });
});

describe("Opt-out PolicyEvaluator behavior", () => {
  it("allows read & write by default in opt-out mode, blocks files, and asks on submit", () => {
    const store = new SqliteStateStore(":memory:");
    const evaluator = new PolicyEvaluator(store);
    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/profiles/work",
      });
      const { client } = store.createClient("Agent");

      // Read is allowed in opt-out mode
      const nav = evaluator.evaluateNavigation(client.id, profile.id, "https://example.com/page");
      expect(nav.allowed).toBe(true);
      expect(nav.reasonCode).toBe("OPT_OUT_READ_ALLOW");

      // Regular click/fill writes are allowed by default
      const click = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://example.com/page",
        actionType: "click",
        targetHash: "h1",
      });
      expect(click.allowed).toBe(true);

      // Files start Off
      const upload = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://example.com/page",
        actionType: "upload_file",
        targetHash: "h2",
      });
      expect(upload.allowed).toBe(false);
      expect(upload.reasonCode).toBe("FILES_DISABLED");

      // Submit starts Off (requires approval)
      const submit = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://example.com/page",
        actionType: "submit",
        targetHash: "h3",
      });
      expect(submit.allowed).toBe(false);
      expect(submit.requiresApproval).toBe(true);

      // Switching to Strict Mode enforces per-domain allowlist (even for legacy all_non_protected clients)
      const { client: legacyBroad } = store.createClient("Legacy Broad", "all_non_protected");
      const { revision, controls } = store.controls.read();
      store.controls.save(revision, {
        ...controls,
        hub: { ...controls.hub, strictMode: true },
      } as Controls);
      const strictNav = evaluator.evaluateNavigation(client.id, profile.id, "https://example.com/page");
      expect(strictNav.allowed).toBe(false);
      expect(strictNav.reasonCode).toBe("ORIGIN_NOT_ALLOWED");
      const legacyStrictNav = evaluator.evaluateNavigation(
        legacyBroad.id,
        profile.id,
        "https://example.com/page"
      );
      expect(legacyStrictNav.allowed).toBe(false);
      expect(legacyStrictNav.reasonCode).toBe("ORIGIN_NOT_ALLOWED");

      // Protected profiles stay denied under opt-out and legacy all_non_protected without explicit grant
      const protectedProfile = store.createProfile({
        id: "vault",
        name: "Vault",
        userDataDir: "/tmp/profiles/vault",
        isProtected: true,
      });
      store.controls.save(store.controls.read().revision, {
        ...store.controls.read().controls,
        hub: { ...store.controls.read().controls.hub, strictMode: false },
      } as Controls);
      expect(
        evaluator.evaluateNavigation(client.id, protectedProfile.id, "https://bank.example/home")
          .allowed
      ).toBe(false);
      expect(
        evaluator.evaluateNavigation(legacyBroad.id, protectedProfile.id, "https://bank.example/home")
          .allowed
      ).toBe(false);
    } finally {
      store.close();
    }
  });

  it("lets a client-level Write=Off outrank an explicit allow policy while reads still work", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const evaluator = new PolicyEvaluator(store);
      const profile = store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/work-ro" });
      const { client } = store.createClient("Read-only agent");
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://example.com",
        readAllowed: true,
        interactMode: "allow",
      });
      const click = () =>
        evaluator.evaluateInteraction({
          clientId: client.id,
          profileId: profile.id,
          currentUrl: "https://example.com/page",
          actionType: "click",
          targetHash: "h1",
        });
      expect(click().allowed).toBe(true);

      const { revision, controls } = store.controls.read();
      store.controls.save(revision, {
        ...controls,
        clients: { [client.id]: { write: false } },
      } as Controls);

      const denied = click();
      expect(denied.allowed).toBe(false);
      expect(denied.reasonCode).toBe("WRITE_DISABLED");
      expect(
        evaluator.evaluateNavigation(client.id, profile.id, "https://example.com/page").allowed
      ).toBe(true);

      // Client Write=Off also blocks unlisted submit even when Hub submitAndDelete=true.
      store.controls.save(store.controls.read().revision, {
        ...store.controls.read().controls,
        hub: { ...store.controls.read().controls.hub, submitAndDelete: true },
        clients: { [client.id]: { write: false } },
      } as Controls);
      const deniedSubmit = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://other.example/form",
        actionType: "submit",
        targetHash: "h-sub",
      });
      expect(deniedSubmit.allowed).toBe(false);
      expect(deniedSubmit.reasonCode).toBe("WRITE_DISABLED");

      // Disabling a client in controls blocks reads and writes immediately.
      store.controls.save(store.controls.read().revision, {
        ...store.controls.read().controls,
        clients: { [client.id]: { disabled: true } },
      } as Controls);
      const disabledNav = evaluator.evaluateNavigation(client.id, profile.id, "https://example.com/page");
      expect(disabledNav.allowed).toBe(false);
      expect(disabledNav.reasonCode).toBe("CLIENT_DISABLED");

      store.controls.save(store.controls.read().revision, {
        ...store.controls.read().controls,
        grants: [{ clientId: client.id, profileId: profile.id, remaining: 1, until: new Date(Date.now() + 60_000).toISOString() }],
      });
      expect(store.tryGrantAgentSite(client.id, profile.id, "https://disabled.example")).toBeNull();
      expect(store.controls.read().controls.grants[0]?.remaining).toBe(1);

      // Turning off allowAgentsToAddSites blocks new agent grants even with an existing permit.
      const { client: permitted } = store.createClient("Permitted");
      store.upsertPolicy({
        clientId: permitted.id,
        profileId: profile.id,
        origin: "https://seed.example",
        readAllowed: true,
        interactMode: "allow",
      });
      store.controls.save(store.controls.read().revision, {
        ...store.controls.read().controls,
        hub: { ...store.controls.read().controls.hub, allowAgentsToAddSites: false },
        grants: [{ clientId: permitted.id, profileId: profile.id, remaining: 3, until: new Date(Date.now() + 60_000).toISOString() }],
      } as Controls);
      expect(store.tryGrantAgentSite(permitted.id, profile.id, "https://newsite.example")).toBeNull();

      // Strict Mode denies unlisted reads on open_browsing profiles even with an explicit grant.
      const openProfile = store.createProfile({
        id: "open-browse",
        name: "Open Browse",
        userDataDir: "/tmp/open-browse",
        browseMode: "open_browsing",
      });
      store.upsertPolicy({
        clientId: permitted.id,
        profileId: openProfile.id,
        origin: "https://allowed.example",
        readAllowed: true,
        interactMode: "deny",
      });
      store.controls.save(store.controls.read().revision, {
        ...store.controls.read().controls,
        hub: { ...store.controls.read().controls.hub, strictMode: true },
      } as Controls);
      expect(
        evaluator.evaluateNavigation(permitted.id, openProfile.id, "https://unlisted.example").allowed
      ).toBe(false);
      expect(() =>
        validateTakeoverOrigin(store, openProfile.id, "https://unlisted.example", "takeover")
      ).toThrow(/approved HTTPS site/i);
      expect(
        validateTakeoverOrigin(store, openProfile.id, "https://allowed.example/path", "takeover")
      ).toBe("https://allowed.example");
      store.controls.override(openProfile.id, { strictMode: false, read: false });
      for (const url of ["https://allowed.example", "https://unlisted.example"]) {
        expect(evaluator.evaluateNavigation(permitted.id, openProfile.id, url).reasonCode).toBe("READ_NOT_ALLOWED");
      }
    } finally {
      store.close();
    }
  });
});

describe("Takeover frame freshness", () => {
  it("serves the cached screencast frame while it is fresh and re-captures once it goes stale", async () => {
    let screenshots = 0;
    const cdp = {
      on: () => {},
      detach: async () => {},
      send: async (method: string) => {
        if (method === "Page.captureScreenshot") {
          screenshots += 1;
          return { data: `frame-${screenshots}` };
        }
        return {};
      },
    };
    const page = {
      isClosed: () => false,
      once: () => {},
      url: () => "https://example.com/login",
      title: async () => "Login",
      viewportSize: () => ({ width: 1280, height: 800 }),
      context: () => ({ newCDPSession: async () => cdp }),
    };
    const manager = new TakeoverSessionManager();
    await manager.start("work", page as never);
    expect(screenshots).toBe(1);

    expect((await manager.getLatestFrame("work"))?.base64).toBe("frame-1");
    expect(screenshots).toBe(1);

    // A headless page that stops repainting must not keep serving an old frame to the phone.
    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now + 5_000);
    try {
      expect((await manager.getLatestFrame("work"))?.base64).toBe("frame-2");
    } finally {
      clock.mockRestore();
    }
    expect(screenshots).toBe(2);
    await manager.stopAll();
  });

  it("captures a fresh frame after input settles and invalidates the pre-input cached frame", async () => {
    let screenshots = 0;
    const cdpCalls: string[] = [];
    const cdp = {
      on: () => {},
      detach: async () => {},
      send: async (method: string) => {
        cdpCalls.push(method);
        if (method === "Page.captureScreenshot") {
          screenshots += 1;
          return { data: `frame-${screenshots}` };
        }
        return {};
      },
    };
    const page = {
      isClosed: () => false,
      once: () => {},
      url: () => "https://example.com/login",
      title: async () => "Login",
      viewportSize: () => ({ width: 1280, height: 800 }),
      context: () => ({ newCDPSession: async () => cdp }),
    };
    const manager = new TakeoverSessionManager();
    await manager.start("work", page as never);
    expect(screenshots).toBe(1);

    // Input immediately invalidates the pre-input frame and returns a fresh post-input capture.
    const postInput = await manager.dispatchInput(
      "work",
      { type: "click", x: 100, y: 200, button: "left", clickCount: 1 },
      { settleMs: 0 },
    );
    expect(postInput?.base64).toBe("frame-2");
    expect(screenshots).toBe(2);
    expect(cdpCalls).toContain("Input.dispatchMouseEvent");
    await manager.stopAll();
  });

  it("expires idle sessions with SESSION_EXPIRED and reports disconnected pages cleanly", async () => {
    let closed = false;
    const cdp = {
      on: () => {},
      detach: async () => {},
      send: async (method: string) => {
        if (method === "Page.captureScreenshot") return { data: "frame-1" };
        return {};
      },
    };
    const page = {
      isClosed: () => closed,
      once: () => {},
      url: () => "https://example.com/login",
      title: async () => "Login",
      viewportSize: () => ({ width: 1280, height: 800 }),
      context: () => ({ newCDPSession: async () => cdp }),
    };
    const manager = new TakeoverSessionManager();
    await manager.start("work", page as never, { idleTimeoutMs: 5_000 });

    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now + 4_000);
    try {
      expect(await manager.getLatestFrame("work")).not.toBeNull();
      clock.mockReturnValue(now + 6_000);
      await expect(manager.getLatestFrame("work")).rejects.toThrow(/expired/i);
      await expect(
        manager.dispatchInput("work", { type: "key", key: "Enter", modifiers: 0 }, { settleMs: 0 }),
      ).rejects.toThrow(/expired/i);
    } finally {
      clock.mockRestore();
    }

    // Restarting clears expired state; closing the page disconnects cleanly without respawning.
    await manager.start("work", page as never);
    closed = true;
    expect(await manager.getLatestFrame("work")).toBeNull();
    await expect(
      manager.dispatchInput("work", { type: "key", key: "Enter", modifiers: 0 }, { settleMs: 0 }),
    ).rejects.toThrow(/no active remote takeover/i);
    await manager.stopAll();
  });
});
describe("Multi-vault presets and ordered fallback", () => {
  it("builds valid presets for 1Password, Bitwarden, Infisical, and KeePassXC", () => {
    expect(Object.keys(VAULT_PRESETS).sort()).toEqual([
      "1password",
      "bitwarden",
      "infisical",
      "keepassxc",
    ]);
    const op = buildVaultPresetProvider("1password", process.execPath);
    expect(op.kind).toBe("cli");
    expect(op.args).toContain("$key");
  });

  it("queries bundled local providers in order and returns first valid secret", async () => {
    const failing: CredentialProvider = {
      kind: "cli",
      executable: process.execPath,
      args: ["-e", "process.exit(1)"],
      checks: [],
      valuePath: [],
    };
    const working: CredentialProvider = {
      kind: "cli",
      executable: process.execPath,
      args: ["-e", "console.log(process.argv.at(-1))", "$key"],
      checks: [],
      valuePath: [],
    };
    const result = await readCredentialFromProviders([failing, working], "vault-secret-1");
    expect(result).toBe("vault-secret-1");
  });

  it("builds TOTP providers for 1Password and Bitwarden and validates 6-8 digit numeric codes", async () => {
    const opTotp = buildVaultTotpProvider("1password", process.execPath);
    expect(opTotp?.kind).toBe("cli");
    expect(opTotp?.args).toEqual(["item", "get", "$key", "--otp"]);

    const bwTotp = buildVaultTotpProvider("bitwarden", process.execPath);
    expect(bwTotp?.kind).toBe("cli");
    expect(bwTotp?.args).toEqual(["get", "totp", "$key"]);

    expect(buildVaultTotpProvider("infisical", process.execPath)).toBeNull();
    const kpxcTotp = buildVaultTotpProvider("keepassxc", process.execPath);
    expect(kpxcTotp?.kind).toBe("cli");
    expect(kpxcTotp?.args).toEqual(["show", "-t", "--quiet", "$key"]);

    const validOtpProvider: CredentialProvider = {
      kind: "cli",
      executable: process.execPath,
      args: ["-e", "console.log('482910')", "--otp", "$key"],
      checks: [],
      valuePath: [],
    };
    const invalidOtpProvider: CredentialProvider = {
      kind: "cli",
      executable: process.execPath,
      args: ["-e", "console.log('vault locked')", "--otp", "$key"],
      checks: [],
      valuePath: [],
    };
    const spacedOtpProvider: CredentialProvider = {
      kind: "cli",
      executable: process.execPath,
      args: ["-e", "console.log('123 456')", "--otp", "$key"],
      checks: [],
      valuePath: [],
    };

    expect(await readTotpCode(validOtpProvider, "yahoo-item")).toBe("482910");
    expect(await readTotpCode(invalidOtpProvider, "yahoo-item")).toBeUndefined();
    expect(await readTotpCode(spacedOtpProvider, "yahoo-item")).toBeUndefined();
    expect(await readTotpFromProviders([invalidOtpProvider, spacedOtpProvider, validOtpProvider], "yahoo-item")).toBe("482910");
  });
});

describe("Idle-only notify updater", () => {
  it("skips checks while busy, surfaces notify-only update status when idle, and never auto-installs", async () => {
    let idle = false;
    let checks = 0;
    let installs = 0;
    const restarted: string[] = [];
    const warnings: string[] = [];

    const updater = new IdleAutoUpdater({
      currentVersion: "0.1.0-beta.11",
      autoInstall: false,
      isIdle: () => idle,
      checkImpl: async () => {
        checks += 1;
        return {
          currentVersion: "0.1.0-beta.11",
          latestVersion: "0.1.0-beta.12",
          updateAvailable: true,
          source: "npm",
          status: "update_available",
          releaseUrl: "https://www.npmjs.com/package/@hansonhub/cli/v/0.1.0-beta.12",
          upgradeCommands: ["npm i -g @hansonhub/cli@latest", "npx @hansonhub/cli@latest up"],
          error: null,
        };
      },
      installImpl: async () => {
        installs += 1;
        return true;
      },
      warnImpl: (msg) => warnings.push(msg),
    });

    // Busy: no outbound check runs.
    await updater.tick();
    expect(checks).toBe(0);
    expect(updater.getStatus().updateAvailable).toBe(false);
    expect(updater.getStatus().autoInstallEnabled).toBe(false);

    // Idle with autoInstall=false: surfaces badge status without installing.
    idle = true;
    const status = await updater.tick();
    expect(checks).toBe(1);
    expect(status.updateAvailable).toBe(true);
    expect(status.latestVersion).toBe("0.1.0-beta.12");
    expect(status.autoInstallEnabled).toBe(false);
    expect(installs).toBe(0);

    // Even when autoInstall=true is passed, daemon stays strictly notify-only (Principle #4).
    const autoUpdater = new IdleAutoUpdater({
      currentVersion: "0.1.0-beta.11",
      autoInstall: true,
      isIdle: () => idle,
      checkImpl: async () => ({
        currentVersion: "0.1.0-beta.11",
        latestVersion: "0.1.0-beta.12",
        updateAvailable: true,
        source: "npm",
        status: "update_available",
        releaseUrl: "https://www.npmjs.com/package/@hansonhub/cli/v/0.1.0-beta.12",
        upgradeCommands: ["npm i -g @hansonhub/cli@latest", "npx @hansonhub/cli@latest up"],
        error: null,
      }),
      installImpl: async () => {
        installs += 1;
        return true;
      },
      onUpdateInstalled: (v) => {
        restarted.push(v);
      },
      warnImpl: (msg) => warnings.push(msg),
    });
    const afterTick = await autoUpdater.tick();
    expect(installs).toBe(0);
    expect(afterTick.autoInstallEnabled).toBe(false);
    expect(afterTick.installedVersion).toBeNull();
    expect(restarted).toEqual([]);
    expect(warnings.some((w) => w.includes("notify-only"))).toBe(true);
    autoUpdater.stop();
  });
});

describe("Run in background = Auto headless-to-visible fallback", () => {
  it("restarts visible once on headless block under Auto, and stays headless under On, concurrent clients, or HANSONHUB_HEADLESS=1", async () => {
    const store = new SqliteStateStore(":memory:");
    const prevDisplay = process.env.DISPLAY;
    const prevHeadlessEnv = process.env.HANSONHUB_HEADLESS;
    process.env.DISPLAY = ":99";
    delete process.env.HANSONHUB_HEADLESS;

    try {
      const policy = new PolicyEvaluator(store);
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/work-bg" });
      const { client } = store.createClient("Agent");
      const runtime = new PlaywrightBrowserRuntime({ homeDir: "/tmp/hoh-bg", store, policy });

      let isHeadless = true;
      let stopCalls = 0;
      const launchArgs: Array<{ headless?: boolean }> = [];
      let otherClientActive = false;
      const ownPage = { isClosed: () => false };
      const blank = { isClosed: () => false, url: () => "about:blank" };
      const pages = [ownPage, blank];

      const internal = runtime as unknown as {
        launcher: { getAttachedHandle: (id: string) => { state: { headless: boolean }; context: { pages: () => typeof pages }; startupPage: typeof blank } | null };
        tabs: {
          getExistingTab: () => {page: typeof ownPage};
          hasOtherActiveClients: (pid: string, cid: string) => boolean;
          reconcilePersistedTabs: () => Promise<{ adopted: number; complete: boolean }>;
          getPageOwner: (page: unknown) => { profileId: string; clientId: string } | null;
        };
        enqueueClientOp: (pid: string, cid: string, fn: () => Promise<void>) => Promise<void>;
        stopProfileBrowser: (pid: string) => Promise<boolean>;
        launchProfile: (pid: string, opts?: { headless?: boolean }) => Promise<{ headless: boolean }>;
        requireClientTab: (cid: string, pid: string) => Promise<{ id: string }>;
        tryAutoHeadedFallback: (
          cid: string,
          pid: string,
          ctx: { origin: string; blocked: boolean }
        ) => Promise<{ id: string } | null>;
      };

      const fakeContext = { pages: () => pages };
      internal.launcher = {
        getAttachedHandle: () => ({ state: { headless: isHeadless }, context: fakeContext, startupPage: blank }),
      };
      internal.tabs = {
        getExistingTab: () => ({ page: ownPage }),
        hasOtherActiveClients: () => otherClientActive,
        reconcilePersistedTabs: async () => ({ adopted: 0, complete: true }),
        getPageOwner: (page) => (page === ownPage ? { profileId: "work", clientId: client.id } : null),
      };
      internal.stopProfileBrowser = async () => {
        stopCalls += 1;
        return true;
      };
      internal.launchProfile = async (_pid, opts) => {
        launchArgs.push({ headless: opts?.headless });
        isHeadless = Boolean(opts?.headless);
        return { headless: isHeadless };
      };
      internal.requireClientTab = async () => ({ id: "headed-tab" });

      // 1. Run in background = "on" -> never switches to visible window.
      store.controls.save(store.controls.read().revision, {
        ...store.controls.read().controls,
        hub: { ...store.controls.read().controls.hub, runInBackground: "on" },
      } as Controls);
      expect(
        await internal.tryAutoHeadedFallback(client.id, "work", {
          origin: "https://blocked.example",
          blocked: true,
        })
      ).toBeNull();
      expect(stopCalls).toBe(0);

      // 2. Run in background = "auto" with default Ask preset (no systemManagement override) + another active client -> never disrupts the other tab.
      store.controls.save(store.controls.read().revision, {
        ...store.controls.read().controls,
        hub: { ...store.controls.read().controls.hub, runInBackground: "auto" },
      } as Controls);
      otherClientActive = true;
      expect(
        await internal.tryAutoHeadedFallback(client.id, "work", {
          origin: "https://blocked.example",
          blocked: true,
        })
      ).toBeNull();
      expect(stopCalls).toBe(0);
      otherClientActive = false;

      // 2b. systemManagement = "block" strictly refuses automatic visible fallback even under Auto.
      store.controls.save(store.controls.read().revision, {
        ...store.controls.read().controls,
        hub: { ...store.controls.read().controls.hub, runInBackground: "auto", systemManagement: "block" },
      } as Controls);
      expect(
        await internal.tryAutoHeadedFallback(client.id, "work", {
          origin: "https://blocked.example",
          blocked: true,
        })
      ).toBeNull();
      expect(stopCalls).toBe(0);

      // Restore default Ask preset (systemManagement omitted) for Auto fallback check below.
      store.controls.save(store.controls.read().revision, {
        ...store.controls.read().controls,
        hub: { ...store.controls.read().controls.hub, runInBackground: "auto", systemManagement: "ask" },
      } as Controls);

      // 3. Explicit HANSONHUB_HEADLESS=1 env override keeps headless.
      process.env.HANSONHUB_HEADLESS = "1";
      expect(
        await internal.tryAutoHeadedFallback(client.id, "work", {
          origin: "https://blocked.example",
          blocked: true,
        })
      ).toBeNull();
      expect(stopCalls).toBe(0);
      delete process.env.HANSONHUB_HEADLESS;

      // A popup can still be about:blank while it waits for navigation.
      pages.push({ ...blank });
      expect(await internal.tryAutoHeadedFallback(client.id, "work", {
        origin: "https://blocked.example", blocked: true,
      })).toBeNull();
      pages.pop();

      // 4. Run in background = "auto", solo client, headless block -> restarts visible once and audits.
      const restart = internal.tryAutoHeadedFallback(client.id, "work", {
        origin: "https://blocked.example",
        blocked: true,
      });
      let observedVisible = false;
      const concurrent = internal.enqueueClientOp("work", "other", async () => {
        observedVisible = !isHeadless;
      });
      const tab = await restart;
      await concurrent;
      expect(observedVisible).toBe(true);
      expect(tab).toEqual({ id: "headed-tab" });
      expect(stopCalls).toBe(1);
      expect(launchArgs).toEqual([{ headless: false }]);
      expect(isHeadless).toBe(false);
      expect(
        store.listAudit(5).some((row) => row.reasonCode === "HEADLESS_BLOCK_FALLBACK")
      ).toBe(true);

      // 5. Already visible (isHeadless === false) -> never loops.
      expect(
        await internal.tryAutoHeadedFallback(client.id, "work", {
          origin: "https://blocked.example",
          blocked: true,
        })
      ).toBeNull();
      expect(stopCalls).toBe(1);

      // 6. systemManagement = "allow" also promotes automatically with zero friction on a fresh profile.
      store.createProfile({ id: "allow-prof", name: "Allow Profile", userDataDir: "/tmp/allow-bg" });
      store.controls.save(store.controls.read().revision, {
        ...store.controls.read().controls,
        hub: { ...store.controls.read().controls.hub, runInBackground: "auto", systemManagement: "allow" },
      } as Controls);
      isHeadless = true;
      expect(
        await internal.tryAutoHeadedFallback(client.id, "allow-prof", {
          origin: "https://blocked-allow.example",
          blocked: true,
        })
      ).toEqual({ id: "headed-tab" });
      expect(stopCalls).toBe(2);
      expect(launchArgs).toEqual([{ headless: false }, { headless: false }]);
    } finally {
      if (prevDisplay === undefined) delete process.env.DISPLAY;
      else process.env.DISPLAY = prevDisplay;
      if (prevHeadlessEnv === undefined) delete process.env.HANSONHUB_HEADLESS;
      else process.env.HANSONHUB_HEADLESS = prevHeadlessEnv;
      store.close();
    }
  });
});

describe("Remote takeover relay protocol and input validation", () => {
  it("validates takeover frames in both daemon contracts and relay worker protocol", () => {
    const req = {
      type: "takeover_request" as const,
      id: "tk_1",
      profileId: "work",
      action: "input" as const,
      payload: { type: "click", x: 120, y: 240 },
    };
    expect(RelayFrameSchema.safeParse(req).success).toBe(true);
    expect(parseRelayFrame(JSON.stringify(req))?.type).toBe("takeover_request");

    const res = {
      type: "takeover_response" as const,
      id: "tk_1",
      status: 200,
      ok: true,
      data: { ok: true },
    };
    expect(RelayFrameSchema.safeParse(res).success).toBe(true);
    expect(parseRelayFrame(JSON.stringify(res))?.type).toBe("takeover_response");

    expect(TakeoverInputEventSchema.safeParse({ type: "click", x: 50, y: 60 }).success).toBe(true);
    expect(TakeoverInputEventSchema.safeParse({ type: "type", text: "123456" }).success).toBe(true);
    expect(TakeoverInputEventSchema.safeParse({ type: "key", key: "Enter" }).success).toBe(true);
  });

  it("retries transient screenshot paint races without returning a stale frame or dead session", async () => {
    type ScreencastHandler = (payload: { sessionId: number; data: string }) => void;
    const makeHarness = (captureImpl: (call: number) => Promise<{ data: string }>) => {
      let screencastHandler: ScreencastHandler | null = null;
      let calls = 0;
      let closed = false;
      const cdp = {
        on(event: string, listener: ScreencastHandler) {
          if (event === "Page.screencastFrame") screencastHandler = listener;
        },
        async send(method: string) {
          if (method === "Page.captureScreenshot") return captureImpl(++calls);
          return {};
        },
        async detach() {},
      };
      const context = {
        newCDPSession: async () => cdp,
      };
      const page = {
        context: () => context,
        isClosed: () => closed,
        viewportSize: () => ({ width: 800, height: 600 }),
        url: () => "https://example.test/login",
        title: async () => "Login",
        once: () => {},
        off: () => {},
      };
      return {
        page: page as unknown as Parameters<TakeoverSessionManager["start"]>[1],
        getCalls: () => calls,
        closePage: () => { closed = true; },
        emitFrame: (data: string) => screencastHandler?.({ sessionId: 1, data }),
      };
    };

    // 1. Retries transient paint error on start and succeeds on attempt 2.
    const manager = new TakeoverSessionManager();
    const h1 = makeHarness(async (n) => {
      if (n === 1) throw new Error("Protocol error (Page.captureScreenshot): Unable to capture screenshot");
      return { data: "fresh-1" };
    });
    const started = await manager.start("p1", h1.page);
    expect(started.base64).toBe("fresh-1");
    expect(h1.getCalls()).toBe(2);

    // 2. When getLatestFrame refreshes an expired frame, a transient error must retry instead of returning the stale frame.
    const internal = manager as unknown as { sessions: Map<string, { latestFrame: { timestamp: string; base64: string } | null }> };
    const staleTimestamp = new Date(Date.now() - 60_000).toISOString();
    internal.sessions.get("p1")!.latestFrame = { ...started, base64: "stale-0", timestamp: staleTimestamp };
    let refreshAttempt = 0;
    const h2 = makeHarness(async () => {
      refreshAttempt++;
      if (refreshAttempt === 1) throw new Error("Unable to capture screenshot");
      return { data: "refreshed-2" };
    });
    const s1 = await manager.start("p2", h2.page);
    expect(s1.base64).toBe("refreshed-2");
    refreshAttempt = 0;
    internal.sessions.get("p2")!.latestFrame = { ...s1, base64: "stale-old", timestamp: staleTimestamp };
    const refreshed = await manager.getLatestFrame("p2");
    expect(refreshed?.base64).toBe("refreshed-2");
    expect(refreshAttempt).toBe(2);

    // 3. Aborts cleanly if stopped during the retry sleep instead of returning a dead session's frame.
    const h3 = makeHarness(async (n) => {
      if (n === 1) return { data: "initial" };
      setTimeout(() => { void manager.stop("p3"); }, 20);
      throw new Error("Unable to capture screenshot");
    });
    const s3 = await manager.start("p3", h3.page);
    internal.sessions.get("p3")!.latestFrame = { ...s3, base64: "stale-3", timestamp: staleTimestamp };
    await expect(manager.getLatestFrame("p3")).rejects.toThrow(/Unable to capture screenshot/);
    await manager.stopAll();
  });
});

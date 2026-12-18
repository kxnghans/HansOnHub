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
import { IdleAutoUpdater } from "../../../src/server/idle-updater";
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
    const clock = spyOn(Date, "now").mockReturnValue(now + 10_000);
    try {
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
    expect(buildVaultTotpProvider("keepassxc", process.execPath)).toBeNull();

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

    expect(await readTotpCode(validOtpProvider, "yahoo-item")).toBe("482910");
    expect(await readTotpCode(invalidOtpProvider, "yahoo-item")).toBeUndefined();
    expect(await readTotpFromProviders([invalidOtpProvider, validOtpProvider], "yahoo-item")).toBe("482910");
  });
});

describe("Idle-only auto-updater", () => {
  it("skips checks while busy, surfaces update status when idle, and installs only when opted in and idle", async () => {
    let idle = false;
    let checks = 0;
    let installs = 0;
    const restarted: string[] = [];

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
    });

    // Busy: no outbound check runs.
    await updater.tick();
    expect(checks).toBe(0);
    expect(updater.getStatus().updateAvailable).toBe(false);

    // Idle with autoInstall=false: surfaces badge status without installing.
    idle = true;
    const status = await updater.tick();
    expect(checks).toBe(1);
    expect(status.updateAvailable).toBe(true);
    expect(status.latestVersion).toBe("0.1.0-beta.12");
    expect(installs).toBe(0);

    // Idle with autoInstall=true: installs and invokes idle recycle hook.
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
    });
    const afterInstall = await autoUpdater.tick();
    expect(installs).toBe(1);
    expect(afterInstall.installedVersion).toBe("0.1.0-beta.12");
    expect(restarted).toEqual(["0.1.0-beta.12"]);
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
});

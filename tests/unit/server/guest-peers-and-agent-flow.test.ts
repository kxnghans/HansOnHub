import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { SignInCircuitBreaker } from "../../../src/browser/login/challenge-registry";
import { parseCliArgs } from "../../../src/cli/args";
import { runCliCommand } from "../../../src/cli/commands";
import {
  derivePeerNodeId,
  parsePeerNodeUrl,
  peerAdminTokenKey,
  resolveKeychainBackend,
  resolveKeychainServiceName,
  updateLocalPeerNodeSnapshot,
  upsertLocalPeerNode,
  writeLocalConfig,
} from "../../../src/core/config-store";
import { DaemonServer } from "../../../src/server/daemon";
import { buildAdminSessionCookie, isAllowedAdminOriginHeader } from "../../../src/server/http";
import { invalidatePeerProbeCache, probeLocalPeerNodes } from "../../../src/server/peer-probe";
import { ManageTabsInputSchema } from "../../../packages/contracts/src/schemas";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "./fakes";

describe("SignInCircuitBreaker (Principle #9 agent-driven sign-in guard)", () => {
  test("blocks concurrent in-flight attempts, releases cleanly for 2FA/retry, and refunds missing-vault aborts", () => {
    const guard = new SignInCircuitBreaker();

    expect(guard.isTripped("work", "https://accounts.google.com")).toBe(false);
    expect(guard.tryReserve("work", "https://accounts.google.com")).toBe(true);
    expect(guard.isTripped("work", "https://accounts.google.com")).toBe(true);
    expect(guard.tryReserve("work", "https://accounts.google.com")).toBe(false);

    // Refunded attempt (e.g. vault locked before any submit) keeps attempt count at 0.
    guard.releaseInFlight("work", "https://accounts.google.com", { refundAttempt: true });
    expect(guard.isTripped("work", "https://accounts.google.com")).toBe(false);
    expect(guard.getAttemptCount("work", "https://accounts.google.com")).toBe(0);

    // Normal post-submit transition (e.g. 2FA challenge) releases in-flight without locking agent out.
    expect(guard.tryReserve("work", "https://accounts.google.com")).toBe(true);
    guard.releaseInFlight("work", "https://accounts.google.com");
    expect(guard.isTripped("work", "https://accounts.google.com")).toBe(false);
    expect(guard.getAttemptCount("work", "https://accounts.google.com")).toBe(1);
  });

  test("locks on explicit invalid_credentials / rate_limited and enforces bounded runaway cap", () => {
    const guard = new SignInCircuitBreaker();
    expect(guard.tryReserve("work", "https://github.com")).toBe(true);
    guard.recordFailure("work", "https://github.com", "invalid_credentials");
    expect(guard.isTripped("work", "https://github.com")).toBe(true);
    expect(guard.getRejectionReason("work", "https://github.com")).toBe("invalid_credentials");
    expect(guard.tryReserve("work", "https://github.com")).toBe(false);

    guard.reset("work", "https://github.com");
    expect(guard.isTripped("work", "https://github.com")).toBe(false);

    // Three consecutive non-succeeding attempts cap runaway loops without blocking on try 1 or 2.
    for (let i = 0; i < 3; i += 1) {
      expect(guard.isTripped("work", "https://app.example.com")).toBe(false);
      expect(guard.tryReserve("work", "https://app.example.com")).toBe(true);
      guard.releaseInFlight("work", "https://app.example.com");
    }
    expect(guard.getAttemptCount("work", "https://app.example.com")).toBe(3);
    expect(guard.isTripped("work", "https://app.example.com")).toBe(true);
    expect(guard.tryReserve("work", "https://app.example.com")).toBe(false);
  });

  test("stale verification-tab close listener cannot release a newer reservation or in-flight lock", () => {
    const guard = new SignInCircuitBreaker();
    const closeListeners: Array<() => void> = [];
    expect(guard.tryReserve("work", "https://accounts.example.com", "tab-1")).toBe(true);
    guard.watchVerification("work", "https://accounts.example.com", "tab-1", (release) => {
      closeListeners.push(release);
    });
    guard.releaseInFlight("work", "https://accounts.example.com");

    // Second sign-in attempt starts in-flight.
    expect(guard.tryReserve("work", "https://accounts.example.com", "tab-2")).toBe(true);
    // Closing the stale verification tab from attempt 1 must NOT delete attempt 2's in-flight lock.
    expect(closeListeners).toHaveLength(1);
    closeListeners[0]!();
    expect(guard.isTripped("work", "https://accounts.example.com")).toBe(true);
    expect(guard.tryReserve("work", "https://accounts.example.com", "tab-3")).toBe(false);
  });
});

describe("Daemon stop tab preservation on signal vs operator stop", () => {
  let homeDir: string;

  beforeEach(() => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-signal-stop-"));
  });

  afterEach(() => {
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  test("preserves open agent tabs on SIGTERM/signal restart while closing them on explicit operator stop", async () => {
    const detachCalls: Array<{ preserveTabs?: boolean } | undefined> = [];
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const origDetachAll = browser.detachAll.bind(browser);
    browser.detachAll = async (options?: { preserveTabs?: boolean }) => {
      detachCalls.push(options);
      return origDetachAll(options);
    };

    const daemon1 = new DaemonServer({ homeDir, host: "127.0.0.1", port: 0, store, policy, browser });
    await daemon1.start();
    await daemon1.stop({ stopBrowsers: false, reason: "signal" });
    expect(detachCalls[0]).toEqual({ preserveTabs: true });

    const daemon2 = new DaemonServer({ homeDir, host: "127.0.0.1", port: 0, store, policy, browser });
    await daemon2.start();
    await daemon2.stop({ stopBrowsers: false, reason: "operator" });
    expect(detachCalls[1]).toBeUndefined();
  });
});

describe("Off-the-grid peer fleet probing, persistence, Admin API, and CLI", () => {
  let homeDir: string;
  const origKeychainMode = process.env.HANSONHUB_KEYCHAIN_MODE;

  beforeEach(() => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-peers-"));
    process.env.HANSONHUB_KEYCHAIN_MODE = "file";
  });

  afterEach(() => {
    invalidatePeerProbeCache(homeDir);
    if (origKeychainMode === undefined) {
      delete process.env.HANSONHUB_KEYCHAIN_MODE;
    } else {
      process.env.HANSONHUB_KEYCHAIN_MODE = origKeychainMode;
    }
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  test("validates peer URLs strictly (https anywhere or loopback http only)", () => {
    expect(parsePeerNodeUrl("https://office-pc.tailnet.ts.net/")).toBe("https://office-pc.tailnet.ts.net");
    expect(parsePeerNodeUrl("http://127.0.0.1:4322")).toBe("http://127.0.0.1:4322");
    expect(() => parsePeerNodeUrl("http://192.168.1.50:4321")).toThrow();
    expect(() => parsePeerNodeUrl("https://user:pass@office-pc.tailnet.ts.net")).toThrow();
    expect(() => parsePeerNodeUrl("https://office-pc.tailnet.ts.net?token=abc")).toThrow();
  });

  test("probes authenticated peers server-side, persists snapshot, and retains metadata when offline", async () => {
    const keychain = resolveKeychainBackend(homeDir, { ...process.env, HANSONHUB_KEYCHAIN_MODE: "file" });
    const { peer } = upsertLocalPeerNode(homeDir, {
      id: "office-pc",
      name: "Office PC",
      url: "https://office-pc.tailnet.ts.net",
      transport: "tailscale",
    });
    keychain.setSecret(peerAdminTokenKey(peer.id, peer.url), "peer_secret_token_12345");
    // Ensure Windows NTFS-safe filenames (no `:` characters in secrets/ filenames).
    const secretFiles = fs.readdirSync(path.join(homeDir, "secrets"));
    expect(secretFiles.length).toBeGreaterThan(0);
    expect(secretFiles.every((name) => !name.includes(":"))).toBe(true);

    let seenHeaderToken = "";
    const onlineFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      seenHeaderToken = headers.get("x-hansonhub-admin-token") ?? "";
      expect(url).toBe("https://office-pc.tailnet.ts.net/api/status?includePeers=0");
      expect(headers.get("x-hansonhub-peer-probe")).toBe("1");
      return new Response(
        JSON.stringify({
          ok: true,
          version: "0.1.0-beta.21",
          platform: "win32",
          paused: false,
          profilesCount: 2,
          clientsCount: 3,
          detectedVaults: [
            { id: "infisical", label: "Infisical", installed: true, state: "ready", configured: true, verification: "verified" },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const online = await probeLocalPeerNodes(homeDir, { force: true, fetchImpl: onlineFetch, keychain });
    expect(seenHeaderToken).toBe("peer_secret_token_12345");
    expect(online).toHaveLength(1);
    expect(online[0]!.status).toBe("online");
    expect(online[0]!.platform).toBe("win32");
    expect(online[0]!.version).toBe("0.1.0-beta.21");
    expect(online[0]!.profilesCount).toBe(2);
    expect(online[0]!.clientsCount).toBe(3);
    expect(online[0]!.hasAdminToken).toBe(true);
    expect(online[0]!.vaultStates?.find((v) => v.id === "infisical")?.state).toBe("ready");
    expect(JSON.stringify(online)).not.toContain("peer_secret_token_12345");

    // Simulate peer going unreachable: device stays listed offline with persisted lastSeenAt, platform, version, and counts.
    invalidatePeerProbeCache(homeDir);
    const offlineFetch = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    const offline = await probeLocalPeerNodes(homeDir, { force: true, fetchImpl: offlineFetch, keychain });
    expect(offline).toHaveLength(1);
    expect(offline[0]!.status).toBe("offline");
    expect(offline[0]!.platform).toBe("win32");
    expect(offline[0]!.version).toBe("0.1.0-beta.21");
    expect(offline[0]!.profilesCount).toBe(2);
    expect(offline[0]!.clientsCount).toBe(3);
    expect(offline[0]!.lastSeenAt).not.toBeNull();
  });

  test("exposes /api/peers CRUD and enriched /api/status metadata without leaking peer tokens", async () => {
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      env: { ...process.env, HANSONHUB_KEYCHAIN_MODE: "file" },
    });
    await daemon.start();
    const baseUrl = `http://127.0.0.1:${daemon.port}`;
    const headers = {
      "X-HansonHub-Admin-Token": daemon.adminToken,
      "Content-Type": "application/json",
    };

    try {
      const addRes = await fetch(`${baseUrl}/api/peers`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          id: "mac-mini",
          name: "Mac Mini",
          url: "http://127.0.0.1:1",
          transport: "lan",
          adminToken: "super_secret_peer_token_999",
        }),
      });
      expect(addRes.status).toBe(201);
      const addText = await addRes.text();
      expect(addText).not.toContain("super_secret_peer_token_999");
      const addJson = JSON.parse(addText) as { peer: { id: string; hasAdminToken: boolean }; peers: unknown[] };
      expect(addJson.peer.id).toBe("mac-mini");
      expect(addJson.peer.hasAdminToken).toBe(true);
      expect(addJson.peers).toHaveLength(1);

      const statusRes = await fetch(`${baseUrl}/api/status`, { headers });
      expect(statusRes.status).toBe(200);
      const statusJson = (await statusRes.json()) as {
        nodeName: string;
        platform: string;
        transport: string;
        peers: Array<{ id: string; status: string }>;
      };
      expect(statusJson.nodeName.length).toBeGreaterThan(0);
      expect(statusJson.platform).toBe(process.platform);
      expect(statusJson.transport).toBe("local");
      expect(statusJson.peers.map((p) => p.id)).toEqual(["mac-mini"]);

      const delRes = await fetch(`${baseUrl}/api/peers/mac-mini`, { method: "DELETE", headers });
      expect(delRes.status).toBe(200);
      const delJson = (await delRes.json()) as { removed: boolean; peers: unknown[] };
      expect(delJson.removed).toBe(true);
      expect(delJson.peers).toHaveLength(0);

      const missingRes = await fetch(`${baseUrl}/api/peers/mac-mini`, { method: "DELETE", headers });
      expect(missingRes.status).toBe(404);
    } finally {
      await daemon.stop();
    }
  });

  test("binds peer credentials to endpoint URL, avoids name slug collisions, and blocks stale probe writes", async () => {
    const idA = derivePeerNodeId("Office PC", "https://office-a.tailnet.ts.net");
    const idB = derivePeerNodeId("Office-PC", "https://office-b.tailnet.ts.net");
    expect(idA).not.toBe(idB);

    const keychain = resolveKeychainBackend(homeDir, { ...process.env, HANSONHUB_KEYCHAIN_MODE: "file" });
    const first = upsertLocalPeerNode(homeDir, {
      id: "office-peer",
      name: "Office PC",
      url: "https://office-a.tailnet.ts.net",
      transport: "tailscale",
    });
    keychain.setSecret(peerAdminTokenKey(first.peer.id, first.peer.url), "secret_for_office_a");
    updateLocalPeerNodeSnapshot(
      homeDir,
      "office-peer",
      { lastVersion: "0.1.0-beta.20", lastPlatform: "win32" },
      "https://office-a.tailnet.ts.net",
    );

    // Changing URL clears cached metadata and prevents reading the old endpoint's token.
    const replaced = upsertLocalPeerNode(homeDir, {
      id: "office-peer",
      name: "Office PC",
      url: "https://office-b.tailnet.ts.net",
      transport: "tailscale",
    });
    expect(replaced.urlChanged).toBe(true);
    expect(replaced.peer.lastVersion).toBeUndefined();
    expect(keychain.getSecret(peerAdminTokenKey(replaced.peer.id, replaced.peer.url))).toBeNull();

    // Stale probe write targeting old URL is rejected.
    updateLocalPeerNodeSnapshot(
      homeDir,
      "office-peer",
      { lastVersion: "0.1.0-stale" },
      "https://office-a.tailnet.ts.net",
    );
    const afterStale = upsertLocalPeerNode(homeDir, {
      id: "office-peer",
      name: "Office PC",
      url: "https://office-b.tailnet.ts.net",
      transport: "tailscale",
    });
    expect(afterStale.peer.lastVersion).toBeUndefined();

    // Admin API refuses URL change without explicit replacement token when an existing credential is bound.
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      env: { ...process.env, HANSONHUB_KEYCHAIN_MODE: "file" },
    });
    await daemon.start();
    try {
      const baseUrl = `http://127.0.0.1:${daemon.port}`;
      const authHeaders = {
        "X-HansonHub-Admin-Token": daemon.adminToken,
        "Content-Type": "application/json",
      };
      const addRes = await fetch(`${baseUrl}/api/peers`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          id: "secure-peer",
          name: "Secure Peer",
          url: "https://secure-a.tailnet.ts.net",
          adminToken: "tok_secure_endpoint_a",
        }),
      });
      expect(addRes.status).toBe(201);

      const hijackRes = await fetch(`${baseUrl}/api/peers`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          id: "secure-peer",
          name: "Secure Peer",
          url: "https://evil-b.tailnet.ts.net",
        }),
      });
      expect(hijackRes.status).toBe(400);
    } finally {
      await daemon.stop();
    }
  });

  test("permits allowlisted HTTPS Guest Console mutations while preserving loopback CSRF and rejecting invalid origins", async () => {
    const allowed = new Set(["kxbs-macstu.tailbeb795.ts.net"]);
    expect(
      isAllowedAdminOriginHeader(
        "https://kxbs-macstu.tailbeb795.ts.net:8443",
        "kxbs-macstu.tailbeb795.ts.net:8443",
        "http://127.0.0.1:4321",
        allowed,
        true,
      ),
    ).toBe(true);
    // Reject mismatched port, plain HTTP on remote host, unallowlisted host, and cross-port loopback.
    expect(
      isAllowedAdminOriginHeader(
        "https://kxbs-macstu.tailbeb795.ts.net:8444",
        "kxbs-macstu.tailbeb795.ts.net:8443",
        "http://127.0.0.1:4321",
        allowed,
        true,
      ),
    ).toBe(false);
    expect(
      isAllowedAdminOriginHeader(
        "http://kxbs-macstu.tailbeb795.ts.net:8443",
        "kxbs-macstu.tailbeb795.ts.net:8443",
        "http://127.0.0.1:4321",
        allowed,
        true,
      ),
    ).toBe(false);
    expect(
      isAllowedAdminOriginHeader(
        "http://127.0.0.1:9999",
        "127.0.0.1:4321",
        "http://127.0.0.1:4321",
        allowed,
        true,
      ),
    ).toBe(false);

    // End-to-end cookie-authenticated HTTPS mutation against DaemonServer with allowedHosts configured.
    writeLocalConfig(homeDir, { allowedHosts: "kxbs-macstu.tailbeb795.ts.net" });
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      env: { ...process.env, HANSONHUB_KEYCHAIN_MODE: "file" },
    });
    await daemon.start();
    try {
      const sessionRes = await fetch(`http://127.0.0.1:${daemon.port}/api/auth/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: daemon.adminToken }),
      });
      expect(sessionRes.status).toBe(200);
      const setCookie = sessionRes.headers.get("set-cookie") ?? "";
      const cookiePair = setCookie.split(";")[0] ?? "";
      expect(cookiePair).toContain("hansonhub_admin=");

      const httpsMutation = await fetch(`http://127.0.0.1:${daemon.port}/api/pause`, {
        method: "POST",
        headers: {
          Host: "kxbs-macstu.tailbeb795.ts.net:8443",
          Origin: "https://kxbs-macstu.tailbeb795.ts.net:8443",
          Cookie: cookiePair,
          "Content-Type": "application/json",
          "Sec-Fetch-Site": "same-origin",
        },
        body: JSON.stringify({ paused: false }),
      });
      expect(httpsMutation.status).toBe(200);
    } finally {
      await daemon.stop();
    }

    // Programmatic keychain isolation without ambient HANSONHUB_HOME & non-http expectedOrigin schema rejection.
    const svcA = resolveKeychainServiceName(path.join(os.tmpdir(), "hh-iso-a"), {});
    const svcB = resolveKeychainServiceName(path.join(os.tmpdir(), "hh-iso-b"), {});
    expect(svcA).not.toBe("hansonhub");
    expect(svcB).not.toBe("hansonhub");
    expect(svcA).not.toBe(svcB);

    expect(
      ManageTabsInputSchema.safeParse({
        profileId: "work",
        action: "close",
        tabId: "t1",
        expectedOrigin: "javascript:alert(1)",
      }).success,
    ).toBe(false);
    expect(
      parseCliArgs(["peer", "add", "Office", "--url", "https://office.tailnet.ts.net", "--token-stdin"]),
    ).toMatchObject({ command: "peer", subcommand: "add", tokenStdin: true });
    expect(() =>
      parseCliArgs(["peer", "add", "Office", "--url", "https://office.tailnet.ts.net", "--token", "12345678", "--token-stdin"]),
    ).toThrow();
    void buildAdminSessionCookie;
  });

  test("parses and executes `hansonhub peer add|list|remove` cleanly via CLI without echoing secrets", async () => {
    const parsedAdd = parseCliArgs([
      "peer",
      "add",
      "Studio PC",
      "--url",
      "https://studio-pc.tailnet.ts.net",
      "--transport",
      "tailscale",
      "--token",
      "cli_peer_secret_123456",
      "--json",
    ]);
    expect(parsedAdd).toEqual({
      command: "peer",
      subcommand: "add",
      name: "Studio PC",
      url: "https://studio-pc.tailnet.ts.net",
      transport: "tailscale",
      token: "cli_peer_secret_123456",
      json: true,
    });

    const mockFetch = (async () =>
      new Response(JSON.stringify({ ok: true, version: "0.1.0-beta.21" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch;

    const addOut: string[] = [];
    const addCode = await runCliCommand(parsedAdd, {
      homeDir,
      env: { ...process.env, HANSONHUB_KEYCHAIN_MODE: "file" },
      fetchImpl: mockFetch,
      stdout: (line) => addOut.push(line),
    });
    expect(addCode).toBe(0);
    const addJoined = addOut.join("\n");
    expect(addJoined).not.toContain("cli_peer_secret_123456");
    const addPayload = JSON.parse(addJoined) as { peer: { id: string; status: string }; tokenStored: boolean };
    expect(addPayload.tokenStored).toBe(true);
    expect(addPayload.peer.status).toBe("online");

    const listOut: string[] = [];
    const listCode = await runCliCommand(parseCliArgs(["peer", "list", "--json"]), {
      homeDir,
      env: { ...process.env, HANSONHUB_KEYCHAIN_MODE: "file" },
      fetchImpl: mockFetch,
      stdout: (line) => listOut.push(line),
    });
    expect(listCode).toBe(0);
    const listPayload = JSON.parse(listOut.join("\n")) as { peers: Array<{ id: string; name: string }> };
    expect(listPayload.peers.map((p) => p.name)).toEqual(["Studio PC"]);

    const removeOut: string[] = [];
    const removeCode = await runCliCommand(parseCliArgs(["peer", "remove", addPayload.peer.id, "--json"]), {
      homeDir,
      env: { ...process.env, HANSONHUB_KEYCHAIN_MODE: "file" },
      fetchImpl: mockFetch,
      stdout: (line) => removeOut.push(line),
    });
    expect(removeCode).toBe(0);
    expect(JSON.parse(removeOut.join("\n"))).toMatchObject({ id: addPayload.peer.id, removed: true });
  });
});

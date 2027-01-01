import { createDefaultProfileRuntimeState } from "../../../packages/contracts/src/profile-runtime-state";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { compactDecrypt } from "jose";
import { CloudSupabaseAdapter, StaleSessionError } from "../../../portal/src/adapters/cloud";
import { buildProfileSiteRows, resolvePortalFocus } from "../../../portal/src/utils/workspace";
import { LocalDaemonAdapter } from "../../../portal/src/adapters/local";
import type { TakeoverCallInput, TakeoverInputEvent } from "../../../portal/src/types";

interface MockStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
}

function createMemoryStorage(initial?: Record<string, string>): MockStorage {
  const store = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

interface MockBrowserEnv {
  sessionStorage: MockStorage;
  localStorage: MockStorage;
  replacedUrls: string[];
  location: {
    hostname: string;
    origin: string;
    pathname: string;
    search: string;
    hash: string;
    assign: (url: string) => void;
  };
}

const originalWindow = globalThis.window;
const originalFetch = globalThis.fetch;

function installMockWindow(options?: {
  hostname?: string;
  search?: string;
  hash?: string;
  sessionStorage?: Record<string, string>;
  localStorage?: Record<string, string>;
}): MockBrowserEnv {
  const sessionStorage = createMemoryStorage(options?.sessionStorage);
  const localStorage = createMemoryStorage(options?.localStorage);
  const replacedUrls: string[] = [];
  const location = {
    hostname: options?.hostname ?? "hansonhub.dev",
    origin: `https://${options?.hostname ?? "hansonhub.dev"}`,
    pathname: "/portal/",
    search: options?.search ?? "",
    hash: options?.hash ?? "",
    assign: () => undefined,
  };

  const mockWindow = {
    location,
    sessionStorage,
    localStorage,
    history: {
      replaceState: (_data: unknown, _unused: string, url?: string | URL | null) => {
        if (typeof url === "string") {
          replacedUrls.push(url);
          const parsed = new URL(url, location.origin);
          location.pathname = parsed.pathname;
          location.search = parsed.search;
          location.hash = parsed.hash;
        }
      },
    },
  };

  Object.defineProperty(globalThis, "window", {
    value: mockWindow,
    configurable: true,
    writable: true,
  });

  return { sessionStorage, localStorage, replacedUrls, location };
}

function makeSession(overrides?: {
  access_token?: string;
  refresh_token?: string;
  email?: string;
  id?: string;
}) {
  return {
    access_token: overrides?.access_token ?? "tok_active",
    refresh_token: overrides?.refresh_token ?? "rt_active",
    user: {
      id: overrides?.id ?? "usr_1",
      email: overrides?.email ?? "alice@example.com",
    },
  };
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function setMockFetch(handler: (url: string, init?: RequestInit) => Promise<Response>): void {
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    return handler(url, init);
  }) as typeof fetch;
}

function getHeader(init: RequestInit | undefined, name: string): string | null {
  if (!init?.headers) return null;
  if (init.headers instanceof Headers) return init.headers.get(name);
  if (Array.isArray(init.headers)) {
    const found = init.headers.find(([k]) => k.toLowerCase() === name.toLowerCase());
    return found ? found[1] : null;
  }
  const record = init.headers as Record<string, string>;
  const key = Object.keys(record).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? (record[key] ?? null) : null;
}

describe("CloudSupabaseAdapter", () => {
  beforeEach(() => {
    installMockWindow();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "window", {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    globalThis.fetch = originalFetch;
  });

  test("keeps session across reload on non-localhost beta dev host and preserves custom vaults", async () => {
    const envWin = installMockWindow({ hostname: "dev-mac.tailnet.ts.net" });
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    setMockFetch(async (url) => {
      if (url.endsWith("/config.json")) {
        return jsonRes({
          env: "beta",
          supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
          supabasePublishableKey: "sb_publishable_test",
          relayUrl: "https://dev-mac.tailnet.ts.net",
          portalOrigin: "https://dev-mac.tailnet.ts.net",
        });
      }
      if (url.includes("/auth/v1/token")) {
        return jsonRes({
          access_token: "tok_beta_persisted",
          refresh_token: "rt_beta_persisted",
          expires_at: futureExp,
          expires_in: 3600,
          token_type: "bearer",
          user: { id: "usr_beta", email: "hansoncreation@gmail.com" },
        });
      }
      if (url.includes("/auth/v1/user")) {
        return jsonRes({ id: "usr_beta", email: "hansoncreation@gmail.com" });
      }
      if (url.includes("/nodes?")) {
        return jsonRes([
          {
            id: "mac-studio",
            status: "online",
            last_seen_at: new Date().toISOString(),
            vault_health: {
              detected_vaults: [
                { id: "corp-vault", label: "Corp Vault", state: "ready", configured: true, custom: true },
              ],
            },
          },
        ]);
      }
      if (url.includes("/challenges")) return jsonRes({ challenges: [] });
      return jsonRes([]);
    });

    const adapter1 = new CloudSupabaseAdapter();
    await adapter1.signInWithPassword("hansoncreation@gmail.com", "correct-horse-battery");
    const savedRaw = envWin.sessionStorage.getItem("hansonhub.portal.session.qa");
    expect(savedRaw).not.toBeNull();
    const saved = JSON.parse(savedRaw!);
    expect(saved.expires_at).toBe(futureExp);
    expect(saved.token_type).toBe("bearer");

    // Simulate full page reload on the same dev Tailscale host (fresh adapter instance).
    const adapter2 = new CloudSupabaseAdapter();
    const snap = await adapter2.loadSnapshot();
    expect(snap.auth.requiresSignIn).toBe(false);
    expect(snap.auth.env).toBe("qa");
    expect(snap.account.email).toBe("hansoncreation@gmail.com");
    expect(snap.status.detectedVaults).toEqual([
      expect.objectContaining({ id: "corp-vault", label: "Corp Vault", custom: true, state: "ready" }),
    ]);
  });

  test("keeps registrations across a daemon crash and rejects incomplete refreshes", async () => {
    installMockWindow({ sessionStorage: { "hansonhub.portal.session.prod": JSON.stringify(makeSession()) } });
    let broken = "";
    let age = 0;
    setMockFetch(async url => {
      if (broken && url.includes(broken)) return jsonRes({ message: "temporarily unavailable" }, 503);
      if (url.includes("/nodes?")) return jsonRes([{ id: "desktop", status: "online",
        last_seen_at: new Date(Date.now() - age).toISOString() }]);
      if (url.includes("/node_clients?")) return jsonRes([{ node_id: "desktop", client_id: "editor" }]);
      if (url.includes("/challenges")) return jsonRes({ challenges: [], vaultStates: [{ id: "bitwarden", state: "ready" }] });
      return jsonRes([]);
    });
    const adapter = new CloudSupabaseAdapter();
    const first = await adapter.loadSnapshot();
    expect(first.nodes[0]?.status).toBe("online");
    for (broken of ["/nodes?", "/node_clients?", "/node_profiles?", "/node_policies?", "/operator_accounts?"]) {
      await expect(adapter.loadSnapshot()).rejects.toThrow("Could not refresh devices");
    }
    broken = "";
    age = 90_000;
    const offline = await new CloudSupabaseAdapter().loadSnapshot();
    expect(offline.nodes[0]).toMatchObject({ id: "desktop", status: "offline" });
    expect(offline.nodes[0]?.vaultStates).toBeUndefined();
    expect(offline.clients[0]).toMatchObject({ id: "editor", nodeId: "desktop" });
    age = 0;
    const recovered = await adapter.loadSnapshot();
    expect(recovered.nodes[0]?.status).toBe("online");
    expect(recovered.nodes[0]?.vaultStates).toEqual(first.nodes[0]?.vaultStates);
    expect(recovered.clients).toEqual(first.clients);
  });

  test("discards stale live challenges if the account changes during a refresh", async () => {
    installMockWindow({ sessionStorage: { "hansonhub.portal.session.prod": JSON.stringify(makeSession()) } });
    const adapter = new CloudSupabaseAdapter();
    setMockFetch(async url => {
      if (url.includes("/nodes?")) return jsonRes([{ id: "desktop", status: "online", last_seen_at: new Date().toISOString() }]);
      if (url.includes("/challenges")) {
        adapter.switchEnv("qa");
        return jsonRes({ challenges: [] });
      }
      return jsonRes([]);
    });
    await expect(adapter.loadSnapshot()).rejects.toMatchObject({ name: "StaleSessionError" });
  });

  test("keeps vault readiness with the owning device and ignores offline successes", async () => {
    installMockWindow({ sessionStorage: { "hansonhub.portal.session.prod": JSON.stringify(makeSession()) } });
    const node = (id: string, status: string, state: string, mappedCount: number) => ({
      id, status, last_seen_at: new Date().toISOString(),
      vault_health: { detected_vaults: [{ id: "bitwarden", state, configured: true, mappedCount }] },
    });
    setMockFetch(async url => url.includes("/nodes?") ? jsonRes([
      node("desktop", "online", "locked", 1), node("laptop", "offline", "ready", 9),
    ]) : url.includes("/challenges") ? jsonRes({ challenges: [], vaultStates: [
      { id: "bitwarden", state: "ready", email: "private" }, { id: "other", state: "ready" }, { id: "infisical", state: "invalid" },
    ] }) : jsonRes([]));
    const snapshot = await new CloudSupabaseAdapter().loadSnapshot();
    expect(snapshot.nodes[0]?.vaultStates).toEqual([{ id: "bitwarden", state: "ready" }]);
    expect(snapshot.nodes[0]?.vaults?.[0]).toMatchObject({ state: "locked", mappedCount: 1 });
    expect(snapshot.nodes[1]?.vaults).toBeUndefined();
    expect(snapshot.status.detectedVaults?.[0]).toMatchObject({ state: "locked", mappedCount: 1 });
  });

  test("normalizes presence, grant ownership and deep links against the owning machine", async () => {
    installMockWindow({
      sessionStorage: { "hansonhub.portal.session.prod": JSON.stringify(makeSession()) },
    });
    const now = Date.now();
    const current = new Date(now).toISOString();
    const expiry = new Date(now + 60_000).toISOString();
    const site = {
      profile_id: "work", node_id: "live", client_id: "chat", origin: "https://example.org",
    };
    setMockFetch(async (url) => {
      if (url.includes("/operator_accounts?")) return jsonRes([{
        hub_agent_auto_approve: true, hub_agent_auto_approve_expires_at: expiry,
      }]);
      if (url.includes("/nodes?")) return jsonRes([
        { id: "live", status: "online", last_seen_at: current },
        { id: "old", status: "online", last_seen_at: new Date(now - 46_000).toISOString() },
        { id: "down", status: "offline", last_seen_at: current },
        { id: "bad", status: "online", last_seen_at: "broken" },
      ]);
      if (url.includes("/node_profiles?")) return jsonRes([
        { node_id: "old", profile_id: "work", browser_running: true, stream_mode: "watch" },
        { node_id: "live", profile_id: "work", health_status: "authenticated", runtime_state: createDefaultProfileRuntimeState("work") },
        { node_id: "live", profile_id: "stopped", browser_running: false, stream_mode: "control" },
      ]);
      if (url.includes("/challenges")) return jsonRes({ challenges: [], watchHosts: [
        { profileId: "work", headless: false, tabCount: 4, host: "example.org" },
        { profileId: "stopped", headless: true, tabCount: 1 },
      ] });
      if (url.includes("/node_policies?")) return jsonRes([
        { ...site, id: "operator", client_id: "editor", granted_by: "operator" },
        { ...site, id: "added", granted_by: "agent" },
      ]);
      if (url.includes("status=eq.pending")) return jsonRes([
        { ...site, id: "pending", status: "pending", expires_at: expiry },
      ]);
      return jsonRes([]);
    });
    const snapshot = await new CloudSupabaseAdapter().loadSnapshot();
    expect(snapshot.nodes.map((node) => node.status)).toEqual(["online", "offline", "offline", "offline"]);
    expect(snapshot.status.connected).toBe(true);
    expect(snapshot.profiles[0]).toMatchObject({ browserRunning: false, streamMode: null });
    expect(snapshot.profiles[0]?.headless).toBeUndefined();
    expect(snapshot.profiles[1]?.runtimeState).toEqual(createDefaultProfileRuntimeState("work"));
    expect(snapshot.profiles[1]).toMatchObject({ browserRunning: true, headless: false, tabCount: 4, watchHost: "example.org" });
    expect(snapshot.profiles[2]?.headless).toBeUndefined();
    expect(resolvePortalFocus(snapshot, "profile:live::work")?.profileKey).toBe("live::work");
    expect(resolvePortalFocus(snapshot, "profile:missing::work")).toBeNull();
    expect(snapshot.profiles[2]).toMatchObject({ browserRunning: false, streamMode: null });
    expect(snapshot.hubControls).toMatchObject({ agentAutoApprove: true, agentAutoApproveExpiresAt: expiry });
    const rows = buildProfileSiteRows(snapshot.profiles[1]!, [], snapshot.policies);
    expect(rows[0]?.grantedBy).toBe("agent");
    for (const focusId of ["proposal:pending", "approval:pending"]) {
      expect(resolvePortalFocus(snapshot, focusId)).toEqual({ focusId, tab: "pending", profileKey: "live::work" });
    }
    const focusId = "site:live::work::https://example.org";
    for (const link of [focusId, "site:added"]) {
      expect(resolvePortalFocus(snapshot, link)).toEqual({ focusId, tab: "reviewed", profileKey: "live::work" });
    }
    expect(resolvePortalFocus(snapshot, "site:old::work::https://example.org")).toBeNull();
  });

  test("expired challenge responses clear on both adapters, other failures remain actionable", async () => {
    installMockWindow({ sessionStorage: { "hansonhub.portal.session.prod": JSON.stringify(makeSession()) } });
    for (const adapter of [new CloudSupabaseAdapter(), new LocalDaemonAdapter()]) {
      setMockFetch(async () => jsonRes({}, 404));
      expect(await adapter.respondChallenge("old", { decision: "approve" }, "live")).toBe("stale");
      setMockFetch(async () => jsonRes({ canceled: false }));
      expect(await adapter.respondChallenge("old", { decision: "cancel" }, "live")).toBe("stale");
      setMockFetch(async () => jsonRes({}, 400));
      await expect(adapter.respondChallenge("live", { decision: "approve" }, "live")).rejects.toThrow();
    }
  });

  test("sends one batch per pack, explicit expiry clearing and targeted revocations", async () => {
    installMockWindow({
      sessionStorage: { "hansonhub.portal.session.prod": JSON.stringify(makeSession()) },
    });
    const calls: Array<{ path: string; method?: string; body: unknown }> = [];
    setMockFetch(async (url, init) => {
      calls.push({ path: new URL(url, "http://localhost").pathname, method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : null });
      return jsonRes({});
    });
    const cloud = new CloudSupabaseAdapter();
    expect(await cloud.listPresets()).toEqual([]);
    const preset = {id:"google-apps",name:"legacy",description:"",primaryOrigin:"https://*.example.org",companionOrigins:[],defaultInteractMode:"approve" as const};
    const clientIds = ["one", "two"];
    for (const adapter of [cloud, new LocalDaemonAdapter()]) {
      await adapter.applyPreset({ preset, clientIds, profileId: "work", nodeId: "live", interactMode: "approve" });
      await adapter.setHubControls({ agentAutoApprove: false, agentAutoApproveExpiresAt: null });
      await adapter.revokePolicy("added");
    }
    expect(calls).toHaveLength(6);
    expect(calls[0]).toMatchObject({ path: "/rest/v1/rpc/upsert_node_policies_batch",
      body: { p_client_ids: clientIds, p_origins: [preset.primaryOrigin] } });
    expect(calls[1]?.body).toMatchObject({ p_agent_auto_approve: false, p_clear_agent_auto_approve_expiry: true });
    expect(calls[2]).toMatchObject({ method: "PATCH", body: { source: "cloud" } });
    expect(calls[3]).toMatchObject({ path: "/api/policies/apply-preset",
      body: { clientIds, presetId: "google-apps", companionInteractMode: "deny" } });
    expect(calls[4]).toMatchObject({ method: "PATCH", path: "/api/hub-controls",
      body: { agentAutoApprove: false, agentAutoApproveExpiresAt: null } });
    expect(calls[5]).toMatchObject({ method: "DELETE", path: "/api/policies/added" });
  });

  test("HH-33: concurrent 401s perform a single-flight refresh and retry once with the fresh token", async () => {
    const env = installMockWindow({
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(
          makeSession({ access_token: "expired_tok", refresh_token: "rt_1" })
        ),
      },
    });

    let refreshCalls = 0;
    const refreshDeferred = Promise.withResolvers<Response>();
    const retryTokens: string[] = [];

    setMockFetch(async (url, init) => {
      if (url.includes("/auth/v1/token?grant_type=refresh_token")) {
        refreshCalls += 1;
        return refreshDeferred.promise;
      }
      const auth = getHeader(init, "Authorization");
      if (auth === "Bearer expired_tok") {
        return jsonRes({ message: "JWT expired" }, 401);
      }
      if (auth === "Bearer fresh_tok") {
        retryTokens.push(auth);
        return jsonRes({ ok: true }, 200);
      }
      return jsonRes({ message: "Unexpected token" }, 500);
    });

    const adapter = new CloudSupabaseAdapter();
    const p1 = adapter.setPaused(true);
    const p2 = adapter.setPaused(false);

    // Give both calls a tick to hit 401 and coalesce on the shared refresh promise.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(refreshCalls).toBe(1);

    refreshDeferred.resolve(
      jsonRes({
        access_token: "fresh_tok",
        refresh_token: "rt_2",
        token_type: "bearer",
        expires_in: 3600,
        user: { id: "usr_1", email: "alice@example.com" },
      })
    );

    await Promise.all([p1, p2]);
    expect(refreshCalls).toBe(1);
    expect(retryTokens).toEqual(["Bearer fresh_tok", "Bearer fresh_tok"]);

    const persisted = JSON.parse(
      env.sessionStorage.getItem("hansonhub.portal.session.prod") ?? "null"
    ) as { access_token?: string; refresh_token?: string } | null;
    expect(persisted?.access_token).toBe("fresh_tok");
    expect(persisted?.refresh_token).toBe("rt_2");
  });

  test("HH-33: staggered late 401 after refresh already rotated reuses fresh token without re-submitting old refresh_token", async () => {
    const env = installMockWindow({
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(
          makeSession({ access_token: "expired_tok", refresh_token: "rt_1" })
        ),
      },
    });

    let refreshCalls = 0;
    let resolveSlowSecond401!: (res: Response) => void;
    const slowSecond401 = new Promise<Response>((resolve) => {
      resolveSlowSecond401 = resolve;
    });
    let first401Sent = false;

    setMockFetch(async (url, init) => {
      if (url.includes("/auth/v1/token?grant_type=refresh_token")) {
        refreshCalls += 1;
        return jsonRes({
          access_token: "fresh_tok",
          refresh_token: "rt_2",
          token_type: "bearer",
          expires_in: 3600,
          user: { id: "usr_1", email: "alice@example.com" },
        });
      }
      const auth = getHeader(init, "Authorization");
      if (auth === "Bearer expired_tok") {
        if (!first401Sent) {
          first401Sent = true;
          return jsonRes({ message: "JWT expired" }, 401);
        }
        return slowSecond401;
      }
      if (auth === "Bearer fresh_tok") {
        return jsonRes({ ok: true }, 200);
      }
      return jsonRes({ message: "Unexpected" }, 500);
    });

    const adapter = new CloudSupabaseAdapter();
    const p1 = adapter.setPaused(true);
    const p2 = adapter.setPaused(false);

    // Wait for p1 to refresh and finish completely so refreshPromises map is cleared.
    await p1;
    expect(refreshCalls).toBe(1);

    // Now p2's stale 401 finally returns; it must retry directly with fresh_tok, NOT call refresh again.
    resolveSlowSecond401(jsonRes({ message: "JWT expired" }, 401));
    await p2;

    expect(refreshCalls).toBe(1);
    const persisted = JSON.parse(
      env.sessionStorage.getItem("hansonhub.portal.session.prod") ?? "null"
    ) as { access_token?: string; refresh_token?: string } | null;
    expect(persisted?.access_token).toBe("fresh_tok");
    expect(persisted?.refresh_token).toBe("rt_2");
  });

  test("HH-33: retired environment 401 response throws StaleSessionError without clearing the active session", async () => {
    const prodSession = makeSession({ access_token: "prod_tok", email: "prod@example.com" });
    const qaSession = makeSession({ access_token: "qa_tok", email: "qa@example.com" });
    const env = installMockWindow({
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(prodSession),
        "hansonhub.portal.session.qa": JSON.stringify(qaSession),
      },
    });

    const prodStarted = Promise.withResolvers<void>();
    const prodRelease = Promise.withResolvers<Response>();

    setMockFetch(async (url) => {
      if (url.includes("/rest/v1/rpc/set_operator_nodes_paused")) {
        prodStarted.resolve();
        return prodRelease.promise;
      }
      return jsonRes([]);
    });

    const adapter = new CloudSupabaseAdapter();
    const inflightProd = adapter.setPaused(true);
    await prodStarted.promise;

    // Switch to QA before the prod response arrives.
    adapter.switchEnv("qa");
    prodRelease.resolve(jsonRes({ message: "Unauthorized" }, 401));

    await expect(inflightProd).rejects.toBeInstanceOf(StaleSessionError);

    // Both QA active session and retired prod stored session remain untouched.
    const storedQa = JSON.parse(
      env.sessionStorage.getItem("hansonhub.portal.session.qa") ?? "null"
    ) as { access_token?: string } | null;
    const storedProd = JSON.parse(
      env.sessionStorage.getItem("hansonhub.portal.session.prod") ?? "null"
    ) as { access_token?: string } | null;
    expect(storedQa?.access_token).toBe("qa_tok");
    expect(storedProd?.access_token).toBe("prod_tok");
  });

  test("HH-34: lost approval race throws and emits zero telemetry; winning update validates representation", async () => {
    installMockWindow({
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(makeSession()),
      },
    });

    const telemetryEvents: Array<{ event: string }> = [];
    const patchCalls: Array<{ url: string; prefer: string | null }> = [];
    let patchResponse: unknown = [];

    setMockFetch(async (url, init) => {
      if (url === "/api/t") {
        telemetryEvents.push(JSON.parse(String(init?.body ?? "{}")) as { event: string });
        return new Response(null, { status: 204 });
      }
      if (url.includes("/auth/v1/settings")) {
        return jsonRes({ external: { google: true, github: false } });
      }
      if (url.includes("/rest/v1/operator_accounts")) {
        return jsonRes([{ id: "usr_1", telemetry_enabled: true }]);
      }
      if (url.includes("/rest/v1/approval_requests") && init?.method === "PATCH") {
        patchCalls.push({ url, prefer: getHeader(init, "Prefer") });
        return jsonRes(patchResponse);
      }
      return jsonRes([]);
    });

    const adapter = new CloudSupabaseAdapter();
    await adapter.loadSnapshot();

    // Lost race: PATCH updates zero rows -> must throw and emit zero telemetry.
    patchResponse = [];
    await expect(adapter.decideApproval("apr_1", "approved")).rejects.toThrow(
      "This approval is no longer pending."
    );
    expect(patchCalls).toHaveLength(1);
    expect(patchCalls[0]?.url).toContain("status=eq.pending");
    expect(patchCalls[0]?.url).toContain("expires_at=gt.");
    expect(patchCalls[0]?.url).toContain("select=id,status");
    expect(patchCalls[0]?.prefer).toBe("return=representation");
    expect(telemetryEvents).toHaveLength(0);

    // Winning race: exact row returned -> succeeds and emits allowlisted telemetry once.
    patchResponse = [{ id: "apr_1", status: "approved" }];
    await adapter.decideApproval("apr_1", "approved");
    expect(telemetryEvents).toHaveLength(1);
    expect(telemetryEvents[0]?.event).toBe("portal_approval_decided");
  });

  test("HC-14: telemetry is suppressed when account preference is unknown or false and emits only allowlisted events", async () => {
    installMockWindow({
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(makeSession()),
      },
    });

    const telemetryEvents: Array<{ event: string }> = [];
    let accountTelemetryEnabled = false;

    setMockFetch(async (url, init) => {
      if (url === "/api/t") {
        telemetryEvents.push(JSON.parse(String(init?.body ?? "{}")) as { event: string });
        return new Response(null, { status: 204 });
      }
      if (url.includes("/auth/v1/settings")) {
        return jsonRes({ external: {} });
      }
      if (url.includes("/rest/v1/operator_accounts")) {
        return jsonRes([{ id: "usr_1", telemetry_enabled: accountTelemetryEnabled }]);
      }
      return jsonRes([]);
    });

    const adapter = new CloudSupabaseAdapter();

    // 1. Before loadSnapshot(), account preference is unknown (null) -> suppressed.
    await adapter.setPaused(true);
    expect(telemetryEvents).toHaveLength(0);

    // 2. Account preference is explicitly false -> suppressed even without browser opt-out.
    accountTelemetryEnabled = false;
    await adapter.loadSnapshot();
    await adapter.setPaused(false);
    expect(telemetryEvents).toHaveLength(0);

    // 3. Opting in updates accountTelemetryEnabled immediately and allows canonical events.
    await adapter.setTelemetryEnabled(true);
    await adapter.decideSettingProposal("sp_1", "approved");
    await adapter.joinWaitlist("cloud");
    expect(telemetryEvents.map((e) => e.event)).toEqual([
      "portal_proposal_decided",
      "site_waitlist_submitted",
    ]);

    // 4. Opting out suppresses again immediately.
    await adapter.setTelemetryEnabled(false);
    await adapter.setPaused(true);
    expect(telemetryEvents).toHaveLength(2);
  });

  test("HC-17: loadSnapshot queries unexpired pending items separately from reviewed rows", async () => {
    installMockWindow({
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(makeSession()),
      },
    });

    const requestedUrls: string[] = [];
    const futureIso = new Date(Date.now() + 60_000).toISOString();

    setMockFetch(async (url) => {
      requestedUrls.push(url);
      if (url.includes("/rest/v1/approval_requests") && url.includes("status=eq.pending")) {
        return jsonRes([
          {
            id: "apr_pending",
            node_id: "node_1",
            client_id: "cli_1",
            profile_id: "work",
            origin: "https://example.com",
            action_type: "click",
            target_summary: "Submit",
            status: "pending",
            expires_at: futureIso,
          },
        ]);
      }
      if (url.includes("/rest/v1/approval_requests") && url.includes("status=neq.pending")) {
        return jsonRes(
          Array.from({ length: 50 }, (_, idx) => ({
            id: `apr_done_${idx}`,
            node_id: "node_1",
            client_id: "cli_1",
            profile_id: "work",
            origin: "https://example.com",
            action_type: "click",
            target_summary: "Old",
            status: "approved",
            expires_at: futureIso,
          }))
        );
      }
      if (url.includes("/rest/v1/policy_change_requests") && url.includes("status=eq.pending")) {
        return jsonRes([
          {
            id: "prop_pending",
            node_id: "node_1",
            client_id: "cli_1",
            profile_id: "work",
            origin: "https://example.com",
            action_category: "submit",
            requested_tier: "auto",
            reason: "Needed",
            status: "pending",
            expires_at: futureIso,
          },
        ]);
      }
      if (url.includes("/rest/v1/setting_change_requests") && url.includes("status=eq.pending")) {
        return jsonRes([
          {
            id: "set_pending",
            node_id: "node_1",
            client_id: "cli_1",
            setting: "keepAwake",
            profile_id: null,
            requested_value: true,
            reason: "Long job",
            status: "pending",
            expires_at: futureIso,
          },
        ]);
      }
      if (url.includes("/rest/v1/operator_accounts")) {
        return jsonRes([{ id: "usr_1", telemetry_enabled: false }]);
      }
      return jsonRes([]);
    });

    const adapter = new CloudSupabaseAdapter();
    const snapshot = await adapter.loadSnapshot();

    const pendingApprovalUrl = requestedUrls.find(
      (u) => u.includes("/rest/v1/approval_requests") && u.includes("status=eq.pending")
    );
    const pendingProposalUrl = requestedUrls.find(
      (u) => u.includes("/rest/v1/policy_change_requests") && u.includes("status=eq.pending")
    );
    const pendingSettingUrl = requestedUrls.find(
      (u) => u.includes("/rest/v1/setting_change_requests") && u.includes("status=eq.pending")
    );

    expect(pendingApprovalUrl).toContain("expires_at=gt.");
    expect(pendingApprovalUrl).toContain("limit=50");
    expect(pendingProposalUrl).toContain("expires_at=gt.");
    expect(pendingProposalUrl).toContain("limit=50");
    expect(pendingSettingUrl).toContain("expires_at=gt.");
    expect(pendingSettingUrl).toContain("limit=50");

    // Pending approval is preserved behind 50 newer reviewed approvals.
    expect(snapshot.approvals.some((a) => a.id === "apr_pending")).toBe(true);
    expect(snapshot.proposals.some((p) => p.id === "prop_pending")).toBe(true);
    expect(snapshot.settingProposals.some((sp) => sp.id === "set_pending")).toBe(true);
  });

  test("HC-18: ?switch=1 and ?account=other@example.com clear mismatched sessions and strip query params", async () => {
    // Case 1: ?switch=1 clears active session
    const switchEnv = installMockWindow({
      search: "?switch=1",
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(makeSession({ email: "alice@example.com" })),
      },
    });
    setMockFetch(async () => jsonRes({ external: {} }));

    const switchAdapter = new CloudSupabaseAdapter();
    expect(switchEnv.sessionStorage.getItem("hansonhub.portal.session.prod")).toBeNull();
    expect(switchEnv.location.search).toBe("");
    const switchSnap = await switchAdapter.loadSnapshot();
    expect(switchSnap.auth.requiresSignIn).toBe(true);

    // Case 2: ?account=other@example.com clears mismatched session and exposes prefillEmail
    const mismatchEnv = installMockWindow({
      search: "?account=other%40example.com",
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(makeSession({ email: "alice@example.com" })),
      },
    });
    const mismatchAdapter = new CloudSupabaseAdapter();
    expect(mismatchEnv.sessionStorage.getItem("hansonhub.portal.session.prod")).toBeNull();
    expect(mismatchAdapter.getPrefillEmail()).toBe("other@example.com");
    expect(mismatchEnv.location.search).toBe("");
    const mismatchSnap = await mismatchAdapter.loadSnapshot();
    expect(mismatchSnap.auth.requiresSignIn).toBe(true);
    expect(mismatchSnap.auth.prefillEmail).toBe("other@example.com");

    // Case 3: ?account matching current email (case-insensitive) keeps session and strips param
    const matchEnv = installMockWindow({
      search: "?account=ALICE%40example.com",
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(makeSession({ email: "alice@example.com" })),
      },
    });
    const matchAdapter = new CloudSupabaseAdapter();
    expect(matchEnv.sessionStorage.getItem("hansonhub.portal.session.prod")).not.toBeNull();
    expect(matchAdapter.getPrefillEmail()).toBeNull();
    expect(matchEnv.location.search).toBe("");
  });

  test("HH-35: LocalDaemonAdapter.updatePolicyTier uses PATCH when existingPolicyId is present and falls back on 404", async () => {
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    let patchStatus = 200;

    setMockFetch(async (url, init) => {
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
      });
      if (init?.method === "PATCH") {
        return jsonRes(patchStatus === 200 ? { policy: {} } : { error: { message: "Not found" } }, patchStatus);
      }
      return jsonRes({ policy: {} }, 201);
    });

    const local = new LocalDaemonAdapter();
    await local.updatePolicyTier({
      clientId: "cli_1",
      profileId: "work",
      origin: "https://example.com",
      interactMode: "allow",
      existingPolicyId: "pol_42",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      url: "/api/policies/pol_42",
      method: "PATCH",
      body: { interactMode: "allow", readAllowed: true },
    });

    // Fallback to POST /api/policies when PATCH returns 404.
    calls.length = 0;
    patchStatus = 404;
    await local.updatePolicyTier({
      clientId: "cli_1",
      profileId: "work",
      origin: "https://example.com",
      interactMode: "deny",
      existingPolicyId: "pol_missing",
    });

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "PATCH /api/policies/pol_missing",
      "POST /api/policies",
    ]);
    expect(calls[1]?.body).toEqual({
      clientId: "cli_1",
      profileId: "work",
      origin: "https://example.com",
      readAllowed: false,
      interactMode: "deny",
    });
  });

  test("both adapters preserve recovery conflicts and send the viewer ownership with Resume", async () => {
    installMockWindow({ sessionStorage: { "hansonhub.portal.session.prod": JSON.stringify(makeSession()) } });
    const code = "PENDING_RECOVERY_REQUIRES_CONFIRM";
    const details = { reasonCode: code, pending: crypto.randomUUID(), origin: "https://example.org", paused: true };
    const fields = { pending: details.pending, origin: details.origin, lockId: "owned", sessionId: "viewer" };
    for (const adapter of [new LocalDaemonAdapter(), new CloudSupabaseAdapter()]) {
      setMockFetch(async () => jsonRes({ error: { code, message: "Review", details } }, 409));
      await expect(adapter.takeover("work", "release_control", { nodeId: "node-1" }))
        .rejects.toMatchObject({ status: 409, code, details });
      setMockFetch(async (_, init) => {
        const body = JSON.parse(String(init?.body));
        expect(body.payload ?? body).toEqual(fields);
        return jsonRes({ ok: true });
      });
      await adapter.takeover("work", "resume", { ...fields, nodeId: "node-1" });
    }
  });

  test("local and cloud vault requests preserve the selected account and both owner tokens only", async () => {
    installMockWindow({ sessionStorage: { "hansonhub.portal.session.prod": JSON.stringify(makeSession()) } });
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    setMockFetch(async (url, init) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return jsonRes({ ok: true });
    });
    const local = new LocalDaemonAdapter();
    const cloud = new CloudSupabaseAdapter();
    const owner = { lockId: "active-lock", sessionId: "viewer", origin: "https://example.org" };
    for (const [action, payload] of [
      ["list_vault_accounts", owner],
      ["reveal_vault_secret", { ...owner, accountId: "second", publicKeyJwk: { kty: "RSA", n: "public", e: "AQAB" } }],
      ["autofill", { ...owner, accountId: "second", fillMode: "totp" }],
    ] as const) {
      const input = { ...payload, nodeId: "node-1", force: true, event: { type: "type", text: "ignored" } } as TakeoverCallInput;
      await local.takeover("work", action, input);
      expect(calls.at(-1)).toEqual({
        url: "/api/profiles/work/" + (action === "autofill" ? action : "takeover/" + action),
        body: payload,
      });
      await cloud.takeover("work", action, input);
      expect(calls.at(-1)?.url).toEndWith("/nodes/node-1/takeover");
      expect(calls.at(-1)?.body).toEqual({ profileId: "work", action, payload });
    }
  });

  test("HH-54: hosted takeover type/paste input seals with RSA-OAEP and fails closed when no public key is available", async () => {
    installMockWindow({
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(makeSession()),
      },
    });
    const secret = "S3cr3t!TakeoverPassword";
    const relayCalls: Array<{ url: string; rawBody: string }> = [];
    const pair = await crypto.subtle.generateKey(
      {
        name: "RSA-OAEP",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["encrypt", "decrypt"],
    );
    const pubJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const spkiDer = await crypto.subtle.exportKey("spki", pair.publicKey);
    const spkiB64 = Buffer.from(spkiDer).toString("base64");
    const pubPem = `-----BEGIN PUBLIC KEY-----\n${spkiB64}\n-----END PUBLIC KEY-----`;

    let nextResponse: unknown = { ok: true, profileId: "work" };
    setMockFetch(async (url, init) => {
      relayCalls.push({ url, rawBody: String(init?.body ?? "") });
      return jsonRes(nextResponse);
    });

    const adapter = new CloudSupabaseAdapter();

    // 1. Fail closed when session has no public key — ZERO outbound Relay call made.
    await expect(
      adapter.takeover("work", "input", {
        nodeId: "node-1",
        event: { type: "type", text: secret },
      }),
    ).rejects.toMatchObject({ code: "E2EE_UNAVAILABLE" });
    expect(relayCalls).toHaveLength(0);

    // 2. Start advertises ephemeral RSA-OAEP JWK + lockId -> type & paste seal as compact JWE.
    nextResponse = {
      profileId: "work",
      paused: true,
      e2eePublicKey: { kty: pubJwk.kty, n: pubJwk.n, e: pubJwk.e, kid: "kid-test-1" },
      lockId: "lock-abc",
    };
    await adapter.takeover("work", "start", { nodeId: "node-1", origin: "https://example.com" });

    nextResponse = { ok: true, profileId: "work" };
    await adapter.takeover("work", "input", {
      nodeId: "node-1",
      event: { type: "type", text: secret },
    });
    const jweCall = relayCalls.at(-1)!;
    expect(jweCall.rawBody).not.toContain(secret);
    const jweParsed = JSON.parse(jweCall.rawBody) as {
      payload: { type: string; sealedCiphertext: string };
    };
    expect(jweParsed.payload.type).toBe("sealed_input");
    const decrypted = await compactDecrypt(jweParsed.payload.sealedCiphertext, pair.privateKey, {
      keyManagementAlgorithms: ["RSA-OAEP-256"],
      contentEncryptionAlgorithms: ["A256GCM"],
    });
    expect(decrypted.protectedHeader.typ).toBe("hansonhub-takeover-input-v1");
    expect(decrypted.protectedHeader.kid).toBe("kid-test-1");
    expect(JSON.parse(new TextDecoder().decode(decrypted.plaintext))).toMatchObject({
      payload: secret,
      profileId: "work",
      sessionId: "lock-abc",
    });

    // 3. Paste event also seals and never leaks plaintext.
    await adapter.takeover("work", "input", {
      nodeId: "node-1",
      event: { type: "paste", text: secret } as unknown as TakeoverInputEvent,
    });
    expect(relayCalls.at(-1)!.rawBody).not.toContain(secret);
    expect(JSON.parse(relayCalls.at(-1)!.rawBody).payload.type).toBe("sealed_input");

    const reply = { type: "resolve_dialog", dialogId: "dlg_1", action: "accept", promptText: secret } as const;
    await adapter.takeover("work", "input", { nodeId: "node-1", event: reply });
    const dialogBody = relayCalls.at(-1)!.rawBody;
    expect(dialogBody).not.toContain(secret);
    const dialog = await compactDecrypt(JSON.parse(dialogBody).payload.sealedCiphertext, pair.privateKey);
    expect(JSON.parse(new TextDecoder().decode(dialog.plaintext)).payload).toBe(JSON.stringify(reply));

    // 4. Pointer, navigation key, and frame ifNoneMatch continue to work cleanly.
    await adapter.takeover("work", "input", {
      nodeId: "node-1",
      event: { type: "click", x: 10, y: 20, button: "left", clickCount: 1 },
    });
    expect(JSON.parse(relayCalls.at(-1)!.rawBody).payload).toMatchObject({ type: "click", x: 10, y: 20 });
    await adapter.takeover("work", "input", {
      nodeId: "node-1",
      event: { type: "key", key: "Enter", code: "Enter", modifiers: 0 },
    });
    expect(JSON.parse(relayCalls.at(-1)!.rawBody).payload).toMatchObject({ type: "key", key: "Enter" });
    await adapter.takeover("work", "frame", {
      nodeId: "node-1",
      ifNoneMatch: "hash-v1",
    } as TakeoverCallInput);
    expect(JSON.parse(relayCalls.at(-1)!.rawBody).payload).toEqual({ ifNoneMatch: "hash-v1" });

    // 5. Stop clears cached JWK so subsequent type fails closed again.
    await adapter.takeover("work", "stop", { nodeId: "node-1" });
    const countBefore = relayCalls.length;
    await expect(
      adapter.takeover("work", "input", {
        nodeId: "node-1",
        event: { type: "type", text: secret },
      }),
    ).rejects.toMatchObject({ code: "E2EE_UNAVAILABLE" });
    expect(relayCalls).toHaveLength(countBefore);

    // 6. SPKI PEM advertised on frame response seals via WebCrypto RSA-OAEP without leaking plaintext.
    nextResponse = { profileId: "work", publicKeyPem: pubPem };
    await adapter.takeover("work", "frame", { nodeId: "node-1" });
    nextResponse = { ok: true, profileId: "work" };
    await adapter.takeover("work", "input", {
      nodeId: "node-1",
      event: { type: "type", text: secret },
    });
    const pemCall = relayCalls.at(-1)!;
    expect(pemCall.rawBody).not.toContain(secret);
    const pemParsed = JSON.parse(pemCall.rawBody) as {
      payload: { type: string; sealedCiphertext: string };
    };
    expect(pemParsed.payload.type).toBe("sealed_input");
    const cipherBytes = Uint8Array.from(
      atob(pemParsed.payload.sealedCiphertext.replace(/-/g, "+").replace(/_/g, "/")),
      (c) => c.charCodeAt(0),
    );
    const plainBuf = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, pair.privateKey, cipherBytes);
    expect(new TextDecoder().decode(plainBuf)).toBe(secret);
  });

  test("flags an unavailable live feed, recovers with exact-node metadata and uses same-origin dev relay URLs", async () => {
    const devHost = "mac.tail1234.ts.net";
    const devOrigin = `https://${devHost}`;
    installMockWindow({
      hostname: devHost,
      sessionStorage: {
        "hansonhub.portal.session.qa": JSON.stringify(makeSession({ access_token: "qa_tok" })),
        "hansonhub.portal.session.prod": JSON.stringify(makeSession({ access_token: "prod_tok" })),
      },
    });
    const now = new Date().toISOString();
    const challengeUrls: string[] = [];
    let configEnv: "beta" | "prod" = "beta";
    let challengeStatus = 503;

    setMockFetch(async (url) => {
      if (url === "/config.json") {
        return jsonRes({
          env: configEnv,
          supabaseUrl:
            configEnv === "prod"
              ? "https://apunsfabsndizoedcbuv.supabase.co"
              : "https://mlsvewqfkhqfktwiaebn.supabase.co",
          supabasePublishableKey: "sb_publishable_test",
          relayUrl: devOrigin,
          portalOrigin: devOrigin,
        });
      }
      if (url.includes("/nodes?")) {
        return jsonRes([{ id: "node-offline-ws", status: "online", last_seen_at: now }]);
      }
      if (url.includes("/challenges")) {
        challengeUrls.push(url);
        if (challengeStatus === 200) return jsonRes({
          challenges: [{ id: "c", kind: "otp", nodeId: "other-node" }],
          loginService: "missing", issues: [{ id: "bitwarden", reason: "locked" }, { id: "other", reason: "secret" }],
          watchHosts: [{ profileId: "work", host: "example.com" }],
        });
        if (challengeStatus === 0) throw new TypeError("Network unavailable");
        if (challengeStatus === 201) return jsonRes({}, 201);
        return jsonRes({ error: "UNAVAILABLE" }, challengeStatus);
      }
      return jsonRes([]);
    });

    const adapter = new CloudSupabaseAdapter();
    const betaSnap = await adapter.loadSnapshot();
    expect(challengeUrls).toEqual([`${devOrigin}/_dev-relay/beta/nodes/node-offline-ws/challenges`]);
    expect(betaSnap.challenges).toEqual([]);
    expect(betaSnap.status.notificationSyncWarning).toBe("Live alerts temporarily unavailable — retrying.");
    challengeStatus = 200;
    const recovered = await adapter.loadSnapshot();
    expect(recovered.status.notificationSyncWarning).toBeNull();
    expect(recovered.challenges?.[0]?.nodeId).toBe("node-offline-ws");
    expect(recovered.nodes[0]).toMatchObject({ loginService: "missing", issues: [{ id: "bitwarden", reason: "locked" }] });

    for (const failure of [502, 504, 0, 201]) {
      challengeStatus = failure;
      expect((await adapter.loadSnapshot()).status.notificationSyncWarning).toBe("Live alerts temporarily unavailable — retrying.");
      challengeStatus = 200;
      expect((await adapter.loadSnapshot()).status.notificationSyncWarning).toBeNull();
    }

    // Even when runtimeConfig is beta, cfg("prod") routes to the same-origin prod dev proxy path.
    const cfgFn = (adapter as unknown as { cfg: (env?: "prod" | "qa") => { relayUrl: string } }).cfg.bind(adapter);
    expect(cfgFn("prod").relayUrl).toBe(`${devOrigin}/_dev-relay/prod`);
    expect(cfgFn("qa").relayUrl).toBe(`${devOrigin}/_dev-relay/beta`);

    // On a prod dev preview returning 500 on /challenges, flag the notification sync warning.
    configEnv = "prod";
    adapter.switchEnv("prod");
    challengeStatus = 500;
    const prodSnap = await adapter.loadSnapshot();
    expect(challengeUrls.at(-1)).toBe(`${devOrigin}/_dev-relay/prod/nodes/node-offline-ws/challenges`);
    expect(prodSnap.challenges).toEqual([]);
    expect(prodSnap.status.notificationSyncWarning).toBe("Live alerts temporarily unavailable — retrying.");
  });

  test("excludes orphaned policies, approvals, proposals, and domains belonging to revoked nodes", async () => {
    installMockWindow({
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(makeSession({ access_token: "prod_tok" })),
      },
    });
    const now = new Date().toISOString();
    const future = new Date(Date.now() + 60_000).toISOString();
    setMockFetch(async (url) => {
      if (url.includes("/nodes?")) {
        return jsonRes([
          { id: "node-live", name: "Mac", status: "online", last_seen_at: now },
          { id: "node-revoked", name: "Old PC", status: "revoked", last_seen_at: now },
        ]);
      }
      if (url.includes("/node_policies?")) {
        return jsonRes([
          { id: "pol-live", node_id: "node-live", client_id: "c1", profile_id: "p1", origin: "https://example.com", interact_mode: "allow" },
          { id: "pol-orphan", node_id: "node-revoked", client_id: "c2", profile_id: "p2", origin: "https://old.example.com", interact_mode: "allow" },
        ]);
      }
      if (url.includes("/approval_requests?") && url.includes("status=eq.pending")) {
        return jsonRes([
          { id: "ap-live", node_id: "node-live", client_id: "c1", profile_id: "p1", origin: "https://example.com", action_type: "click", target_summary: "OK", status: "pending", expires_at: future },
          { id: "ap-orphan", node_id: "node-revoked", client_id: "c2", profile_id: "p2", origin: "https://old.example.com", action_type: "click", target_summary: "Old", status: "pending", expires_at: future },
        ]);
      }
      if (url.includes("/challenges")) return jsonRes({ challenges: [] });
      return jsonRes([]);
    });

    const adapter = new CloudSupabaseAdapter();
    const snap = await adapter.loadSnapshot();
    expect(snap.nodes.map((n) => n.id)).toEqual(["node-live"]);
    expect(snap.policies.map((p) => p.id)).toEqual(["pol-live"]);
    expect(snap.approvals.map((a) => a.id)).toEqual(["ap-live"]);
  });

  test("backs off /api/billing/subscription after a 503 response even across forced refreshes", async () => {
    installMockWindow({
      sessionStorage: {
        "hansonhub.portal.session.prod": JSON.stringify(makeSession({ access_token: "prod_tok" })),
      },
    });
    let billingFetches = 0;
    setMockFetch(async (url) => {
      if (url.includes("/api/billing/subscription")) {
        billingFetches += 1;
        return jsonRes({ error: "Unavailable" }, 503);
      }
      return jsonRes([]);
    });

    const adapter = new CloudSupabaseAdapter();
    await adapter.loadSnapshot({ force: true });
    await adapter.loadSnapshot({ force: true });
    await adapter.loadSnapshot({ force: true });
    expect(billingFetches).toBe(1);
  });
});

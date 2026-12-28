import { describe, expect, test } from "bun:test";
import { buildPaginatedCloudSnapshots } from "../../../src/cloud/sanitizer";
import { CloudSyncCoordinator } from "../../../src/cloud/coordinator";
import {
  evaluatePolicyCascade,
  trackCliEvent,
  type IBrowserRuntime,
  type PolicyCascadeRule,
} from "../../../src/contracts/index";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";
import { IdleRssWatchdog, type IdleRssDiagnostic } from "../../../src/server/watchdog";

describe("5-level deny-wins policy cascade, proposals, HH-31 sync, watchdog, and telemetry", () => {
  test("locked parent block overrides narrower child auto rule across all 5 levels", () => {
    const rules: PolicyCascadeRule[] = [
      {
        id: "r_global",
        scopeLevel: "global_org",
        nodeId: null,
        profileId: null,
        origin: null,
        actionCategory: "submit",
        tier: "block",
        locked: true,
        note: "Org hard-blocks submit",
        updatedAt: "2026-12-13T10:00:00.000Z",
        revokedAt: null,
      },
      {
        id: "r_origin",
        scopeLevel: "origin",
        nodeId: null,
        profileId: "work",
        origin: "https://linear.app",
        actionCategory: "submit",
        tier: "auto",
        locked: false,
        note: "Attempt to allow submit on linear",
        updatedAt: "2026-12-13T10:05:00.000Z",
        revokedAt: null,
      },
    ];

    const res = evaluatePolicyCascade(rules, {
      nodeId: "kobby-pc",
      profileId: "work",
      origin: "https://linear.app",
      actionCategory: "submit",
    });

    expect(res.tier).toBe("block");
    expect(res.lockedByRuleId).toBe("r_global");
    expect(res.lockedByLevel).toBe("global_org");
  });

  test("unlocked parent ask can be refined by narrower origin auto rule", () => {
    const rules: PolicyCascadeRule[] = [
      {
        id: "r_global",
        scopeLevel: "global_org",
        nodeId: null,
        profileId: null,
        origin: null,
        actionCategory: "click",
        tier: "ask",
        locked: false,
        note: null,
        updatedAt: "2026-12-13T10:00:00.000Z",
        revokedAt: null,
      },
      {
        id: "r_origin",
        scopeLevel: "origin",
        nodeId: null,
        profileId: "work",
        origin: "https://labs.google",
        actionCategory: "click",
        tier: "auto",
        locked: false,
        note: null,
        updatedAt: "2026-12-13T10:05:00.000Z",
        revokedAt: null,
      },
    ];

    const res = evaluatePolicyCascade(rules, {
      profileId: "work",
      origin: "https://labs.google",
      actionCategory: "click",
    });

    expect(res.tier).toBe("auto");
    expect(res.effectiveLevel).toBe("origin");
    expect(res.lockedByRuleId).toBeNull();
  });

  test("SqliteStateStore + PolicyEvaluator enforce locked cascade blocks and out-of-band proposals", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/work",
      });
      const { client } = store.createClient("Claude");
      const evaluator = new PolicyEvaluator(store);
      // Strict Mode (site opt-in) restores default-deny; the opt-out default would allow unlisted sites.
      const { revision, controls } = store.controls.read();
      store.controls.save(revision, { ...controls, hub: { ...controls.hub, strictMode: true } });

      // Agent submits pending policy change request: origin MUST stay denied before human approval.
      const proposal = store.createPolicyChangeRequest({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://linear.app",
        requestedTier: "ask",
        reason: "User asked to inspect Linear issues",
      });
      expect(proposal.status).toBe("pending");
      expect(evaluator.evaluateNavigation(client.id, profile.id, "https://linear.app").allowed).toBe(
        false
      );

      // Out-of-band human approval grants access cleanly.
      const approved = store.decidePolicyChangeRequest(proposal.id, "approved");
      expect(approved.status).toBe("approved");
      expect(evaluator.evaluateNavigation(client.id, profile.id, "https://linear.app").allowed).toBe(
        true
      );

      // Locked global cascade block overrides even an active explicit origin grant.
      store.upsertPolicyCascadeRule({
        scopeLevel: "global_org",
        origin: "https://linear.app",
        actionCategory: "read",
        tier: "block",
        locked: true,
      });
      const blockedDecision = evaluator.evaluateNavigation(
        client.id,
        profile.id,
        "https://linear.app"
      );
      expect(blockedDecision.allowed).toBe(false);
      expect(blockedDecision.reasonCode).toBe("CASCADE_BLOCKED");
    } finally {
      store.close();
    }
  });

  test("HH-31 paginated snapshot builder preserves every row past 100/500/200 prefix limits", () => {
    const profiles = Array.from({ length: 135 }, (_, i) => ({
      profileId: `prof-${i}`,
      displayName: `Profile ${i}`,
    }));
    const policies = Array.from({ length: 540 }, (_, i) => ({
      id: `pol_${i}`,
      clientId: "cli_1",
      profileId: "prof-0",
      origin: `https://site-${i}.example`,
      readAllowed: true,
      interactMode: "approve" as const,
    }));

    const pages = buildPaginatedCloudSnapshots({
      nodeId: "node_1",
      nodeName: "Test Node",
      platform: "linux",
      daemonVersion: "0.1.0-beta.2",
      profiles,
      policies,
      approvals: [],
      auditEvents: [],
    });

    expect(pages.length).toBe(2);
    const totalProfiles = pages.reduce((sum, p) => sum + p.profiles.length, 0);
    const totalPolicies = pages.reduce((sum, p) => sum + p.policies.length, 0);
    expect(totalProfiles).toBe(135);
    expect(totalPolicies).toBe(540);
    expect(pages[1]?.profiles.at(-1)?.profileId).toBe("prof-134");
    expect(pages[1]?.policies.at(-1)?.id).toBe("pol_539");
  });

  test("CloudSyncCoordinator triggers sliding-window pairing-secret rotation when <7 days remain", async () => {
    const store = new SqliteStateStore(":memory:");
    const oldSecret = `hsn_node_${"a".repeat(64)}`;
    const newSecret = `hsn_node_${"b".repeat(64)}`;
    let rotatedCaptured: string | null = null;
    const ops: string[] = [];

    const stubBrowser = {
      listActiveProfileIds: async () => [],
      listBlockedOrigins: () => [],
    } as unknown as IBrowserRuntime;

    const soonExpiry = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();

    const coordinator = new CloudSyncCoordinator({
      config: {
        environment: "qa",
        supabaseUrl: "https://example.supabase.co",
        supabaseAnonKey: "sb_publishable_test_key_1234567890",
        nodeId: "node_1",
      },
      accessToken: oldSecret,
      store,
      browser: stubBrowser,
      daemonVersion: "0.1.0-beta.2",
      runImmediately: false,
      onSecretRotated: (secret) => {
        rotatedCaptured = secret;
      },
      fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { p_operation?: string };
        const op = body.p_operation ?? "";
        ops.push(op);
        if (op === "GET/operator_accounts") {
          return new Response(
            JSON.stringify([{ nodes_paused: false, pairing_token_expires_at: soonExpiry }]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (op === "POST/rotate_pairing_secret") {
          return new Response(
            JSON.stringify({
              rotated: true,
              relay_secret: newSecret,
              pairing_token_expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (op === "PATCH/nodes") {
          return new Response(JSON.stringify([{ id: "node_1", status: "online" }]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch,
    });

    try {
      const result = await coordinator.syncOnce();
      expect(result.synced).toBe(true);
      expect(ops).toContain("POST/rotate_pairing_secret");
      expect(rotatedCaptured === newSecret).toBe(true);
    } finally {
      store.close();
    }
  });

  test("IdleRssWatchdog samples full memory once, only when idle at the threshold", async () => {
    let busy = true;
    const thresholdBytes = 250 * 1024 * 1024;
    let currentRss = thresholdBytes;
    let memoryReads = 0;
    const usage = {
      rss: thresholdBytes + 120,
      heapTotal: 64 * 1024 * 1024,
      heapUsed: 32 * 1024 * 1024,
      external: 8 * 1024 * 1024,
      arrayBuffers: 2 * 1024 * 1024,
    };
    const events: Array<{ rssBytes: number; diagnostic: IdleRssDiagnostic }> = [];
    const watchdog = new IdleRssWatchdog({
      thresholdBytes,
      getRssBytes: () => currentRss,
      getMemoryUsage: () => {
        memoryReads++;
        return { ...usage, unwanted: "this field must never be retained" };
      },
      isIdle: () => !busy,
      onTrigger: (rssBytes, diagnostic) => {
        events.push({ rssBytes, diagnostic });
      },
    });

    expect(await watchdog.checkOnce()).toBe(false);
    busy = false;
    currentRss--;
    expect(await watchdog.checkOnce()).toBe(false);
    expect(memoryReads).toBe(0);
    expect(events).toEqual([]);

    currentRss++;
    expect(await watchdog.checkOnce()).toBe(true);
    expect(await watchdog.checkOnce()).toBe(false);
    expect(memoryReads).toBe(1);
    expect(events).toEqual([{ rssBytes: thresholdBytes, diagnostic: { thresholdBytes, memoryUsage: usage } }]);
  });

  test("IdleRssWatchdog recovers even if full memory sampling fails", async () => {
    const thresholdBytes = 250 * 1024 * 1024;
    const events: IdleRssDiagnostic[] = [];
    const watchdog = new IdleRssWatchdog({
      thresholdBytes,
      getRssBytes: () => thresholdBytes + 1,
      getMemoryUsage: () => { throw new Error("sampling failed"); },
      isIdle: () => true,
      onTrigger: (_rss, diagnostic) => { events.push(diagnostic); },
    });

    expect(await watchdog.checkOnce()).toBe(true);
    expect(events).toEqual([{ thresholdBytes, memoryUsage: null }]);
  });

  test("trackCliEvent makes zero calls in Guest Mode or opt-out and scrubs forbidden fields", async () => {
    let calls = 0;
    let payload: Record<string, unknown> | null = null;

    const guestSent = await trackCliEvent(
      "cli_doctor_run",
      { ok: true },
      {
        isPaired: false,
        telemetryEnabled: true,
        apiKey: "phc_test",
        fetchImpl: async () => {
          calls += 1;
          return new Response("ok");
        },
      }
    );
    expect(guestSent).toBe(false);
    expect(calls).toBe(0);

    const optOutSent = await trackCliEvent(
      "cli_doctor_run",
      { ok: true },
      {
        isPaired: true,
        telemetryEnabled: true,
        env: { DO_NOT_TRACK: "1" },
        apiKey: "phc_test",
        fetchImpl: async () => {
          calls += 1;
          return new Response("ok");
        },
      }
    );
    expect(optOutSent).toBe(false);
    expect(calls).toBe(0);

    const pairedSent = await trackCliEvent(
      "cli_doctor_run",
      { ok: true, origin: "https://chase.com", email: "a@b.com", version: "0.1.0" },
      {
        isPaired: true,
        telemetryEnabled: true,
        env: {},
        apiKey: "phc_test",
        fetchImpl: async (_url, init) => {
          calls += 1;
          payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return new Response("ok");
        },
      }
    );
    expect(pairedSent).toBe(true);
    expect(calls).toBe(1);
    const props = (payload as unknown as { properties: Record<string, unknown> }).properties;
    expect(props.surface).toBe("cli");
    expect(props.ok).toBe(true);
    expect(props.$ip).toBeNull();
    expect(props.origin).toBeUndefined();
    expect(props.email).toBeUndefined();
  });
});

test("default watchdog tolerates stable warm RSS, recovers on continued idle growth", async () => {
  let now = 300_000;
  let rss = 310 * 1024 * 1024;
  let collections = 0;
  const watchdog = new IdleRssWatchdog({
    now: () => now, getLastActivityAt: () => 0, getRssBytes: () => rss,
    isIdle: () => true, runIdleGc: () => { collections++; }, onTrigger: () => {},
  });
  for (let i = 0; i < 20; i++, now += 30_000) expect(await watchdog.checkOnce()).toBe(false);
  expect(collections).toBe(2);
  rss += 40 * 1024 * 1024;
  expect(await watchdog.checkOnce()).toBe(true);
});

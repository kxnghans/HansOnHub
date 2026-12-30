import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SqliteStateStore } from "../../src/core/store";
import { createAdminApiHandler } from "../../src/server/admin-api";
import { FakeBrowserRuntime, FakeStateStore } from "./server/fakes";
import { buildCloudAuditPagePath, mapCloudAuditRow } from "../../portal/src/adapters/cloud";
import { formatCompactCount } from "../../portal/src/utils/workspace";
import { isChunkLoadError } from "../../portal/src/router";

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-audit-page-"));
  return path.join(dir, "hansonhub.db");
}

describe("SQLite keyset audit pagination (O(log N) cursor + decision pushdown)", () => {
  test("pages cleanly past 100 rows with zero duplicates, zero skips, and equal-timestamp tie-breaking", () => {
    const dbPath = makeTempDbPath();
    const store = new SqliteStateStore(dbPath);
    try {
      const db = (store as unknown as { db: import("bun:sqlite").Database }).db;
      const insert = db.query(
        `INSERT INTO audit_logs (id, ts, client_id, profile_id, action, origin, decision, reason_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );

      // Insert 165 rows including intentional same-millisecond timestamp ties and mixed decisions.
      const baseMs = Date.parse("2026-12-30T10:00:00.000Z");
      for (let i = 0; i < 165; i++) {
        // Every group of 3 rows shares the exact same timestamp to test (ts, id) keyset tie-breaking.
        const ts = new Date(baseMs + Math.floor(i / 3) * 1000).toISOString();
        const id = `aud_${String(i).padStart(4, "0")}`;
        const decision =
          i % 7 === 0 ? "deny" : i % 11 === 0 ? "pending_approval" : i % 13 === 0 ? "error" : "allow";
        insert.run(id, ts, "cli_1", "default", "mcp.read_page", "https://example.com", decision, "OK");
      }

      // First 100 rows match snapshot order identically.
      const snapshot = store.listAudit(100);
      expect(snapshot).toHaveLength(100);

      // Seed keyset cursor from the tail of the 100-row snapshot and drain remaining pages of 30.
      const collected = [...snapshot];
      let cursor = { ts: snapshot[snapshot.length - 1]!.ts, id: snapshot[snapshot.length - 1]!.id };
      let pagesFetched = 0;
      let hasMore = true;
      while (hasMore) {
        const page = store.listAuditPage({
          limit: 30,
          beforeTs: cursor.ts,
          beforeId: cursor.id,
        });
        pagesFetched += 1;
        collected.push(...page.auditLogs);
        hasMore = page.hasMore;
        if (page.nextCursor) cursor = page.nextCursor;
      }

      expect(pagesFetched).toBe(3); // 30 + 30 + 5 = 65 remaining rows
      expect(collected).toHaveLength(165);
      expect(new Set(collected.map((r) => r.id)).size).toBe(165);

      // Verify strict descending (ts, id) order across all 165 rows.
      for (let i = 1; i < collected.length; i++) {
        const prev = collected[i - 1]!;
        const curr = collected[i]!;
        expect(prev.ts > curr.ts || (prev.ts === curr.ts && prev.id > curr.id)).toBe(true);
      }

      // Verify server-side decision filter pushdown returns only matching rows across full history.
      const blockedCollected = [];
      let blockedCursor: { ts: string; id: string } | null = null;
      let blockedMore = true;
      while (blockedMore) {
        const page = store.listAuditPage({
          limit: 10,
          decision: "blocked",
          ...(blockedCursor ? { beforeTs: blockedCursor.ts, beforeId: blockedCursor.id } : {}),
        });
        blockedCollected.push(...page.auditLogs);
        blockedMore = page.hasMore;
        blockedCursor = page.nextCursor;
      }
      expect(blockedCollected.length).toBeGreaterThan(20);
      expect(blockedCollected.every((r) => r.decision === "deny" || r.decision === "error")).toBe(true);

      const pendingPage = store.listAuditPage({ limit: 50, decision: "pending" });
      expect(pendingPage.auditLogs.length).toBeGreaterThan(0);
      expect(pendingPage.auditLogs.every((r) => r.decision === "pending_approval")).toBe(true);

      const counts = store.countAuditByDecision();
      expect(counts.all).toBe(165);
      expect(counts.allowed + counts.pending + counts.blocked).toBe(165);
      expect(counts.blocked).toBe(blockedCollected.length);
      expect(counts.pending).toBe(pendingPage.auditLogs.length);
    } finally {
      store.close();
      fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
    }
  });
});

describe("Admin API /api/privacy/audit cursor & validation", () => {
  test("returns paginated audit logs with nextCursor/hasMore and validates query parameters", async () => {
    const store = new FakeStateStore();
    const browser = new FakeBrowserRuntime();
    for (let i = 0; i < 65; i++) {
      store.appendAudit({
        clientId: "cli_a",
        profileId: "default",
        action: "mcp.read_page",
        origin: "https://example.com",
        decision: i % 5 === 0 ? "deny" : "allow",
        reasonCode: i % 5 === 0 ? "DENIED" : "OK",
      });
    }

    const adminToken = "test-admin-token-123456";
    const api = createAdminApiHandler({
      store,
      browser,
      version: "0.1.0-test",
      homeDir: os.tmpdir(),
      getHost: () => "127.0.0.1",
      getPort: () => 4321,
      getStartedAt: () => new Date().toISOString(),
      getAdminToken: () => adminToken,
      getDashboardSessionSecret: () => "session-secret-123456",
    });
    const headers = { "X-HansonHub-Admin-Token": adminToken };
    const call = (pathAndQuery: string) => {
      const url = new URL(`http://127.0.0.1:4321${pathAndQuery}`);
      return api.handleRequest(new Request(url, { headers }), url);
    };

    const res1 = await call("/api/privacy/audit?limit=25");
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      auditLogs: Array<{ id: string; ts: string; decision: string }>;
      nextCursor: { ts: string; id: string } | null;
      hasMore: boolean;
    };
    expect(body1.auditLogs).toHaveLength(25);
    expect(body1.hasMore).toBe(true);
    expect(body1.nextCursor).not.toBeNull();

    const qs2 = new URLSearchParams({
      limit: "25",
      beforeTs: body1.nextCursor!.ts,
      beforeId: body1.nextCursor!.id,
    });
    const res2 = await call(`/api/privacy/audit?${qs2}`);
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as typeof body1;
    expect(body2.auditLogs).toHaveLength(25);
    expect(body2.hasMore).toBe(true);

    // Filter pushdown
    const resBlocked = await call("/api/privacy/audit?limit=50&decision=blocked");
    expect(resBlocked.status).toBe(200);
    const bodyBlocked = (await resBlocked.json()) as typeof body1;
    expect(bodyBlocked.auditLogs.length).toBe(13);
    expect(bodyBlocked.auditLogs.every((row) => row.decision === "deny")).toBe(true);
    expect(bodyBlocked.hasMore).toBe(false);

    // Reject malformed inputs
    const badCursor = await call("/api/privacy/audit?beforeId=aud_1");
    expect(badCursor.status).toBe(400);

    const badTs = await call("/api/privacy/audit?beforeTs=not-a-date");
    expect(badTs.status).toBe(400);

    const badDecision = await call("/api/privacy/audit?decision=unknown");
    expect(badDecision.status).toBe(400);
  });
});

describe("Cloud PostgREST audit keyset query builder & row mapper", () => {
  test("builds O(log N) conjunctive ts=lte anchor, keyset tie-breaker, limit+1, and filter composition", () => {
    const basic = buildCloudAuditPagePath({
      limit: 50,
      cursor: { ts: "2026-12-30T16:45:12.123456+00:00", id: "98765" },
      filter: "all",
    });
    expect(basic.limit).toBe(50);
    expect(basic.path).toContain("select=id,node_id,profile_id,ts,action,origin,decision,reason_code,client_id");
    expect(basic.path).toContain("order=ts.desc,id.desc");
    expect(basic.path).toContain("limit=51");
    expect(basic.path).toContain("ts=lte.2026-12-30T16%3A45%3A12.123456%2B00%3A00");
    expect(basic.path).toContain(
      "or=(ts.lt.2026-12-30T16%3A45%3A12.123456%2B00%3A00,and(ts.eq.2026-12-30T16%3A45%3A12.123456%2B00%3A00,id.lt.98765))"
    );

    const pending = buildCloudAuditPagePath({
      limit: 50,
      cursor: { ts: "2026-12-30T16:45:12Z", id: "42" },
      filter: "pending",
    });
    expect(pending.path).toContain("ts=lte.2026-12-30T16%3A45%3A12Z");
    expect(pending.path).toContain(
      "and=(or(decision.eq.pending_approval,and(decision.eq.deny,reason_code.in.(APPROVAL_REQUIRED,POLICY_PROPOSAL_CREATED))),or(ts.lt.2026-12-30T16%3A45%3A12Z,and(ts.eq.2026-12-30T16%3A45%3A12Z,id.lt.42)))"
    );

    const blocked = buildCloudAuditPagePath({
      limit: 50,
      cursor: { ts: "2026-12-30T16:45:12Z", id: "42" },
      filter: "blocked",
    });
    expect(blocked.path).toContain(
      "and=(or(decision.eq.error,and(decision.eq.deny,reason_code.not.in.(APPROVAL_REQUIRED,POLICY_PROPOSAL_CREATED))),or(ts.lt.2026-12-30T16%3A45%3A12Z,and(ts.eq.2026-12-30T16%3A45%3A12Z,id.lt.42)))"
    );

    const allowed = buildCloudAuditPagePath({ limit: 50, filter: "allowed" });
    expect(allowed.path).toContain("decision=eq.allow");
    expect(allowed.path).toContain("limit=51");

    // Pre-0022 legacy pending mapping
    const legacy = mapCloudAuditRow({
      id: 101,
      ts: "2026-12-30T16:00:00Z",
      node_id: "node-1",
      profile_id: "default",
      action: "mcp.click",
      origin: "https://example.com",
      decision: "deny",
      reason_code: "APPROVAL_REQUIRED",
      client_id: "cli_1",
    });
    expect(legacy.id).toBe("101");
    expect(legacy.decision).toBe("pending_approval");
  });
});

describe("formatCompactCount (exact <= 999, <= 3 digits & <= 1 decimal place above)", () => {
  test("formats every magnitude tier and truncation boundary accurately", () => {
    expect(formatCompactCount(0)).toBe("0");
    expect(formatCompactCount(9)).toBe("9");
    expect(formatCompactCount(323)).toBe("323");
    expect(formatCompactCount(999)).toBe("999");
    expect(formatCompactCount(100, true)).toBe("100+");

    expect(formatCompactCount(1_000)).toBe("1k");
    expect(formatCompactCount(1_002)).toBe("1k+");
    expect(formatCompactCount(1_100)).toBe("1.1k");
    expect(formatCompactCount(1_142)).toBe("1.1k+");
    expect(formatCompactCount(1_250)).toBe("1.2k+");
    expect(formatCompactCount(9_999)).toBe("9.9k+");
    expect(formatCompactCount(10_000)).toBe("10k");
    expect(formatCompactCount(10_002)).toBe("10k+");
    expect(formatCompactCount(10_200)).toBe("10.2k");
    expect(formatCompactCount(10_250)).toBe("10.2k+");
    expect(formatCompactCount(99_999)).toBe("99.9k+");

    expect(formatCompactCount(100_000)).toBe("100k");
    expect(formatCompactCount(100_450)).toBe("100k+");
    expect(formatCompactCount(200_000)).toBe("200k");
    expect(formatCompactCount(999_999)).toBe("999k+");

    expect(formatCompactCount(1_000_000)).toBe("1M");
    expect(formatCompactCount(1_050_000)).toBe("1M+");
    expect(formatCompactCount(1_100_000)).toBe("1.1M");
    expect(formatCompactCount(1_150_000)).toBe("1.1M+");
    expect(formatCompactCount(10_200_000)).toBe("10.2M");
    expect(formatCompactCount(100_000_000)).toBe("100M");
    expect(formatCompactCount(100_500_000)).toBe("100M+");

    expect(formatCompactCount(1_000_000_000)).toBe("1B");
    expect(formatCompactCount(1_150_000_000)).toBe("1.1B+");
  });

  test("detects stale Vite/React lazy chunk load errors for safe reload recovery", () => {
    expect(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /portal/assets/app-AccountView-old.js"))).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("Network timeout"))).toBe(false);
  });
});

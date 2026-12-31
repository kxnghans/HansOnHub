import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { Recovery, relayCompletion, mcpRequestSignal } from "../../../src/core/recovery";
import { LOGIN_PATH_PATTERN } from "../../../src/browser/page/common";
import { toAuthObservationFacts } from "../../../src/browser/page/auth-observation";
import {
  getRecentStructuredDiagnostics,
  recordStructuredDiagnostic,
} from "../../../src/server/daemon-log";
import { ProfileRuntimeStateSchema } from "../../../packages/contracts/src/profile-runtime-state";

function createRecoveryDb() {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE profiles (id TEXT PRIMARY KEY COLLATE NOCASE)");
  db.run("INSERT INTO profiles (id) VALUES (?)", ["work"]);
  return { db, recovery: new Recovery(db) };
}

describe("Step 2: ProfileRuntimeState, Policy-Driven Recovery & Auth Facts", () => {
  test("LOGIN_PATH_PATTERN does not false-positive on generic /auth/ routes", () => {
    expect(LOGIN_PATH_PATTERN.test("/docs/auth/tokens")).toBe(false);
    expect(LOGIN_PATH_PATTERN.test("/settings/auth")).toBe(false);
    expect(LOGIN_PATH_PATTERN.test("/login")).toBe(true);
    expect(LOGIN_PATH_PATTERN.test("/oauth/authorize")).toBe(true);
    expect(LOGIN_PATH_PATTERN.test("/two-factor")).toBe(true);
  });

  test("fencedOps appends unique opIds without clobbering and clears cleanly via ackFencedOp", () => {
    const { db, recovery } = createRecoveryDb();
    try {
      const op1 = recovery.fenceOperation("work", {
        clientId: "client-a",
        origin: "https://example.com",
        action: "submit",
        targetSummary: "submit(#pay)",
        subcode: "post_dispatch_timeout",
        dispatchOutcome: "possibly_dispatched",
      });
      const op2 = recovery.fenceOperation("work", {
        clientId: "client-a",
        origin: "https://example.com",
        action: "click",
        targetSummary: "click(#confirm)",
        subcode: "target_closed",
        dispatchOutcome: "possibly_dispatched",
      });

      const state = recovery.getRuntimeState("work");
      const parsed = ProfileRuntimeStateSchema.parse(state);
      expect(parsed.schemaVersion).toBe(1);
      expect(parsed.fencedOps.map((o) => o.opId)).toEqual([op1.opId, op2.opId]);
      expect(parsed.revision).toBeGreaterThanOrEqual(2);

      expect(recovery.ackFencedOp("work", op1.opId)).toBe(true);
      const afterAck = recovery.getRuntimeState("work");
      expect(afterAck.fencedOps.map((o) => o.opId)).toEqual([op2.opId]);
      expect(afterAck.revision).toBeGreaterThan(parsed.revision);
      const restarted = new Recovery(db);
      expect(restarted.getRuntimeState("work")).toEqual(afterAck);
      expect(restarted.getRuntimeState("work", { activePageId: "new-page" }).revision).toBeGreaterThan(afterAck.revision);
      expect(restarted.ackFencedOp("work", op1.opId)).toBe(false);
    } finally {
      db.close();
    }
  });

  test("Ask survives a dropped relay response and a crash, delivered writes do not create reviews", () => {
    const { db, recovery } = createRecoveryDb();
    try {
      const dispatch = () => recovery.begin("work", "client", "https://example.com", { ask: true, action: "click" });
      const delivered: Array<() => void> = [];
      relayCompletion.run(delivered, () => recovery.finish("work", dispatch()));
      delivered.forEach(done => done());
      expect(recovery.listFencedOps("work")).toEqual([]);
      const signal = new AbortController();
      const lost = dispatch();
      mcpRequestSignal.run(signal.signal, () =>
        relayCompletion.run([], () => recovery.finish("work", lost)));
      signal.abort();
      expect(recovery.listFencedOps("work").map(op => op.opId)).toEqual([lost]);
      const auto = recovery.begin("work", "client", "https://example.com", { ask: false, action: "click" });
      const aborted = AbortSignal.abort();
      mcpRequestSignal.run(aborted, () => recovery.finish("work", auto));
      expect(recovery.state("work").pending).toBeNull();
      expect(recovery.getLastInterruptedAction("work")?.opId).toBe(auto);
      expect(recovery.listFencedOps("work").map(op => op.opId)).toEqual([lost]);
      const crash = dispatch();
      const reopened = new Recovery(db);
      expect(reopened.listFencedOps("work").map(op => op.opId)).toEqual([lost, crash]);
      expect(reopened.state("work")).toMatchObject({ paused: false, pending: null });
    } finally { db.close(); }
  });

  test("toAuthObservationFacts separates pageReadable, authRequired, and identityVerified", () => {
    const authed = toAuthObservationFacts({ status: "authenticated" });
    expect(authed.pageReadable).toBe(true);
    expect(authed.authRequired).toBe(false);
    expect(authed.identityVerified).toBe(false);
    expect(toAuthObservationFacts({status: "authenticated"}, undefined, true).identityVerified).toBe(true);

    const needsReauth = toAuthObservationFacts({
      status: "needs_reauth",
      advisory: { auth_signal: "possible_sign_in_wall", signal_reason: "visible_login_form" },
    });
    expect(needsReauth.pageReadable).toBe(true);
    expect(needsReauth.authRequired).toBe(true);
    expect(needsReauth.identityVerified).toBe(false);
    expect(needsReauth.signalReason).toBe("visible_login_form");

    const unknownReadable = toAuthObservationFacts({ status: "unknown" });
    expect(unknownReadable.pageReadable).toBe(true);
    expect(unknownReadable.authRequired).toBe(false);
    expect(unknownReadable.identityVerified).toBe(false);
  });

  test("recordStructuredDiagnostic stores allowlisted non-secret diagnostic fields", () => {
    recordStructuredDiagnostic({
      profileId: "work",
      reasonSubcode: "pre_dispatch_timeout",
      dispatchOutcome: "definitely_not_dispatched",
      elapsedMs: 5012,
      opId: "op-test-1",
      origin: "https://example.com",
      action: "click",
      controlActive: false,
    });
    const recent = getRecentStructuredDiagnostics(5);
    const last = recent[recent.length - 1];
    expect(last?.reasonSubcode).toBe("pre_dispatch_timeout");
    expect(last?.dispatchOutcome).toBe("definitely_not_dispatched");
    expect(last?.elapsedMs).toBe(5012);
    expect(last?.origin).toBe("https://example.com");
    expect(last?.controlActive).toBe(false);
  });
});

test("draft to canonical upgrade preserves revisions and isolates filtered client diagnostics", () => {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE profiles(id TEXT PRIMARY KEY);
    INSERT INTO profiles VALUES ('work'),('hidden');
    CREATE TABLE recovery_runtime(profile TEXT PRIMARY KEY,revision INTEGER,last_fact TEXT);
    INSERT INTO recovery_runtime VALUES ('work',42,NULL);
    CREATE TABLE recovery_dispatch(op_id TEXT PRIMARY KEY,profile TEXT,client_id TEXT,tab_id TEXT,origin TEXT,action TEXT,recorded_at TEXT,ask INTEGER);
    INSERT INTO recovery_dispatch VALUES ('one','work','a','t',NULL,'click','2026-01-02',1),('two','work','b',NULL,NULL,'click','2026-01-03',1);
    CREATE TABLE recovery_fenced_ops(op_id TEXT PRIMARY KEY,profile TEXT,client_id TEXT,tab_id TEXT,origin TEXT,action TEXT,subcode TEXT,dispatch_outcome TEXT,recorded_at TEXT);
    INSERT INTO recovery_fenced_ops VALUES ('three','hidden','a',NULL,NULL,'submit','disconnected','possibly_dispatched','2026-01-03');
    CREATE TABLE audit_logs(ts TEXT,client_id TEXT,profile_id TEXT,action TEXT,reason_code TEXT,decision TEXT);
    INSERT INTO audit_logs VALUES ('2026-01-02','a','work','mcp.read_page','OK','allow'),
     ('2026-01-03','a','hidden','mcp.read_page','OK','allow'),('2026-01-04','b','work','mcp.read_page','OK','allow');
  `);
  try {
    const recovery = new Recovery(db);
    expect(recovery.getRevision("work")).toBeGreaterThan(42);
    expect(recovery.listFencedOps("work")).toHaveLength(2);
    expect(recovery.diagnostics("a",["work"],"recovery","2026-01-01",200,"disconnected").map(r => r.opId)).toEqual(["one"]);
    expect(recovery.diagnostics("a",["work"],"audit","2026-01-01",200,"OK")).toHaveLength(1);
    expect(recovery.diagnostics("a",["work"],"audit","2026-01-03",200)).toHaveLength(0);
    expect(recovery.diagnostics("a",["work"],"watchdog","2026-01-01",200)).toHaveLength(0);
    expect(db.query("SELECT name FROM sqlite_master WHERE name LIKE 'recovery%'").all()).toEqual([]);
    expect(new Recovery(db).listFencedOps("work")).toHaveLength(2);
  } finally { db.close(); }
});

import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase, SCHEMA_VERSION } from "../../../src/core/db";
import { SqliteStateStore } from "../../../src/core/store";
import { assertSafeProfileId, SafeIdentifierSchema } from "../../../src/contracts";

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-core-test-"));
  tempDirs.push(dir);
  return path.join(dir, "nested", "state", "hansonhub.db");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("openDatabase", () => {
  it("creates parent directories, enables WAL and foreign keys, and initializes all tables", () => {
    const dbPath = createTempDbPath();
    const db = openDatabase(dbPath);

    try {
      expect(fs.existsSync(dbPath)).toBe(true);

      const journalMode = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode;").get();
      const foreignKeys = db.query<{ foreign_keys: number }, []>("PRAGMA foreign_keys;").get();
      const busyTimeout = db.query<{ timeout: number }, []>("PRAGMA busy_timeout;").get();
      const userVersion = db.query<{ user_version: number }, []>("PRAGMA user_version;").get();

      expect(journalMode?.journal_mode.toLowerCase()).toBe("wal");
      expect(foreignKeys?.foreign_keys).toBe(1);
      expect(busyTimeout?.timeout).toBe(5000);
      expect(userVersion?.user_version).toBe(SCHEMA_VERSION);

      const tables = db
        .query<{ name: string }, []>(
          `SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC`
        )
        .all()
        .map((row) => row.name);

      expect(tables).toContain("profiles");
      expect(tables).toContain("clients");
      expect(tables).toContain("origin_policies");
      expect(tables).toContain("write_approvals");
      expect(tables).toContain("audit_logs");
      expect(tables).toContain("node_settings");
      expect(tables).toContain("policy_cascade_rules");
      expect(tables).toContain("policy_change_requests");
    } finally {
      db.close();
    }
  });
});

describe("SqliteStateStore", () => {
  it("retains tab ownership across restarts and clears it on guest reset", () => {
    const dbPath = createTempDbPath();
    const tab = { tabId: "tab1", profileId: "work", clientId: "agent", targetId: "cdp1", isActive: true };
    const first = new SqliteStateStore(dbPath);
    try {
      first.upsertAgentTab(tab);
    } finally {
      first.close();
    }

    const reopened = new SqliteStateStore(dbPath);
    try {
      expect(reopened.listAgentTabs()).toMatchObject([tab]);
      reopened.resetGuestData();
      expect(reopened.listAgentTabs()).toEqual([]);
    } finally {
      reopened.close();
    }
  });

  it("prunes obsolete workflows on policy edits, revocations and cascading deletes", () => {
    const dbPath = createTempDbPath();
    const store = new SqliteStateStore(dbPath);
    const db = openDatabase(dbPath);
    try {
      const { client } = store.createClient("Agent");
      const profile = store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/work" });
      const grant = {
        clientId: client.id, profileId: profile.id, origin: "https://example.org",
        readAllowed: true, interactMode: "approve" as const,
      };
      const remember = (origin: string, clientId = client.id) => {
        const item = store.createApproval({
          ...grant, clientId, origin, actionType: "fill", targetHash: "stable", targetSummary: "Search",
        });
        store.rememberWorkflow(item.id);
      };
      const targets = () => db.query("SELECT origin FROM workflows ORDER BY origin").all();
      const policy = store.upsertPolicy(grant);
      const other = store.upsertPolicy({ ...grant, origin: "https://other.org" });
      remember(other.origin);
      for (const edit of ["upsert", "tier"] as const) {
        // Force distinct versions even when both writes happen within one millisecond.
        db.run("UPDATE origin_policies SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", [policy.id]);
        remember(grant.origin);
        expect(targets()).toHaveLength(2);
        if (edit === "upsert") store.upsertPolicy(grant);
        else store.updatePolicyTier({ ...grant, interactMode: "allow" });
        expect(targets()).toEqual([{ origin: other.origin }]);
      }

      remember(grant.origin);
      store.revokePolicyById(policy.id);
      expect(targets()).toEqual([{ origin: other.origin }]);
      store.revokeClient(client.id);
      expect(targets()).toEqual([]);

      const next = store.createClient("Other").client;
      store.upsertPolicy({ ...grant, clientId: next.id });
      remember(grant.origin, next.id);
      expect(targets()).toHaveLength(1);
      store.deleteProfile(profile.id);
      expect(targets()).toEqual([]);
    } finally {
      db.close();
      store.close();
    }
  });

  it("stores only SHA-256 hashed client tokens and verifies/revokes accurately", () => {
    const dbPath = createTempDbPath();
    const store = new SqliteStateStore(dbPath);

    try {
      const created = store.createClient("Claude Desktop");

      expect(created.token.startsWith("hsn_")).toBe(true);
      expect(created.token.length).toBeGreaterThanOrEqual(40);
      expect(created.client.tokenPrefix).toBe(created.token.slice(0, 12));
      expect(created.client.revokedAt).toBeNull();

      // Verify plaintext token is never persisted in SQLite.
      const inspectDb = openDatabase(dbPath);
      try {
        const rawRow = inspectDb
          .query<{ token_hash: string; token_prefix: string }, [string]>(
            `SELECT token_hash, token_prefix FROM clients WHERE id = ?`
          )
          .get(created.client.id);
        expect(rawRow).not.toBeNull();
        expect(rawRow?.token_hash).toMatch(/^[0-9a-f]{64}$/);
        expect(rawRow?.token_hash).not.toBe(created.token);
        expect(rawRow?.token_prefix).toBe(created.client.tokenPrefix);
      } finally {
        inspectDb.close();
      }

      // Accept raw token and Bearer-prefixed token; reject wrong/tampered tokens.
      expect(store.verifyClientToken(created.token)?.id).toBe(created.client.id);
      expect(store.verifyClientToken(`Bearer ${created.token}`)?.id).toBe(created.client.id);
      expect(store.verifyClientToken(`${created.token}x`)).toBeNull();
      expect(store.verifyClientToken("hsn_wrong_token_value")).toBeNull();
      expect(store.verifyClientToken("")).toBeNull();

      // Revoking invalidates token verification immediately.
      expect(store.revokeClient(created.client.id)).toBe(true);
      expect(store.revokeClient(created.client.id)).toBe(false);
      expect(store.verifyClientToken(created.token)).toBeNull();
    } finally {
      store.close();
    }
  });

  it("manages profiles and canonical origin policies including upsert, expiry, and revocation", () => {
    const store = new SqliteStateStore(":memory:");

    try {
      const profile = store.createProfile({
        id: "work-main",
        name: "Work Profile",
        userDataDir: "/tmp/profiles/work-main",
      });
      expect(profile.id).toBe("work-main");
      expect(() =>
        store.createProfile({
          id: "work-main",
          name: "Duplicate",
          userDataDir: "/tmp/profiles/dup",
        })
      ).toThrow();

      const { client } = store.createClient("Local Agent");

      // Origin normalization strips default ports, paths, and queries on grant.
      const policy = store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "HTTPS://App.Example.COM:443/dashboard?foo=bar",
        readAllowed: true,
        interactMode: "approve",
      });
      expect(policy.origin).toBe("https://app.example.com");
      expect(policy.readAllowed).toBe(true);
      expect(policy.interactMode).toBe("approve");

      const fetched = store.getActivePolicy(client.id, profile.id, "https://app.example.com/other");
      expect(fetched?.id).toBe(policy.id);

      // Revoking hides the policy from getActivePolicy; upserting re-activates it cleanly.
      expect(store.revokePolicy(client.id, profile.id, "https://app.example.com")).toBe(true);
      expect(store.getActivePolicy(client.id, profile.id, "https://app.example.com")).toBeNull();

      const regranted = store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://app.example.com",
        readAllowed: true,
        interactMode: "allow",
      });
      expect(regranted.id).toBe(policy.id);
      expect(regranted.revokedAt).toBeNull();
      expect(regranted.interactMode).toBe("allow");

      // Expired policy is excluded from active lookup.
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://expired.example.com",
        readAllowed: true,
        interactMode: "deny",
        expiresAt: new Date(Date.now() - 5_000).toISOString(),
      });
      expect(store.getActivePolicy(client.id, profile.id, "https://expired.example.com")).toBeNull();
      expect(store.listPolicies({ activeOnly: true }).length).toBe(1);
      expect(store.listPolicies({ clientId: client.id, profileId: profile.id }).length).toBe(2);

      // Revoking by policy ID and deleting profile cascades cleanly.
      expect(store.revokePolicyById(regranted.id)).toBe(true);
      expect(store.revokePolicyById(regranted.id)).toBe(false);
      expect(store.deleteProfile(profile.id)).toBe(true);
      expect(store.deleteProfile(profile.id)).toBe(false);
      expect(store.listPolicies({ profileId: profile.id })).toEqual([]);
    } finally {
      store.close();
    }
  });

  it("enforces atomic single-use write approval consumption and blocks replay/mismatch/expiry", async () => {
    const store = new SqliteStateStore(":memory:");

    try {
      const profile = store.createProfile({
        id: "personal",
        name: "Personal",
        userDataDir: "/tmp/profiles/personal",
      });
      const { client: clientA } = store.createClient("Agent A");
      const { client: clientB } = store.createClient("Agent B");

      const approval = store.createApproval({
        clientId: clientA.id,
        profileId: profile.id,
        origin: "https://shop.example.com:443/checkout?token=secret",
        actionType: "click",
        targetSummary: "Click submit with Authorization: Bearer topsecret",
        targetHash: "hash-abc",
        ttlSeconds: 300,
      });

      expect(approval.origin).toBe("https://shop.example.com");
      expect(approval.status).toBe("pending");
      expect(approval.targetSummary).not.toContain("topsecret");

      // Cannot consume while still pending.
      expect(
        store.consumeApproval({
          approvalId: approval.id,
          clientId: clientA.id,
          profileId: profile.id,
          origin: "https://shop.example.com",
          actionType: "click",
          targetHash: "hash-abc",
        })
      ).toBeNull();

      // Operator approves.
      const approved = store.decideApproval(approval.id, "approved");
      expect(approved.status).toBe("approved");
      expect(approved.decidedAt).not.toBeNull();

      // Mismatched client, origin, actionType, or targetHash MUST NOT consume the approval.
      expect(
        store.consumeApproval({
          approvalId: approval.id,
          clientId: clientB.id,
          profileId: profile.id,
          origin: "https://shop.example.com",
          actionType: "click",
          targetHash: "hash-abc",
        })
      ).toBeNull();
      expect(
        store.consumeApproval({
          approvalId: approval.id,
          clientId: clientA.id,
          profileId: profile.id,
          origin: "https://other.example.com",
          actionType: "click",
          targetHash: "hash-abc",
        })
      ).toBeNull();
      expect(
        store.consumeApproval({
          approvalId: approval.id,
          clientId: clientA.id,
          profileId: profile.id,
          origin: "https://shop.example.com",
          actionType: "submit",
          targetHash: "hash-abc",
        })
      ).toBeNull();
      expect(
        store.consumeApproval({
          approvalId: approval.id,
          clientId: clientA.id,
          profileId: profile.id,
          origin: "https://shop.example.com",
          actionType: "click",
          targetHash: "hash-different",
        })
      ).toBeNull();

      // Exact match consumes once.
      const consumed = store.consumeApproval({
        approvalId: approval.id,
        clientId: clientA.id,
        profileId: profile.id,
        origin: "https://shop.example.com",
        actionType: "click",
        targetHash: "hash-abc",
      });
      expect(consumed?.status).toBe("consumed");
      expect(consumed?.consumedAt).not.toBeNull();

      // Replay attempt MUST fail.
      const replayed = store.consumeApproval({
        approvalId: approval.id,
        clientId: clientA.id,
        profileId: profile.id,
        origin: "https://shop.example.com",
        actionType: "click",
        targetHash: "hash-abc",
      });
      expect(replayed).toBeNull();

      // Denied approval cannot be consumed or decided a second time.
      const deniedApproval = store.createApproval({
        clientId: clientA.id,
        profileId: profile.id,
        origin: "https://shop.example.com",
        actionType: "submit",
        targetSummary: "Submit order",
        targetHash: "hash-deny",
      });
      const deniedRecord = store.decideApproval(deniedApproval.id, "denied");
      expect(deniedRecord.status).toBe("denied");
      expect(() => store.decideApproval(deniedApproval.id, "approved")).toThrow();
      expect(
        store.consumeApproval({
          approvalId: deniedApproval.id,
          clientId: clientA.id,
          profileId: profile.id,
          origin: "https://shop.example.com",
          actionType: "submit",
          targetHash: "hash-deny",
        })
      ).toBeNull();
      expect(store.listApprovals({ status: "denied", clientId: clientA.id }).length).toBe(1);

      // Expired approval cannot be consumed or decided.
      const shortLived = store.createApproval({
        clientId: clientA.id,
        profileId: profile.id,
        origin: "https://shop.example.com",
        actionType: "fill",
        targetSummary: "Fill comment",
        targetHash: "hash-exp",
        ttlSeconds: 0.03,
      });
      store.decideApproval(shortLived.id, "approved");
      await Bun.sleep(60);

      expect(
        store.consumeApproval({
          approvalId: shortLived.id,
          clientId: clientA.id,
          profileId: profile.id,
          origin: "https://shop.example.com",
          actionType: "fill",
          targetHash: "hash-exp",
        })
      ).toBeNull();
      expect(store.getApproval(shortLived.id)?.status).toBe("expired");
    } finally {
      store.close();
    }
  });

  it("enforces audit metadata hygiene, telemetry opt-in default, safe privacy export, and guest reset", () => {
    const store = new SqliteStateStore(":memory:");

    try {
      // Telemetry MUST default to OFF.
      expect(store.getSettings().telemetryEnabled).toBe(false);
      expect(store.setTelemetryEnabled(true).telemetryEnabled).toBe(true);
      expect(store.getSettings().telemetryEnabled).toBe(true);

      const profile = store.createProfile({
        id: "guest",
        name: "Guest",
        userDataDir: "/tmp/profiles/guest",
      });
      const { client, token } = store.createClient("Audit Client");
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://portal.example.com",
        readAllowed: true,
        interactMode: "deny",
      });

      // Audit entries strip full paths/queries/credentials to canonical origin or null, and scrub tokens.
      const httpAudit = store.appendAudit({
        clientId: client.id,
        profileId: profile.id,
        action: `navigate with ${token}`,
        origin: "https://portal.example.com/private/inbox?session=abc123#frag",
        decision: "allow",
        reasonCode: "ALLOWED",
      });
      expect(httpAudit.origin).toBe("https://portal.example.com");
      expect(httpAudit.action).not.toContain(token);
      expect(httpAudit.action).toContain("[REDACTED_TOKEN]");

      const badOriginAudit = store.appendAudit({
        clientId: client.id,
        profileId: profile.id,
        action: "navigate",
        origin: "javascript:alert(document.cookie)",
        decision: "deny",
        reasonCode: "UNSUPPORTED_SCHEME",
      });
      expect(badOriginAudit.origin).toBeNull();

      // Privacy export includes metadata but NEVER token hashes or plaintext tokens.
      const exported = store.exportPrivacyData("/tmp/hanson-home");
      const serialized = JSON.stringify(exported);
      expect(serialized).not.toContain(token);
      expect(serialized).not.toContain("token_hash");
      expect(serialized).not.toContain("tokenHash");
      expect(serialized).not.toContain("session=abc123");
      expect(exported.clients.length).toBe(1);
      expect(exported.profiles.length).toBe(1);
      expect(exported.policies.length).toBe(1);
      expect(exported.auditLogs.length).toBe(2);

      // Guest reset wipes all local control records and resets telemetry back to OFF.
      store.resetGuestData();
      expect(store.listProfiles()).toEqual([]);
      expect(store.listClients()).toEqual([]);
      expect(store.listPolicies()).toEqual([]);
      expect(store.listApprovals()).toEqual([]);
      expect(store.listAudit()).toEqual([]);
      expect(store.getSettings().telemetryEnabled).toBe(false);
    } finally {
      store.close();
    }
  });

  it("transactionally revokes policies and denies pending approvals when revoking a client, and guards listAudit(NaN)", () => {
    const store = new SqliteStateStore(createTempDbPath());
    try {
      const profile = store.createProfile({
        id: "tx-prof",
        name: "TX Profile",
        userDataDir: "/tmp/tx-prof",
      });
      const { client } = store.createClient("Revocable Agent");

      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://portal.example.com",
        readAllowed: true,
        interactMode: "approve",
      });
      const pending = store.createApproval({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://portal.example.com",
        actionType: "click",
        targetSummary: "click #submit",
        targetHash: "deadbeef",
      });

      expect(store.listPolicies({ activeOnly: true })).toHaveLength(1);
      expect(store.revokeClient(client.id)).toBe(true);
      expect(store.listPolicies({ activeOnly: true })).toHaveLength(0);
      expect(store.getApproval(pending.id)?.status).toBe("denied");

      // Non-finite audit limits fall back cleanly without throwing SQLite errors.
      expect(Array.isArray(store.listAudit(Number.NaN))).toBe(true);
    } finally {
      store.close();
    }
  });

  it("denies outstanding approvals when a grant is revoked so a re-grant cannot replay them", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const profile = store.createProfile({ id: "regrant", name: "Regrant", userDataDir: "/tmp/regrant" });
      const { client } = store.createClient("Regrant Agent");
      const origin = "https://portal.example.com";
      const grant = () =>
        store.upsertPolicy({
          clientId: client.id,
          profileId: profile.id,
          origin,
          readAllowed: true,
          interactMode: "approve",
        });
      const approve = (targetHash: string) => {
        const created = store.createApproval({
          clientId: client.id,
          profileId: profile.id,
          origin,
          actionType: "click",
          targetSummary: "click(#submit)",
          targetHash,
        });
        return store.decideApproval(created.id, "approved");
      };
      const consume = (approvalId: string, targetHash: string) =>
        store.consumeApproval({
          approvalId,
          clientId: client.id,
          profileId: profile.id,
          origin,
          actionType: "click",
          targetHash,
        });

      // Revoke by client/profile/origin, then re-grant: the earlier approval stays dead.
      grant();
      const first = approve("hash-one");
      expect(store.revokePolicy(client.id, profile.id, origin)).toBe(true);
      expect(store.getApproval(first.id)?.status).toBe("denied");
      grant();
      expect(consume(first.id, "hash-one")).toBeNull();

      // Same guarantee through revoke-by-id.
      const policy = grant();
      const second = approve("hash-two");
      expect(store.revokePolicyById(policy.id)).toBe(true);
      expect(store.revokePolicyById(policy.id)).toBe(false);
      grant();
      expect(consume(second.id, "hash-two")).toBeNull();
    } finally {
      store.close();
    }
  });

  it("canonicalizes profile IDs to lowercase and rejects collisions with legacy mixed-case rows", () => {
    const dbPath = createTempDbPath();
    const store = new SqliteStateStore(dbPath);
    const rawDb = openDatabase(dbPath);
    try {
      const created = store.createProfile({ id: "Vendor-Portal", name: "Vendor", userDataDir: "/tmp/v" });
      expect(created.id).toBe("vendor-portal");
      expect(() =>
        store.createProfile({ id: "VENDOR-portal", name: "Dup", userDataDir: "/tmp/v2" })
      ).toThrow("already exists");
      expect(SafeIdentifierSchema.parse(" Vendor-Portal ")).toBe("vendor-portal");

      // Simulate a legacy mixed-case profile row written before lowercase canonicalization.
      const now = new Date().toISOString();
      rawDb
        .query(
          `INSERT INTO profiles (id, name, user_data_dir, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run("LegacyMix", "Legacy Mixed", "/tmp/LegacyMix", now, now);

      expect(assertSafeProfileId("LegacyMix")).toBe("LegacyMix");
      expect(store.getProfile("legacymix")?.id).toBe("LegacyMix");
      expect(() =>
        store.createProfile({ id: "legacymix", name: "Alias", userDataDir: "/tmp/legacymix" })
      ).toThrow("already exists");

      // Granting a policy to a legacy mixed-case profile using a lowercased ID resolves the exact FK.
      const { client } = store.createClient("Legacy Agent");
      const granted = store.upsertPolicy({
        clientId: client.id,
        profileId: "legacymix",
        origin: "https://portal.example.com",
        readAllowed: true,
        interactMode: "deny",
      });
      expect(granted.profileId).toBe("LegacyMix");

      // If two legacy case-colliding rows already exist, deleting by exact ID removes only that row.
      rawDb
        .query(
          `INSERT INTO profiles (id, name, user_data_dir, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run("LegacyDup", "Legacy Dup 1", "/tmp/LegacyDup1", now, now);
      rawDb
        .query(
          `INSERT INTO profiles (id, name, user_data_dir, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run("legacydup", "Legacy Dup 2", "/tmp/LegacyDup2", now, now);
      expect(store.deleteProfile("LegacyDup")).toBe(true);
      expect(store.getProfile("legacydup")?.id).toBe("legacydup");
      expect(store.deleteProfile("LegacyMix")).toBe(true);
    } finally {
      rawDb.close();
      store.close();
    }
  });
});

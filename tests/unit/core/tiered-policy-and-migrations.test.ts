import { afterEach, describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HansonError } from "../../../src/contracts";
import { openDatabase, PolicyEvaluator, SqliteStateStore } from "../../../src/core";

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-tiered-test-"));
  tempDirs.push(dir);
  return path.join(dir, "hansonhub.db");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SQLite v1 -> v2 idempotent migrations and state store extensions", () => {
  it("migrates a legacy v1 database in place, preserves rows, and supports new approval action types", () => {
    const dbPath = createTempDbPath();
    const legacy = new Database(dbPath, { create: true });
    try {
      legacy.exec(`
        CREATE TABLE profiles (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          user_data_dir TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE clients (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          token_prefix TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL,
          revoked_at TEXT
        );
        CREATE TABLE origin_policies (
          id TEXT PRIMARY KEY,
          client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          origin TEXT NOT NULL,
          read_allowed INTEGER NOT NULL CHECK (read_allowed IN (0, 1)),
          interact_mode TEXT NOT NULL CHECK (interact_mode IN ('deny', 'approve', 'allow')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          expires_at TEXT,
          revoked_at TEXT,
          UNIQUE (client_id, profile_id, origin)
        );
        CREATE TABLE write_approvals (
          id TEXT PRIMARY KEY,
          client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          origin TEXT NOT NULL,
          action_type TEXT NOT NULL CHECK (action_type IN ('click', 'fill', 'select', 'press', 'submit')),
          target_summary TEXT NOT NULL,
          target_hash TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'consumed', 'expired')),
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          decided_at TEXT,
          consumed_at TEXT
        );
        CREATE TABLE audit_logs (
          id TEXT PRIMARY KEY,
          ts TEXT NOT NULL,
          client_id TEXT,
          profile_id TEXT,
          action TEXT NOT NULL,
          origin TEXT,
          decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny', 'pending_approval', 'error')),
          reason_code TEXT NOT NULL
        );
        CREATE TABLE node_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          telemetry_enabled INTEGER NOT NULL DEFAULT 0 CHECK (telemetry_enabled IN (0, 1)),
          updated_at TEXT NOT NULL
        );
        INSERT INTO profiles (id, name, user_data_dir, created_at, updated_at)
          VALUES ('legacy', 'Legacy Profile', '/tmp/legacy', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
        INSERT INTO clients (id, name, token_prefix, token_hash, created_at, revoked_at)
          VALUES ('cli_legacy', 'Legacy Client', 'hsn_legacy00', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '2026-01-01T00:00:00.000Z', NULL);
        INSERT INTO node_settings (id, telemetry_enabled, updated_at)
          VALUES (1, 1, '2026-01-01T00:00:00.000Z');
        PRAGMA user_version = 1;
      `);
    } finally {
      legacy.close();
    }

    // Re-opening twice verifies migrations are strictly idempotent.
    const first = openDatabase(dbPath);
    first.close();
    const store = new SqliteStateStore(dbPath);
    try {
      const profile = store.getProfile("legacy");
      expect(profile).not.toBeNull();
      expect(profile?.autoLaunch).toBe(false);
      expect(profile?.isProtected).toBe(false);
      expect(profile?.browseMode).toBe("locked");
      expect(profile?.stagingEnabled).toBe(false);
      expect(profile?.unmanaged).toBe(false);
      expect(profile?.cdpUrl).toBeNull();

      const client = store.getClient("cli_legacy");
      expect(client?.scopeMode).toBe("none");

      const settings = store.getSettings();
      expect(settings.telemetryEnabled).toBe(true);
      expect(settings.paused).toBe(false);

      // Upgraded write_approvals table accepts new upload_file and capture_download action types.
      const uploadApproval = store.createApproval({
        clientId: "cli_legacy",
        profileId: "legacy",
        origin: "https://portal.example.com",
        actionType: "upload_file",
        targetSummary: "upload_file(#file)",
        targetHash: "hash_upload",
      });
      expect(uploadApproval.actionType).toBe("upload_file");

      const downloadApproval = store.createApproval({
        clientId: "cli_legacy",
        profileId: "legacy",
        origin: "https://portal.example.com",
        actionType: "capture_download",
        targetSummary: "capture_download(#dl)",
        targetHash: "hash_dl",
      });
      expect(downloadApproval.actionType).toBe("capture_download");
    } finally {
      store.close();
    }
  });

  it("rotates client bearer tokens in place without losing policies or audit continuity", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/work",
      });
      const created = store.createClient("Cursor");
      store.upsertPolicy({
        clientId: created.client.id,
        profileId: profile.id,
        origin: "https://github.com",
        readAllowed: true,
        interactMode: "approve",
      });
      store.setClientScope(created.client.id, "some");

      const rotated = store.rotateClientToken(created.client.id);
      expect(rotated.client.id).toBe(created.client.id);
      expect(rotated.token).not.toBe(created.token);
      expect(rotated.token.startsWith("hsn_")).toBe(true);
      expect(rotated.client.scopeMode).toBe("some");

      // Old token stops working immediately; new token authenticates the same client.
      expect(store.verifyClientToken(created.token)).toBeNull();
      expect(store.verifyClientToken(rotated.token)?.id).toBe(created.client.id);

      // Existing policies remain attached to the client ID.
      const policy = store.getActivePolicy(created.client.id, profile.id, "https://github.com");
      expect(policy).not.toBeNull();
      expect(policy?.interactMode).toBe("approve");

      // OAuth external clients and revoked clients cannot rotate local bearer tokens.
      const oauthClient = store.ensureExternalClient("oauth_ext_1", "Executor");
      expect(() => store.rotateClientToken(oauthClient.id)).toThrow(HansonError);

      store.revokeClient(created.client.id);
      expect(() => store.rotateClientToken(created.client.id)).toThrow(HansonError);
    } finally {
      store.close();
    }
  });

  it("enforces profile protected + open_browsing mutual exclusion and persists pause + defaults", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const profile = store.createProfile({
        id: "bank",
        name: "Banking",
        userDataDir: "/tmp/bank",
        isProtected: true,
      });
      expect(profile.isProtected).toBe(true);
      expect(() =>
        store.updateProfile(profile.id, { browseMode: "open_browsing" })
      ).toThrow(HansonError);

      const updated = store.updateProfile(profile.id, {
        autoLaunch: true,
        stagingEnabled: true,
      });
      expect(updated.autoLaunch).toBe(true);
      expect(updated.stagingEnabled).toBe(true);

      expect(store.getPaused()).toBe(false);
      store.setPaused(true);
      expect(store.getPaused()).toBe(true);
      store.setDefaultActionRules({ upload: "ask", download: "auto", account_delete: "block" });
      expect(store.getDefaultActionRules()).toEqual({
        upload: "ask",
        download: "auto",
        account_delete: "block",
      });
    } finally {
      store.close();
    }
  });
});

describe("Tiered permissions, client scopes, profile modes, and non-escalation invariant", () => {
  it("enforces per-action Auto / Ask / Block overrides, global ceilings, and hard-blocked sensitive categories", () => {
    const store = new SqliteStateStore(":memory:");
    const evaluator = new PolicyEvaluator(store);

    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/work",
      });
      const { client } = store.createClient("Agent");

      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://portal.example.com",
        readAllowed: true,
        interactMode: "allow",
        actionRules: {
          click: "auto",
          submit: "ask",
          upload: "ask",
          download: "auto",
          password_change: "block",
          account_delete: "block",
        },
      });

      const clickHash = evaluator.hashActionTarget("click", "#open");
      expect(
        evaluator.evaluateInteraction({
          clientId: client.id,
          profileId: profile.id,
          currentUrl: "https://portal.example.com/app",
          actionType: "click",
          targetHash: clickHash,
        }).allowed
      ).toBe(true);

      const submitHash = evaluator.hashActionTarget("submit", "#pay-form");
      const submitDecision = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://portal.example.com/pay",
        actionType: "submit",
        targetHash: submitHash,
      });
      expect(submitDecision.allowed).toBe(false);
      expect(submitDecision.requiresApproval).toBe(true);
      expect(submitDecision.reasonCode).toBe("APPROVAL_REQUIRED");

      // Sensitive categories (`password_change`, `account_delete`) are hard-blocked even when interactMode is allow.
      const deleteDecision = evaluator.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://portal.example.com/settings",
        actionType: "click",
        targetHash: evaluator.hashActionTarget("click", "#delete-account"),
        actionCategory: "account_delete",
      });
      expect(deleteDecision.allowed).toBe(false);
      expect(deleteDecision.requiresApproval).toBe(false);
      expect(deleteDecision.reasonCode).toBe("ACTION_BLOCKED");

      // Global default rules can enforce a ceiling ("ask" or "block") without escalating a denied origin.
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://readonly.example.com",
        readAllowed: true,
        interactMode: "deny",
      });
      store.setDefaultActionRules({ click: "auto", upload: "block" });

      expect(
        evaluator.evaluateInteraction({
          clientId: client.id,
          profileId: profile.id,
          currentUrl: "https://readonly.example.com/doc",
          actionType: "click",
          targetHash: clickHash,
        }).allowed
      ).toBe(false);

      // Passive wait remains allowed on read-permitted origins unless blocked.
      expect(
        evaluator.evaluateInteraction({
          clientId: client.id,
          profileId: profile.id,
          currentUrl: "https://readonly.example.com/doc",
          actionType: "wait",
          targetHash: evaluator.hashActionTarget("wait", "#ready"),
        }).allowed
      ).toBe(true);
    } finally {
      store.close();
    }
  });

  it("keeps Strict Mode and the Protected lock above the legacy all_non_protected scope while SSRF stays hard-blocked", () => {
    const store = new SqliteStateStore(":memory:");
    const evaluator = new PolicyEvaluator(store);
    {
      // Strict Mode (site opt-in) restores default-deny; the opt-out default would allow unlisted sites.
      const { revision, controls } = store.controls.read();
      store.controls.save(revision, { ...controls, hub: { ...controls.hub, strictMode: true } });
    }

    try {
      const publicProfile = store.createProfile({
        id: "personal",
        name: "Personal",
        userDataDir: "/tmp/personal",
        browseMode: "open_browsing",
      });
      const protectedProfile = store.createProfile({
        id: "medical",
        name: "Medical",
        userDataDir: "/tmp/medical",
        isProtected: true,
      });

      const defaultClient = store.createClient("Default None");
      const broadClient = store.createClient("Broad Reader", "all_non_protected");

      // Default `scopeMode: "none"` with zero grants stays strictly default-deny even on open_browsing.
      expect(
        evaluator.evaluateNavigation(defaultClient.client.id, publicProfile.id, "https://news.ycombinator.com")
          .allowed
      ).toBe(false);

      // The legacy `all_non_protected` value no longer widens access: Strict Mode still needs a site grant.
      const broadNav = evaluator.evaluateNavigation(
        broadClient.client.id,
        publicProfile.id,
        "https://news.ycombinator.com"
      );
      expect(broadNav.allowed).toBe(false);
      expect(broadNav.reasonCode).toBe("ORIGIN_NOT_ALLOWED");

      // Interactions remain denied on scope-only access.
      expect(
        evaluator.evaluateInteraction({
          clientId: broadClient.client.id,
          profileId: publicProfile.id,
          currentUrl: "https://news.ycombinator.com",
          actionType: "click",
          targetHash: evaluator.hashActionTarget("click", "#upvote"),
        }).allowed
      ).toBe(false);

      // Protected profile rejects `all_non_protected` client without explicit origin grant.
      expect(
        evaluator.evaluateNavigation(broadClient.client.id, protectedProfile.id, "https://mychart.org")
          .reasonCode
      ).toBe("ORIGIN_NOT_ALLOWED");

      // Even under `all_non_protected` + `open_browsing`, SSRF private/loopback hosts stay hard-blocked.
      const prev = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
      delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
      try {
        expect(
          evaluator.evaluateNavigation(broadClient.client.id, publicProfile.id, "http://127.0.0.1:4321")
            .reasonCode
        ).toBe("SSRF_BLOCKED");
        expect(
          evaluator.evaluateNavigation(
            broadClient.client.id,
            publicProfile.id,
            "http://169.254.169.254/latest/meta-data"
          ).reasonCode
        ).toBe("SSRF_BLOCKED");
      } finally {
        if (prev !== undefined) {
          process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = prev;
        }
      }
    } finally {
      store.close();
    }
  });

  it("preserves actionRules and expiresAt when editing base tier via updatePolicyTier, upsertPolicy preserve flags, or policy proposals (HH-35)", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      const profile = store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: "/tmp/work",
      });
      const { client } = store.createClient("Claude");
      const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();

      const granted = store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://portal.example.com",
        readAllowed: true,
        interactMode: "approve",
        actionRules: {
          click: "auto",
          submit: "block",
        },
        expiresAt,
      });
      expect(granted.actionRules).toEqual({ click: "auto", submit: "block" });
      expect(granted.expiresAt).toBe(expiresAt);

      // 1. updatePolicyTier updates ONLY readAllowed + interactMode while preserving actionRules and expiresAt.
      const updatedTier = store.updatePolicyTier({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://portal.example.com",
        readAllowed: true,
        interactMode: "allow",
      });
      expect(updatedTier.id).toBe(granted.id);
      expect(updatedTier.interactMode).toBe("allow");
      expect(updatedTier.actionRules).toEqual({ click: "auto", submit: "block" });
      expect(updatedTier.expiresAt).toBe(expiresAt);

      // 2. upsertPolicy with preserveActionRules + preserveExpiresAt preserves both fields too.
      const preservedUpsert = store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://portal.example.com",
        readAllowed: true,
        interactMode: "deny",
        preserveActionRules: true,
        preserveExpiresAt: true,
      });
      expect(preservedUpsert.interactMode).toBe("deny");
      expect(preservedUpsert.actionRules).toEqual({ click: "auto", submit: "block" });
      expect(preservedUpsert.expiresAt).toBe(expiresAt);

      // 3. Approving an action-specific policy proposal preserves base interactMode and expiresAt.
      const scopedProposal = store.createPolicyChangeRequest({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://portal.example.com",
        actionCategory: "fill",
        requestedTier: "ask",
        reason: "Need to fill search form",
      });
      store.decidePolicyChangeRequest(scopedProposal.id, "approved");
      const afterScoped = store.getActivePolicy(client.id, profile.id, "https://portal.example.com");
      expect(afterScoped?.interactMode).toBe("deny");
      expect(afterScoped?.actionRules).toEqual({ click: "auto", submit: "block", fill: "ask" });
      expect(afterScoped?.expiresAt).toBe(expiresAt);

      // 4. updatePolicyTier falls back to creating a default policy when no active policy exists yet.
      const createdFallback = store.updatePolicyTier({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://new-site.example.com",
        readAllowed: true,
        interactMode: "approve",
      });
      expect(createdFallback.interactMode).toBe("approve");
      expect(createdFallback.actionRules).toEqual({});
      expect(createdFallback.expiresAt).toBeNull();
    } finally {
      store.close();
    }
  });
});

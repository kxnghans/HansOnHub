import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dir, "../../..");
const MIGRATION_PATH = path.join(REPO_ROOT, "supabase", "migrations", "0001_control_plane.sql");
const CONFIG_PATH = path.join(REPO_ROOT, "supabase", "config.toml");

const CONTROL_PLANE_TABLES = [
  "operator_accounts",
  "nodes",
  "node_profiles",
  "node_policies",
  "approval_requests",
  "audit_events",
] as const;

function readMigrationSql(): string {
  return fs.readFileSync(MIGRATION_PATH, "utf8").replace(/\r\n/g, "\n");
}

describe("Supabase Phase 2 migration static verification", () => {
  test("creates all 6 tables idempotently with forced RLS and qualified cross-table policies", () => {
    const sql = readMigrationSql();

    for (const table of CONTROL_PLANE_TABLES) {
      expect(sql).toMatch(new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}\\b`, "i"));
      expect(sql).toMatch(
        new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`, "i")
      );
      expect(sql).toMatch(
        new RegExp(`ALTER TABLE public\\.${table} FORCE ROW LEVEL SECURITY;`, "i")
      );
      expect(sql).toMatch(new RegExp(`CREATE POLICY ${table}_select_own ON public\\.${table}`, "i"));
      expect(sql).toMatch(new RegExp(`CREATE POLICY ${table}_insert_own ON public\\.${table}`, "i"));
      expect(sql).toMatch(new RegExp(`CREATE POLICY ${table}_update_own ON public\\.${table}`, "i"));
      expect(sql).toMatch(new RegExp(`CREATE POLICY ${table}_delete_own ON public\\.${table}`, "i"));
    }

    // Verify qualified outer columns in cross-table RLS subqueries (prevents self-referential tenant bypass).
    expect(sql).toContain("WHERE n.id = node_profiles.node_id AND n.owner_id = auth.uid()");
    expect(sql).toContain("WHERE np.node_id = node_policies.node_id");
    expect(sql).toContain("AND np.profile_id = node_policies.profile_id");
    expect(sql).toContain("WHERE n.id = approval_requests.node_id AND n.owner_id = auth.uid()");
    expect(sql).toContain("WHERE n.id = audit_events.node_id AND n.owner_id = auth.uid()");
    expect(sql).not.toMatch(/np\.node_id\s*=\s*node_id\b/);
    expect(sql).not.toMatch(/np\.profile_id\s*=\s*profile_id\b/);
  });

  test("enforces strict canonical origin CHECK constraints, policy expiry, audit dedup, and excludes forbidden columns", () => {
    const sql = readMigrationSql();

    const originRegexMatch = sql.match(/origin ~ '(\^https\?:\/\/[^']+)'/);
    expect(originRegexMatch?.[1]).toBeDefined();
    const originPattern = new RegExp(originRegexMatch![1]!);

    const originCheckMatches = sql.match(/ADD CONSTRAINT \w+_origin_check CHECK/g);
    expect(originCheckMatches?.length).toBe(3);

    // Validate the exact SQL regex against canonical and noncanonical origin test vectors.
    const isCanonicalOrigin = (value: string): boolean => {
      if (!originPattern.test(value)) {
        return false;
      }
      if (
        (value.startsWith("http://") && value.endsWith(":80")) ||
        (value.startsWith("https://") && value.endsWith(":443"))
      ) {
        return false;
      }
      return true;
    };

    for (const validOrigin of [
      "https://example.com",
      "https://portal.example.com:8443",
      "http://localhost:3000",
      "http://127.0.0.1:54321",
      "http://[::1]:8080",
    ]) {
      expect(isCanonicalOrigin(validOrigin)).toBe(true);
    }

    for (const invalidOrigin of [
      "https://example.com\\evil",
      "https://example.com/path",
      "https://example.com?q=1",
      "https://example.com#frag",
      "https://user:pass@example.com",
      "https://example.com:99999",
      "https://example.com:0",
      "https://example.com:abc",
      "https://example.com:",
      "https://:443",
      "https://example.com:443",
      "http://example.com:80",
      "https://EXAMPLE.COM",
      "javascript:alert(1)",
    ]) {
      expect(isCanonicalOrigin(invalidOrigin)).toBe(false);
    }

    expect(sql).toContain("CHECK (char_length(target_summary) <= 200)");
    expect(sql).toContain("ALTER TABLE public.node_policies ADD COLUMN IF NOT EXISTS expires_at timestamptz;");
    expect(sql).toContain("ALTER TABLE public.approval_requests DROP COLUMN IF EXISTS target_hash;");
    expect(sql).toContain("ALTER TABLE public.audit_events ADD COLUMN IF NOT EXISTS local_event_id text;");
    expect(sql).toContain(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_events_node_local_event ON public.audit_events (node_id, local_event_id);"
    );

    // Extract all CREATE TABLE blocks and verify none define forbidden data-boundary columns.
    const tableBlocks = sql.match(/CREATE TABLE IF NOT EXISTS public\.\w+\s*\([\s\S]*?\);/gi) ?? [];
    expect(tableBlocks).toHaveLength(CONTROL_PLANE_TABLES.length);
    const allTableDdl = tableBlocks.join("\n");

    const forbiddenColumnNames = [
      "cookie",
      "cookies",
      "session_token",
      "page_html",
      "page_body",
      "screenshot",
      "token_plaintext",
      "vault_password",
      "target_hash",
    ];
    for (const forbidden of forbiddenColumnNames) {
      expect(allTableDdl).not.toMatch(new RegExp(`\\b${forbidden}\\b`, "i"));
    }
  });

  test("defines monotonic transition triggers, least-privilege grants, privacy RPCs, and config.toml", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.handle_new_auth_user\(\)/i);
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = public");

    // Monotonic revocation and approval state transition triggers.
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.enforce_node_status_transition\(\)/i);
    expect(sql).toMatch(/CREATE TRIGGER trg_nodes_enforce_status_transition/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.enforce_approval_request_transition\(\)/i);
    expect(sql).toMatch(/CREATE TRIGGER trg_approval_requests_enforce_transition/i);
    expect(sql).toContain("approval_requests_decided_at_check");

    // Explicit least-privilege grants: revoke default privileges, protect trigger fns and pairing_token_hash.
    expect(sql).toContain("FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;"
    );
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.enforce_node_status_transition() FROM PUBLIC, anon, authenticated;"
    );
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.enforce_approval_request_transition() FROM PUBLIC, anon, authenticated;"
    );
    expect(sql).toContain(
      "GRANT SELECT (id, owner_id, name, platform, daemon_version, status, last_seen_at, created_at, revoked_at)\n  ON TABLE public.nodes TO authenticated;"
    );
    expect(sql).toContain("GRANT USAGE, SELECT ON SEQUENCE public.audit_events_id_seq TO authenticated;");

    const exportFnStart = sql.indexOf("FUNCTION public.export_operator_privacy_data()");
    const purgeFnStart = sql.indexOf("FUNCTION public.purge_operator_control_data()");
    expect(exportFnStart).toBeGreaterThan(-1);
    expect(purgeFnStart).toBeGreaterThan(exportFnStart);

    const exportBody = sql.slice(exportFnStart, purgeFnStart);
    expect(exportBody).toContain("SECURITY INVOKER");
    expect(exportBody).toContain("local_event_id");
    expect(exportBody).not.toContain("pairing_token_hash");

    const purgeBody = sql.slice(purgeFnStart);
    expect(purgeBody).toContain("SECURITY INVOKER");
    expect(purgeBody).toContain(
      "REVOKE ALL ON FUNCTION public.export_operator_privacy_data() FROM PUBLIC, anon, authenticated;"
    );
    expect(purgeBody).toContain(
      "REVOKE ALL ON FUNCTION public.purge_operator_control_data() FROM PUBLIC, anon, authenticated;"
    );

    const configToml = fs.readFileSync(CONFIG_PATH, "utf8");
    expect(configToml).toContain('project_id = "hansonhub"');
  });
});

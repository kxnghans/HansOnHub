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

  test("defines 0004 entitlements, column-level write protection, global pause RPC, and service_role relay usage RPC", () => {
    const migration0004Path = path.join(
      REPO_ROOT,
      "supabase",
      "migrations",
      "0004_entitlements_and_relay_caps.sql"
    );
    const sql = fs.readFileSync(migration0004Path, "utf8").replace(/\r\n/g, "\n");

    // Entitlement and quota columns on public.operator_accounts.
    for (const column of [
      "plan_tier text NOT NULL DEFAULT 'free'",
      "access_cohort text NOT NULL DEFAULT 'public'",
      "hosted_relay_enabled boolean NOT NULL DEFAULT true",
      "max_active_nodes integer NOT NULL DEFAULT 1",
      "max_profiles_per_node integer NOT NULL DEFAULT 2",
      "monthly_relay_call_cap integer NOT NULL DEFAULT 1000",
      "monthly_relay_calls_used integer NOT NULL DEFAULT 0",
      "relay_usage_period_start timestamptz NOT NULL DEFAULT now()",
      "nodes_paused boolean NOT NULL DEFAULT false",
    ]) {
      expect(sql).toContain(column);
    }

    expect(sql).toContain("CHECK (plan_tier IN ('free', 'relay', 'pro', 'cloud', 'team', 'enterprise'))");
    expect(sql).toContain("CHECK (access_cohort IN ('developer', 'beta_tester', 'public'))");

    // Column-level write protection: authenticated INSERT/UPDATE cannot touch quota/entitlement/pause columns.
    expect(sql).toContain("REVOKE ALL ON TABLE public.operator_accounts FROM PUBLIC, anon, authenticated;");
    const insertMatch = sql.match(
      /GRANT INSERT \(([\s\S]*?)\) ON TABLE public\.operator_accounts TO authenticated;/
    );
    const updateMatch = sql.match(
      /GRANT UPDATE \(([\s\S]*?)\) ON TABLE public\.operator_accounts TO authenticated;/
    );
    expect(insertMatch?.[1]).toBeDefined();
    expect(updateMatch?.[1]).toBeDefined();
    for (const protectedCol of [
      "plan_tier",
      "access_cohort",
      "hosted_relay_enabled",
      "max_active_nodes",
      "max_profiles_per_node",
      "monthly_relay_call_cap",
      "monthly_relay_calls_used",
      "relay_usage_period_start",
      "nodes_paused",
    ]) {
      expect(insertMatch![1]).not.toContain(protectedCol);
      expect(updateMatch![1]).not.toContain(protectedCol);
    }

    // Dedicated authenticated pause toggle RPC and service_role-only usage check RPC.
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.set_operator_nodes_paused(");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.set_operator_nodes_paused(boolean) TO authenticated;");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.record_and_check_relay_usage(");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.record_and_check_relay_usage(text) TO service_role;");
    expect(sql).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.record_and_check_relay_usage\([^)]*\)\s+TO\s+(anon|authenticated|PUBLIC)/i
    );

    // Privacy export includes non-secret usage/entitlement fields and excludes credential hashes.
    const exportStart = sql.indexOf("CREATE OR REPLACE FUNCTION public.export_operator_privacy_data()");
    expect(exportStart).toBeGreaterThan(-1);
    const exportSql = sql.slice(exportStart);
    expect(exportSql).toContain("'plan_tier', a.plan_tier");
    expect(exportSql).toContain("'monthly_relay_call_cap', a.monthly_relay_call_cap");
    expect(exportSql).toContain("'monthly_relay_calls_used', a.monthly_relay_calls_used");
    expect(exportSql).toContain("'nodes_paused', a.nodes_paused");
    expect(exportSql).not.toContain("pairing_token_hash");
    expect(exportSql).not.toContain("token_hash");
  });
});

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

describe("Supabase Phase 2 migration static verification", () => {
  test("creates all 6 tables idempotently with ENABLE and FORCE ROW LEVEL SECURITY", () => {
    const sql = fs.readFileSync(MIGRATION_PATH, "utf8");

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

    // Verify cross-table ownership checks on child tables.
    expect(sql).toContain("SELECT 1 FROM public.nodes n");
    expect(sql).toContain("SELECT 1 FROM public.node_profiles np");
  });

  test("enforces canonical origin CHECK constraints, bounded summaries, and excludes forbidden columns", () => {
    const sql = fs.readFileSync(MIGRATION_PATH, "utf8");

    const originChecks = sql.match(/origin ~ '\^https\?:\/\/\[\^\/\?#\\s\]\+\$' AND origin !~ '@'/g);
    expect(originChecks?.length).toBe(3);
    expect(sql).toContain("CHECK (char_length(target_summary) <= 200)");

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
    ];
    for (const forbidden of forbiddenColumnNames) {
      expect(allTableDdl).not.toMatch(new RegExp(`\\b${forbidden}\\b`, "i"));
    }
  });

  test("defines secure auth trigger, SECURITY INVOKER privacy RPCs, and supabase/config.toml", () => {
    const sql = fs.readFileSync(MIGRATION_PATH, "utf8");

    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.handle_new_auth_user\(\)/i);
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = public");

    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.export_operator_privacy_data\(\)/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.purge_operator_control_data\(\)/i);

    const exportFnStart = sql.indexOf("FUNCTION public.export_operator_privacy_data()");
    const purgeFnStart = sql.indexOf("FUNCTION public.purge_operator_control_data()");
    expect(exportFnStart).toBeGreaterThan(-1);
    expect(purgeFnStart).toBeGreaterThan(exportFnStart);

    const exportBody = sql.slice(exportFnStart, purgeFnStart);
    expect(exportBody).toContain("SECURITY INVOKER");
    expect(exportBody).not.toContain("pairing_token_hash");

    const purgeBody = sql.slice(purgeFnStart);
    expect(purgeBody).toContain("SECURITY INVOKER");

    const configToml = fs.readFileSync(CONFIG_PATH, "utf8");
    expect(configToml).toContain('project_id = "hansonhub"');
  });
});

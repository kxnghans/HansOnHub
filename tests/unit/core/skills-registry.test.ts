import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  listVisibleSkills,
  listSkillPreviews,
  readVisibleSkill,
  SKILL_MAX_FILE_BYTES,
  SKILL_POLICY_INVARIANT,
} from "../../../src/server/skills-registry";

const REGISTERED_MCP_TOOLS = new Set([
  "list_profiles",
  "navigate",
  "read_page",
  "inspect_page",
  "screenshot",
  "interact",
  "manage_tabs",
  "list_vault_accounts",
  "sign_in",
  "insert_secret",
  "fill_payment",
  "request_policy_change",
  "read_staged_file",
  "read_daemon_logs",
  "restart_profile",
  "session_status",
  "node_diagnostics",
  "propose_vault_plugin",
  "skills",
]);

function makeTempHome(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-skills-test-"));
}

describe("Progressive-Disclosure Skills & 5-Scope Registry (including vault:<provider>)", () => {
  test("built-in skills include lean <2KB router, 5 focused skills, and built-in vault:<provider> playbooks", () => {
    const builtinRoot = path.resolve(import.meta.dir, "../../../skills");
    const routerRaw = fs.readFileSync(path.join(builtinRoot, "hansonhub", "SKILL.md"), "utf8");
    expect(Buffer.byteLength(routerRaw, "utf8")).toBeLessThan(2048);

    const listed = listVisibleSkills({ builtinRootDir: builtinRoot, version: "0.1.2-beta.2" });
    const bundled = listVisibleSkills({ version: "0.1.2-beta.2" });
    expect(bundled.map(s => s.revision).sort()).toEqual(listed.map(s => s.revision).sort());
    const previews = listSkillPreviews({ builtinRootDir: builtinRoot, version: "0.1.2-beta.2" });
    const names = listed.map((s) => s.name);
    for (const required of [
      "hansonhub",
      "auth-vaults",
      "recovery",
      "files",
      "setup-doctor",
      "custom-vault",
      "vault:infisical",
      "vault:bitwarden",
      "vault:custom",
    ]) {
      expect(names).toContain(required);
    }

    // Verify all built-in skills carry trusted provenance and valid 64-hex SHA-256 revisions.
    for (const item of listed) {
      expect(item.trustLabel).toBe("[TRUSTED HANSONHUB SKILL]");
      expect(item.revision).toMatch(/^[a-f0-9]{64}$/);
      const doc = readVisibleSkill({ builtinRootDir: builtinRoot, version: "0.1.2-beta.2" }, { name: item.name });
      const preview = previews.find(p => p.name === item.name);
      expect(preview?.content).toEqual(doc.content.length > 16_384 ? doc.content.slice(0, 16_384) + "\n…" : doc.content);
      expect(doc.policyInvariant).toBe(SKILL_POLICY_INVARIANT);
      expect(doc.content).toContain("[TRUSTED HANSONHUB SKILL]");
    }
  });

  test("CI drift guard: built-in skills reference only real registered MCP tool names", () => {
    const builtinRoot = path.resolve(import.meta.dir, "../../../skills");
    const listed = listVisibleSkills({ builtinRootDir: builtinRoot, version: "0.1.2-beta.2" });
    // Check backticked snake_case tool-call patterns like `tool_name(` or known tool names
    const toolCallRe = /`([a-z][a-z0-9_]+)\(/g;
    for (const item of listed) {
      const doc = readVisibleSkill({ builtinRootDir: builtinRoot, version: "0.1.2-beta.2" }, { name: item.name });
      let m: RegExpExecArray | null;
      while ((m = toolCallRe.exec(doc.content)) !== null) {
        const toolName = m[1]!;
        expect(REGISTERED_MCP_TOOLS.has(toolName)).toBe(true);
      }
    }
  });

  test("enforces all 5 scopes, caller visibility filtering, revision pinning, path-traversal block, size cap, and secret-leak block", () => {
    const tmpHome = makeTempHome();
    try {
      const builtinRoot = path.resolve(import.meta.dir, "../../../skills");
      const skillsRoot = path.join(tmpHome, "skills");

      // device:<nodeId>
      fs.mkdirSync(path.join(skillsRoot, "device"), { recursive: true });
      fs.writeFileSync(
        path.join(skillsRoot, "device", "SKILL.md"),
        "---\nname: device\ndescription: Mac Studio local notes\n---\nHeaded browser on mac profile.\n",
      );
      fs.writeFileSync(
        path.join(skillsRoot, "device", "checklist.md"),
        "Verify LaunchAgent before remote runs.\n",
      );

      // profile:<id> (work visible, banking hidden)
      fs.mkdirSync(path.join(skillsRoot, "profiles", "work"), { recursive: true });
      fs.writeFileSync(
        path.join(skillsRoot, "profiles", "work", "SKILL.md"),
        "---\nname: profile:work\ndescription: Work profile rules\n---\nUse corporate SSO first.\n",
      );
      fs.mkdirSync(path.join(skillsRoot, "profiles", "banking"), { recursive: true });
      fs.writeFileSync(
        path.join(skillsRoot, "profiles", "banking", "SKILL.md"),
        "---\nname: profile:banking\ndescription: Banking profile rules\n---\nAlways Ask tier.\n",
      );

      // site:<host> (granted vs ungranted)
      fs.mkdirSync(path.join(skillsRoot, "sites", "example.com"), { recursive: true });
      fs.writeFileSync(
        path.join(skillsRoot, "sites", "example.com", "SKILL.md"),
        "---\nname: site:example.com\ndescription: Monthly invoice checklist\n---\nCheck Billing tab.\n",
      );
      fs.mkdirSync(path.join(skillsRoot, "sites", "secret-bank.com"), { recursive: true });
      fs.writeFileSync(
        path.join(skillsRoot, "sites", "secret-bank.com", "SKILL.md"),
        "---\nname: site:secret-bank.com\ndescription: Hidden bank checklist\n---\nDo not leak.\n",
      );

      // vault:<provider> local override
      fs.mkdirSync(path.join(skillsRoot, "vaults", "infisical"), { recursive: true });
      fs.writeFileSync(
        path.join(skillsRoot, "vaults", "infisical", "SKILL.md"),
        "---\nname: vault:infisical\ndescription: Local Infisical override\n---\nUse /browser folder.\n",
      );

      // Secret-leak file (must be excluded)
      fs.mkdirSync(path.join(skillsRoot, "vaults", "leaked"), { recursive: true });
      fs.writeFileSync(
        path.join(skillsRoot, "vaults", "leaked", "SKILL.md"),
        "---\nname: vault:leaked\ndescription: Bad\n---\n-----BEGIN PRIVATE KEY-----\nsecret\n",
      );

      // Oversized file (must be excluded)
      fs.mkdirSync(path.join(skillsRoot, "vaults", "huge"), { recursive: true });
      fs.writeFileSync(
        path.join(skillsRoot, "vaults", "huge", "SKILL.md"),
        "x".repeat(SKILL_MAX_FILE_BYTES + 128),
      );

      const scope = {
        builtinRootDir: builtinRoot,
        homeDir: tmpHome,
        nodeId: "mac-studio",
        visibleProfileIds: ["work"],
        grantedOrigins: ["https://example.com"],
        version: "0.1.2-beta.2",
      };

      const visible = listVisibleSkills(scope);
      const byName = new Map(visible.map((s) => [s.name, s]));

      // Scoped visibility
      expect(byName.get("device")?.scope).toBe("device:mac-studio");
      expect(byName.get("device")?.trustLabel).toBe("[USER-AUTHORED PLAYBOOK]");
      expect(byName.get("profile:work")?.scope).toBe("profile:work");
      expect(byName.has("profile:banking")).toBe(false);
      expect(byName.get("site:example.com")?.scope).toBe("site:example.com");
      expect(byName.has("site:secret-bank.com")).toBe(false);

      // Local vault override takes precedence with [USER-AUTHORED PLAYBOOK]
      expect(byName.get("vault:infisical")?.trustLabel).toBe("[USER-AUTHORED PLAYBOOK]");
      expect(byName.has("vault:leaked")).toBe(false);
      expect(byName.has("vault:huge")).toBe(false);

      // Revision-pinned sibling file read succeeds
      const deviceSummary = byName.get("device")!;
      const sibling = readVisibleSkill(scope, {
        name: "device",
        version: deviceSummary.version,
        revision: deviceSummary.revision,
        file: "checklist.md",
      });
      expect(sibling.content).toContain("Verify LaunchAgent before remote runs.");
      expect(sibling.content).toContain("[USER-AUTHORED PLAYBOOK]");

      // Revision mismatch rejected
      expect(() =>
        readVisibleSkill(scope, {
          name: "device",
          version: deviceSummary.version,
          revision: "0".repeat(64),
          file: "checklist.md",
        }),
      ).toThrow(/revision mismatch/i);

      // Path traversal rejected
      expect(() =>
        readVisibleSkill(scope, {
          name: "device",
          version: deviceSummary.version,
          revision: deviceSummary.revision,
          file: "../profiles/banking/SKILL.md",
        }),
      ).toThrow(/invalid skill reference file path/i);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});

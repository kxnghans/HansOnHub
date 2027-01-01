import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  formatHumanReport,
  parseSmokeArgs,
  redactSecrets,
  resolveSmokeConfig,
  runSmoke,
  validateHostedConfig,
} from "../../../scripts/smoke-hosted-portal.ts";

describe("smoke-hosted-portal CLI parsing and config", () => {
  it("defaults to local mode when no hosted flags or env vars are set", () => {
    const parsed = parseSmokeArgs([]);
    const resolved = resolveSmokeConfig(parsed, {});
    expect(resolved.mode).toBe("local");
    expect(resolved.json).toBe(false);
    expect(resolved.timeoutMs).toBe(15_000);
  });

  it("supports --self-test overriding hosted env vars", () => {
    const parsed = parseSmokeArgs(["--self-test", "--json"]);
    const resolved = resolveSmokeConfig(parsed, {
      HANSONHUB_SMOKE_PORTAL_URL: "https://beta.hansonhub.dev/portal/",
      HANSONHUB_SMOKE_RELAY_URL: "https://beta-relay.hansonhub.dev",
      HANSONHUB_SMOKE_MCP_URL: "https://beta-relay.hansonhub.dev/mcp",
      HANSONHUB_SMOKE_MCP_TOKEN: "secret-token-value",
    });
    expect(resolved.mode).toBe("local");
    expect(resolved.json).toBe(true);
  });

  it("auto-selects hosted mode when hosted env vars are present and lets CLI flags override them", () => {
    const parsed = parseSmokeArgs([
      "--portal-url=https://hansonhub.dev/portal/",
      "--relay-url",
      "https://relay.hansonhub.dev",
      "--read-url",
      "https://example.com",
      "--timeout-ms",
      "20000",
    ]);
    const resolved = resolveSmokeConfig(parsed, {
      HANSONHUB_SMOKE_PORTAL_URL: "https://beta.hansonhub.dev/portal/",
      HANSONHUB_SMOKE_MCP_URL: "https://relay.hansonhub.dev/mcp",
      HANSONHUB_SMOKE_MCP_TOKEN: "env-token-1234",
    });
    expect(resolved.mode).toBe("hosted");
    expect(resolved.portalUrl).toBe("https://hansonhub.dev/portal/");
    expect(resolved.relayUrl).toBe("https://relay.hansonhub.dev");
    expect(resolved.mcpUrl).toBe("https://relay.hansonhub.dev/mcp");
    expect(resolved.mcpToken).toBe("env-token-1234");
    expect(resolved.readUrl).toBe("https://example.com");
    expect(resolved.timeoutMs).toBe(20_000);
  });

  it("rejects unknown flags, missing values, invalid modes, and out-of-range timeouts", () => {
    expect(() => parseSmokeArgs(["--unknown"])).toThrow("Unknown flag");
    expect(() => parseSmokeArgs(["--portal-url"])).toThrow("Missing value");
    expect(() => parseSmokeArgs(["--portal-url="])).toThrow("Missing value");
    expect(() => parseSmokeArgs(["--mode", "staging"])).toThrow("Invalid --mode");
    expect(() => parseSmokeArgs(["--timeout-ms", "100"])).toThrow("Invalid --timeout-ms");
  });
});

describe("smoke-hosted-portal fail-closed validation and redaction", () => {
  it("fails closed on missing fields, non-HTTPS remote URLs, and missing storage state files", () => {
    const missing = validateHostedConfig({
      mode: "hosted",
      selfTest: false,
      json: false,
      timeoutMs: 15_000,
      help: false,
    });
    expect(missing.length).toBeGreaterThanOrEqual(4);

    const insecure = validateHostedConfig({
      mode: "hosted",
      selfTest: false,
      json: false,
      timeoutMs: 15_000,
      help: false,
      portalUrl: "http://beta.hansonhub.dev/portal/",
      relayUrl: "http://beta-relay.hansonhub.dev",
      mcpUrl: "ftp://beta-relay.hansonhub.dev/mcp",
      mcpToken: "tok-123456",
      readUrl: "javascript:alert(1)",
      storageStatePath: path.join(os.tmpdir(), "does-not-exist-hansonhub-state.json"),
    });
    expect(insecure.some((e) => e.includes("https:"))).toBe(true);
    expect(insecure.some((e) => e.includes("readUrl"))).toBe(true);
    expect(insecure.some((e) => e.includes("Storage state file not found"))).toBe(true);
  });

  it("accepts valid HTTPS hosted config and loopback HTTP config", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-smoke-test-"));
    const stateFile = path.join(tempDir, "state.json");
    fs.writeFileSync(stateFile, "{}");
    try {
      expect(
        validateHostedConfig({
          mode: "hosted",
          selfTest: false,
          json: false,
          timeoutMs: 15_000,
          help: false,
          portalUrl: "https://beta.hansonhub.dev/portal/",
          relayUrl: "https://beta-relay.hansonhub.dev",
          mcpUrl: "https://beta-relay.hansonhub.dev/mcp",
          mcpToken: "tok-123456",
          storageStatePath: stateFile,
          readUrl: "https://example.com",
        })
      ).toEqual([]);

      expect(
        validateHostedConfig({
          mode: "hosted",
          selfTest: false,
          json: false,
          timeoutMs: 15_000,
          help: false,
          portalUrl: "http://127.0.0.1:4321/",
          relayUrl: "http://127.0.0.1:8787",
          mcpUrl: "http://127.0.0.1:8787/mcp",
          mcpToken: "tok-123456",
        })
      ).toEqual([]);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("redacts literal secrets and Authorization Bearer values", () => {
    const raw = "Request failed with Authorization: Bearer top-secret-xyz and body secret-token-99";
    const redacted = redactSecrets(raw, ["secret-token-99"]);
    expect(redacted).not.toContain("top-secret-xyz");
    expect(redacted).not.toContain("secret-token-99");
    expect(redacted).toContain("[REDACTED]");
  });

  it("fails closed when runSmoke is called in hosted mode without required config", async () => {
    const report = await runSmoke({
      mode: "hosted",
      selfTest: false,
      json: true,
      timeoutMs: 5_000,
      help: false,
      mcpToken: "should-never-leak-token",
    });
    expect(report.ok).toBe(false);
    expect(report.summary.failed).toBe(1);
    const rendered = `${JSON.stringify(report)}\n${formatHumanReport(report)}`;
    expect(rendered).not.toContain("should-never-leak-token");
  });
});

describe("smoke-hosted-portal local mode execution", () => {
  it("runs local smoke end-to-end with real daemon, MCP client, and Chromium Portal", async () => {
    const report = await runSmoke({
      mode: "local",
      selfTest: true,
      json: true,
      timeoutMs: 15_000,
      help: false,
    });
    expect(report.mode).toBe("local");
    expect(report.ok, formatHumanReport(report)).toBe(true);
    expect(report.summary.failed).toBe(0);
    expect(report.summary.passed).toBe(2);
    expect(report.checks.map((c) => c.name)).toEqual(["local_mcp_and_policy", "local_portal_watch_live"]);
  }, 45_000);
});

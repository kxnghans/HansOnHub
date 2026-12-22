import { describe, expect, test } from "bun:test";
import { CLI_COMMAND_SPECS, CLI_VERSION, formatHelp, parseCliArgs } from "../../../src/cli/args";
import { HansonError } from "../../../src/contracts/schemas";

describe("parseCliArgs", () => {
  test("parses help and version commands", () => {
    expect(parseCliArgs([])).toEqual({ command: "help" });
    expect(parseCliArgs(["help"])).toEqual({ command: "help" });
    expect(parseCliArgs(["--help"])).toEqual({ command: "help" });
    expect(parseCliArgs(["-h"])).toEqual({ command: "help" });
    expect(parseCliArgs(["profile", "--help"])).toEqual({ command: "help" });

    expect(parseCliArgs(["--version"])).toEqual({ command: "version" });
    expect(parseCliArgs(["-v"])).toEqual({ command: "version" });
    expect(CLI_VERSION).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
    const help = formatHelp();
    expect(help).toContain("hansonhub <command>");
    expect(help).not.toContain("  hanson <command>");
    expect(help).toContain("hansonhub up");
    expect(help).toContain("hansonhub init");
    expect(help).toContain("hansonhub doctor [--port <n>] [--json] [--fix]");
    expect(help).toContain("hansonhub config list");
    expect(help).toContain("hansonhub service install|uninstall|status");
    expect(help).toContain("hansonhub update");
    expect(help).toContain("hansonhub pair");
  });

  test("parses daemon lifecycle commands and flags", () => {
    expect(parseCliArgs(["up"])).toEqual({
      command: "up",
      port: undefined,
      openDashboard: true,
    });
    expect(parseCliArgs(["up", "--port", "4500", "--no-open"])).toEqual({
      command: "up",
      port: 4500,
      openDashboard: false,
    });
    expect(parseCliArgs(["start", "--port=4322", "--foreground"])).toEqual({
      command: "start",
      port: 4322,
      foreground: true,
    });
    expect(parseCliArgs(["status", "--json"])).toEqual({
      command: "status",
      port: undefined,
      json: true,
    });
    expect(parseCliArgs(["stop", "--port", "4321"])).toEqual({
      command: "stop",
      port: 4321,
    });
  });

  test("parses profile subcommands", () => {
    expect(parseCliArgs(["profile", "list"])).toEqual({
      command: "profile",
      subcommand: "list",
      port: undefined,
      json: false,
    });
    expect(parseCliArgs(["profile", "create", "vendor_1"])).toEqual({
      command: "profile",
      subcommand: "create",
      profileId: "vendor_1",
      name: "vendor_1",
      port: undefined,
      json: false,
    });
    expect(parseCliArgs(["profile", "create", "vendor-1", "--name", "Vendor Portal"])).toEqual({
      command: "profile",
      subcommand: "create",
      profileId: "vendor-1",
      name: "Vendor Portal",
      port: undefined,
      json: false,
    });
    expect(
      parseCliArgs(["profile", "launch", "vendor-1", "--headless", "--url", "https://portal.test"])
    ).toEqual({
      command: "profile",
      subcommand: "launch",
      profileId: "vendor-1",
      headless: true,
      initialUrl: "https://portal.test",
      port: undefined,
      json: false,
    });
    expect(parseCliArgs(["profile", "stop", "vendor-1"])).toEqual({
      command: "profile",
      subcommand: "stop",
      profileId: "vendor-1",
      port: undefined,
      json: false,
    });
    expect(parseCliArgs(["profile", "status", "vendor-1", "--json"])).toEqual({
      command: "profile",
      subcommand: "status",
      profileId: "vendor-1",
      port: undefined,
      json: true,
    });
  });

  test("parses token, policy, approval, mcp, and doctor commands", () => {
    expect(parseCliArgs(["token", "create", "Claude Code"])).toEqual({
      command: "token",
      subcommand: "create",
      name: "Claude Code",
      port: undefined,
      json: false,
    });
    expect(parseCliArgs(["token", "list", "--json"])).toEqual({
      command: "token",
      subcommand: "list",
      port: undefined,
      json: true,
    });
    expect(parseCliArgs(["token", "revoke", "cli_123"])).toEqual({
      command: "token",
      subcommand: "revoke",
      clientId: "cli_123",
      port: undefined,
      json: false,
    });

    expect(
      parseCliArgs([
        "allow",
        "cli_123",
        "default",
        "https://portal.example.com/path?x=1",
        "--interact",
        "approve",
      ])
    ).toEqual({
      command: "allow",
      clientId: "cli_123",
      profileId: "default",
      origin: "https://portal.example.com",
      interactMode: "approve",
      port: undefined,
      json: false,
    });

    expect(parseCliArgs(["deny", "cli_123", "default", "https://app.example.org:8443/dashboard"])).toEqual({
      command: "deny",
      clientId: "cli_123",
      profileId: "default",
      origin: "https://app.example.org:8443",
      port: undefined,
      json: false,
    });

    expect(
      parseCliArgs(["policies", "--client", "cli_123", "--profile", "default", "--json"])
    ).toEqual({
      command: "policies",
      clientId: "cli_123",
      profileId: "default",
      port: undefined,
      json: true,
    });

    expect(parseCliArgs(["approvals", "list", "--json"])).toEqual({
      command: "approvals",
      subcommand: "list",
      port: undefined,
      json: true,
    });
    expect(parseCliArgs(["approvals", "approve", "apr_42"])).toEqual({
      command: "approvals",
      subcommand: "approve",
      approvalId: "apr_42",
      port: undefined,
      json: false,
    });
    expect(parseCliArgs(["approvals", "deny", "apr_42"])).toEqual({
      command: "approvals",
      subcommand: "deny",
      approvalId: "apr_42",
      port: undefined,
      json: false,
    });

    expect(parseCliArgs(["mcp", "--client", "cli_123"])).toEqual({
      command: "mcp",
      clientId: "cli_123",
    });

    expect(parseCliArgs(["doctor", "--json", "--fix", "--port", "4444"])).toEqual({
      command: "doctor",
      port: 4444,
      json: true,
      fix: true,
    });

    expect(parseCliArgs(["config", "list", "--json"])).toEqual({
      command: "config",
      subcommand: "list",
      json: true,
    });
    expect(parseCliArgs(["config", "get", "relaySecret"])).toEqual({
      command: "config",
      subcommand: "get",
      key: "relaySecret",
      json: false,
    });
    expect(parseCliArgs(["config", "set", "relayUrl", "https://relay.example.com"])).toEqual({
      command: "config",
      subcommand: "set",
      key: "relayUrl",
      value: "https://relay.example.com",
      json: false,
    });
    expect(parseCliArgs(["config", "unset", "cloudAccessToken", "--json"])).toEqual({
      command: "config",
      subcommand: "unset",
      key: "cloudAccessToken",
      json: true,
    });

    expect(
      parseCliArgs([
        "init",
        "--auto",
        "--origin",
        "https://portal.example.com/app?foo=bar",
        "--port",
        "4555",
        "--no-open",
        "--json",
      ])
    ).toEqual({
      command: "init",
      auto: true,
      origin: "https://portal.example.com",
      port: 4555,
      openDashboard: false,
      json: true,
    });

    expect(parseCliArgs(["service", "install", "--dry-run", "--port", "4322", "--json"])).toEqual({
      command: "service",
      subcommand: "install",
      dryRun: true,
      port: 4322,
      json: true,
    });
    expect(parseCliArgs(["service", "uninstall", "--dry-run"])).toEqual({
      command: "service",
      subcommand: "uninstall",
      dryRun: true,
      port: undefined,
      json: false,
    });
    expect(parseCliArgs(["service", "status", "--json"])).toEqual({
      command: "service",
      subcommand: "status",
      dryRun: false,
      port: undefined,
      json: true,
    });

    expect(parseCliArgs(["update", "--check", "--json"])).toEqual({
      command: "update",
      checkOnly: true,
      json: true,
    });

    expect(
      parseCliArgs([
        "pair",
        "--node-id",
        "dev-box-01",
        "--name",
        "Dev Box",
        "--relay-url",
        "https://relay.example.com",
        "--supabase-url",
        "https://demo.supabase.co",
        "--anon-key",
        "sb_publishable_demo_key_123",
        "--ttl-hours",
        "48",
        "--json",
      ])
    ).toEqual({
      command: "pair",
      nodeId: "dev-box-01",
      name: "Dev Box",
      relayUrl: "https://relay.example.com",
      supabaseUrl: "https://demo.supabase.co",
      anonKey: "sb_publishable_demo_key_123",
      ttlHours: 48,
      json: true,
    });

    expect(
      parseCliArgs(["blocked", "--profile", "default", "--client", "cli_123", "--clear", "--json"])
    ).toEqual({
      command: "blocked",
      clientId: "cli_123",
      profileId: "default",
      clear: true,
      port: undefined,
      json: true,
    });

    expect(parseCliArgs(["relay", "status", "--json", "--port", "4322"])).toEqual({
      command: "relay",
      subcommand: "status",
      port: 4322,
      json: true,
    });

    expect(
      parseCliArgs([
        "start",
        "--port",
        "4322",
        "--relay-url",
        "https://hansonhub-relay.example.workers.dev/",
        "--node-id",
        "win-node-01",
      ])
    ).toEqual({
      command: "start",
      port: 4322,
      foreground: false,
      relayUrl: "https://hansonhub-relay.example.workers.dev",
      nodeId: "win-node-01",
    });

    expect(
      parseCliArgs([
        "up",
        "--no-open",
        "--relay-url",
        "http://127.0.0.1:8787",
        "--node-id",
        "local-node-1",
      ])
    ).toEqual({
      command: "up",
      port: undefined,
      openDashboard: false,
      relayUrl: "http://127.0.0.1:8787",
      nodeId: "local-node-1",
    });

    expect(formatHelp()).toContain("hansonhub blocked");
    expect(formatHelp()).toContain("hansonhub relay status");
    expect(formatHelp()).toContain("hansonhub token rotate");
    expect(formatHelp()).toContain("hansonhub pause");
    expect(formatHelp()).toContain("hansonhub profile attach");
    expect(formatHelp()).toContain("hansonhub profile clear-cookies");
  });

  test("keeps CLI_COMMAND_SPECS unique and synchronized with formatHelp output", () => {
    const ids = CLI_COMMAND_SPECS.map((spec) => spec.id);
    expect(new Set(ids).size).toBe(ids.length);

    const help = formatHelp();
    for (const spec of CLI_COMMAND_SPECS) {
      expect(spec.usage.startsWith("hansonhub ")).toBe(true);
      if ("includeInHelp" in spec && spec.includeInHelp === false) {
        continue;
      }
      const renderedUsage = "helpUsage" in spec ? spec.helpUsage : spec.usage;
      expect(help).toContain(renderedUsage);
    }
  });

  test("parses token rotate, BYO tunnels, profile attach/clear-cookies, and pause commands", () => {
    expect(parseCliArgs(["token", "rotate", "cli_abc", "--json"])).toEqual({
      command: "token",
      subcommand: "rotate",
      clientId: "cli_abc",
      port: undefined,
      json: true,
    });

    expect(
      parseCliArgs([
        "up",
        "--no-open",
        "--tunnel",
        "tailscale",
        "--public-url",
        "https://laptop.tailnet.ts.net:8443",
      ])
    ).toEqual({
      command: "up",
      port: undefined,
      openDashboard: false,
      tunnel: "tailscale",
      publicUrl: "https://laptop.tailnet.ts.net:8443",
    });

    expect(
      parseCliArgs([
        "profile",
        "attach",
        "chrome-work",
        "--name",
        "Work Chrome",
        "--cdp",
        "http://127.0.0.1:9222",
      ])
    ).toEqual({
      command: "profile",
      subcommand: "attach",
      profileId: "chrome-work",
      name: "Work Chrome",
      cdpUrl: "http://127.0.0.1:9222/",
      port: undefined,
      json: false,
    });

    expect(
      parseCliArgs([
        "profile",
        "attach",
        "chrome-personal",
        "--name",
        "Personal Chrome",
        "--user-data-dir",
        "/tmp/chrome-personal",
        "--json",
      ])
    ).toEqual({
      command: "profile",
      subcommand: "attach",
      profileId: "chrome-personal",
      name: "Personal Chrome",
      userDataDir: "/tmp/chrome-personal",
      port: undefined,
      json: true,
    });

    expect(
      parseCliArgs([
        "profile",
        "clear-cookies",
        "default",
        "--origin",
        "https://drive.google.com/drive/u/0",
      ])
    ).toEqual({
      command: "profile",
      subcommand: "clear-cookies",
      profileId: "default",
      origin: "https://drive.google.com",
      port: undefined,
      json: false,
    });

    expect(parseCliArgs(["pause"])).toEqual({
      command: "pause",
      paused: true,
      port: undefined,
      json: false,
    });
    expect(parseCliArgs(["pause", "--resume", "--json"])).toEqual({
      command: "pause",
      paused: false,
      port: undefined,
      json: true,
    });
  });

  test("rejects invalid commands, flags, ports, interact modes, and origins", () => {
    const invalidCases: string[][] = [
      ["unknown-cmd"],
      ["up", "--port", "0"],
      ["up", "--port", "70000"],
      ["up", "--port", "abc"],
      ["up", "--unknown-flag"],
      ["status", "extra-arg"],
      ["profile", "unknown"],
      ["profile", "create", "../escape"],
      ["token", "create"],
      ["token", "unknown"],
      ["allow", "cli_1", "default", "https://example.com", "--interact", "yolo"],
      ["allow", "cli_1", "default", "javascript:alert(1)"],
      ["allow", "cli_1", "default", "https://user:pass@example.com"],
      ["approvals", "approve"],
      ["mcp"],
      ["doctor", "--json=true"],
      ["doctor", "--fix-stale"],
      ["config", "unknown"],
      ["config", "get", "nonExistentKey"],
      ["config", "set", "relayUrl"],
      ["service", "restart"],
      ["update", "extra"],
      ["pair", "--ttl-hours", "0"],
      ["pair", "--ttl-hours", "99999"],
      ["pair", "--anon-key", "sb_secret_forbidden"],
      ["relay", "unknown"],
      ["blocked", "extra"],
      ["start", "--relay-secret", "should-never-exist"],
      ["start", "--relay-url", "http://insecure.example.com"],
      ["start", "--node-id", "Invalid_Upper"],
      ["up", "--tunnel", "invalid-provider"],
      ["up", "--public-url", "http://insecure.example.com"],
      ["up", "--public-url", "https://host.example.com/path"],
      ["token", "rotate"],
      ["profile", "attach", "p1", "--name", "No Target"],
      ["profile", "attach", "p1", "--name", "Bad CDP", "--cdp", "http://evil.example.com:9222"],
      ["profile", "attach", "p1", "--name", "Both", "--cdp", "http://127.0.0.1:9222", "--user-data-dir", "/tmp/a"],
      ["profile", "clear-cookies", "p1"],
      ["pause", "extra"],
    ];

    for (const argv of invalidCases) {
      let caught: unknown = null;
      try {
        parseCliArgs(argv);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(HansonError);
      expect((caught as HansonError).code).toBe("VALIDATION_ERROR");
    }
  });
});

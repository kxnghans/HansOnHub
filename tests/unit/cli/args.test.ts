import { describe, expect, test } from "bun:test";
import { CLI_VERSION, formatHelp, parseCliArgs } from "../../../src/cli/args";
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
    expect(CLI_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(formatHelp()).toContain("hansonhub up");
    expect(formatHelp()).toContain("hansonhub doctor");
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

    expect(parseCliArgs(["deny", "cli_123", "default", "http://127.0.0.1:8080/dashboard"])).toEqual({
      command: "deny",
      clientId: "cli_123",
      profileId: "default",
      origin: "http://127.0.0.1:8080",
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

    expect(parseCliArgs(["doctor", "--json", "--fix-stale", "--port", "4444"])).toEqual({
      command: "doctor",
      port: 4444,
      json: true,
      fixStale: true,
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
      foreground: true,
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
      ["relay", "unknown"],
      ["blocked", "extra"],
      ["start", "--relay-secret", "should-never-exist"],
      ["start", "--relay-url", "http://insecure.example.com"],
      ["start", "--node-id", "Invalid_Upper"],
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

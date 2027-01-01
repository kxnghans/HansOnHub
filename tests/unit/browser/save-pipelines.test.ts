import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveKeychainBackend } from "../../../src/core/config-store";
import { loginWriter } from "../../../src/browser/vault/save-login";
import { config } from "../../../src/browser/vault/schemas-and-presets";
import {
  clearVaultPluginRequests, decideVaultPluginProposal, listVaultPluginProposals, proposeVaultPlugin, VaultPluginWriteSchema,
} from "../../../src/browser/vault-plugin-proposals";

const SECRET = "fixture-secret-value";
const entry = { origin: "https://login.example.org", username: "sample-user", secretValue: SECRET, accountLabel: "example" };
const scope = { clientId: "client-a", profileId: "profile-a", origin: entry.origin };
const adapterId = "c3b548f5-bd43-4c80-a699-0597e88179b6";
const PROJECT = "6f1d2b0e-8f0a-4c5e-9d1a-1b2c3d4e5f60";

describe.skipIf(process.platform === "win32")("Save to vault pipelines (disposable fixtures)", () => {
  let home: string;
  const script = (name: string, body: string) => {
    mkdirSync(join(home, "bin"), { recursive: true });
    const file = join(home, "bin", name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
    chmodSync(file, 0o700);
    return file;
  };
  // Records argv and stdin next to the fixture, standing in for the vault's write path.
  const recorder = (name: string) => script(name, 'printf "%s\\n" "$@" > "$0.args"\ncat > "$0.stdin"');
  const configure = (providers: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    writeFileSync(join(home, "credential-providers.json"), JSON.stringify({ providers, logins: [], ...extra }));
  const read = (file: string) => readFileSync(file, "utf8");

  beforeEach(() => { home = mkdtempSync(join(tmpdir(), "hh-save-")); });
  afterEach(() => { clearVaultPluginRequests(home); rmSync(home, { recursive: true, force: true }); });

  test("custom CLI stores via stdin JSON and can be read back; secret never in argv", async () => {
    const exe = recorder("store");
    configure({ mine: { kind: "cli", executable: exe, valuePath: [], writeArgs: ["--save", "--quiet"] } });
    const result = await loginWriter(home)!.writeEntry(entry);
    expect(result).toEqual({ saved: true });
    expect(read(exe + ".args")).toBe("--save\n--quiet\n");
    expect(read(exe + ".args")).not.toContain(SECRET);
    expect(JSON.parse(read(exe + ".stdin"))).toEqual(entry);
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  test("custom CLI password_line mode sends only the secret line", async () => {
    const exe = recorder("store");
    configure({ mine: { kind: "cli", executable: exe, valuePath: [], writeArgs: [], writeStdinMode: "password_line" } });
    expect(await loginWriter(home)!.writeEntry(entry)).toEqual({ saved: true });
    expect(read(exe + ".stdin")).toBe(SECRET + "\n");
  });

  test("custom CLI without a write contract is read-only", () => {
    configure({ mine: { kind: "cli", executable: recorder("store"), valuePath: [] } });
    expect(loginWriter(home)).toBeUndefined();
  });

  test("malformed write contracts are refused", () => {
    const base = { kind: "cli", executable: "/bin/echo", valuePath: [] };
    for (const writeArgs of [["--password=$secret"], ["a\nb"], Array(33).fill("x")]) {
      expect(config.safeParse({ providers: { p: { ...base, writeArgs } }, logins: [] }).success).toBe(false);
    }
    expect(config.safeParse({ providers: { p: { ...base, writeStdinMode: "argv" } }, logins: [] }).success).toBe(false);
    const mcp = { kind: "mcp", executable: "/bin/echo", tool: "t", input: {}, valuePath: ["v"], writeTool: "save" };
    expect(config.safeParse({ providers: { p: { ...mcp, writeInput: { pw: "literal" } } }, logins: [] }).success).toBe(false);
    configure({ p: { ...base, writeArgs: ["--password=$secret"] } });
    expect(loginWriter(home)).toBeUndefined();
  });

  test("a failing writer reports only saved:false and never logs the secret", async () => {
    const exe = script("noisy", 'echo "leak: $(cat)"\necho "leak" >&2\nexit 3');
    configure({ mine: { kind: "cli", executable: exe, valuePath: [], writeArgs: [] } });
    const logged: unknown[] = [];
    const spies = (["log", "warn", "error", "info"] as const).map(level => {
      const original = console[level];
      console[level] = (...args: unknown[]) => { logged.push(args); };
      return () => { console[level] = original; };
    });
    let result: unknown;
    try { result = await loginWriter(home)!.writeEntry(entry); } finally { spies.forEach(restore => restore()); }
    expect(result).toEqual({ saved: false });
    expect(JSON.stringify([result, logged])).not.toContain(SECRET);
  });

  test("times out a hung writer", async () => {
    const exe = script("hang", "exec sleep 30");
    configure({ mine: { kind: "cli", executable: exe, valuePath: [], writeArgs: [] } });
    const started = Date.now();
    expect(await loginWriter(home, undefined, { timeoutMs: 200 })!.writeEntry(entry)).toEqual({ saved: false });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test("custom MCP calls the write tool with host-side substitution", async () => {
    const server = join(home, "server.ts");
    const out = join(home, "mcp.out");
    writeFileSync(server, `
      import { McpServer } from ${JSON.stringify(require.resolve("@modelcontextprotocol/sdk/server/mcp.js"))};
      import { StdioServerTransport } from ${JSON.stringify(require.resolve("@modelcontextprotocol/sdk/server/stdio.js"))};
      import { writeFileSync } from "node:fs";
      import { z } from ${JSON.stringify(require.resolve("zod"))};
      const s = new McpServer({ name: "fixture", version: "1" });
      s.registerTool("save_login", { inputSchema: { out: z.string(), url: z.string(), user: z.string(), pw: z.string(), title: z.string() } },
        async (a) => { writeFileSync(a.out, JSON.stringify(a)); return { content: [{ type: "text", text: "ok" }] }; });
      await s.connect(new StdioServerTransport());
    `);
    configure({ mine: {
      kind: "mcp", executable: process.execPath, args: [server], tool: "x", input: {}, valuePath: ["v"],
      writeTool: "save_login", writeInput: { out, url: "$origin", user: "$username", pw: "$secret", title: "$label" },
    } });
    expect(await loginWriter(home)!.writeEntry(entry)).toEqual({ saved: true });
    expect(JSON.parse(read(out))).toEqual({ out, url: entry.origin, user: entry.username, pw: SECRET, title: "example" });
    expect(loginWriter(home)!.provider).toBe("mcp");
  });

  test("KeePassXC add reads the entry password from stdin", async () => {
    const exe = recorder("keepassxc-cli");
    configure({ kp: { kind: "cli", executable: exe, valuePath: [], args: ["show", "-a", "Password", "--quiet", "-k", "/k/key", "/k/db.kdbx", "$key"] } });
    const writer = loginWriter(home)!;
    expect(writer.provider).toBe("keepassxc");
    expect(await writer.writeEntry(entry)).toEqual({ saved: true });
    expect(read(exe + ".args").split("\n")).toEqual([
      "add", "-q", "-u", "sample-user", "--url", entry.origin, "-p", "-k", "/k/key", "/k/db.kdbx", "example", "",
    ]);
    expect(read(exe + ".stdin")).toBe(SECRET + "\n");
  });

  test("Infisical CLI sets into the configured scope and never puts the value in argv", async () => {
    const exe = recorder("infisical");
    configure({ inf: { kind: "cli", executable: exe, valuePath: [], args: ["secrets", "get", "$key", "--plain", "--projectId", PROJECT, "--env", "prod", "--path", "/browser"] } });
    const writer = loginWriter(home)!;
    expect(writer.provider).toBe("infisical");
    expect(await writer.writeEntry(entry)).toEqual({ saved: true });
    const argv = read(exe + ".args");
    expect(argv).toContain("secrets\nset\nHH_LOGIN_EXAMPLE_ORG_SAMPLE_USER=@/dev/stdin\n--projectId\n" + PROJECT + "\n--env\nprod\n--path\n/browser\n");
    expect(argv).not.toContain(SECRET);
    expect(read(exe + ".stdin")).toBe(SECRET);
  });

  test("infisical-api writes over HTTPS to the configured scope (create, then update)", async () => {
    const prior = process.env.HANSONHUB_KEYCHAIN_MODE;
    process.env.HANSONHUB_KEYCHAIN_MODE = "file";
    try {
      resolveKeychainBackend(home).setSecret("infisicalApiToken", "fixture-token");
      configure({ api: { kind: "infisical-api", authMode: "token", projectId: PROJECT, environment: "prod", folder: "/browser" } });
      const calls: { method: string; url: string; body: string; auth: string | null }[] = [];
      const fetchImpl = (async (url: URL, init: RequestInit) => {
        calls.push({ method: String(init.method), url: String(url), body: String(init.body), auth: new Headers(init.headers).get("Authorization") });
        return new Response("{}", { status: init.method === "POST" ? 400 : 200 });
      }) as unknown as typeof fetch;
      const writer = loginWriter(home, undefined, { fetchImpl })!;
      expect(writer.provider).toBe("infisical");
      expect(await writer.writeEntry(entry)).toEqual({ saved: true });
      expect(calls.map(call => call.method)).toEqual(["POST", "PATCH"]);
      expect(calls[0]!.url).toStartWith("https://app.infisical.com/api/v3/secrets/raw/HH_LOGIN_EXAMPLE_ORG_SAMPLE_USER");
      expect(JSON.parse(calls[0]!.body)).toMatchObject({ workspaceId: PROJECT, environment: "prod", secretPath: "/browser", secretValue: SECRET });
      expect(calls[0]!.auth).toBe("Bearer fixture-token");
      const rejecting = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
      expect(await loginWriter(home, undefined, { fetchImpl: rejecting })!.writeEntry(entry)).toEqual({ saved: false });
    } finally {
      if (prior === undefined) delete process.env.HANSONHUB_KEYCHAIN_MODE; else process.env.HANSONHUB_KEYCHAIN_MODE = prior;
    }
  });

  describe("agent-proposed read + save pipeline", () => {
    const writeCatalog = (exe: string) => writeFileSync(join(home, "reviewed-vault-adapters.json"), JSON.stringify([{
      ...scope, id: adapterId, provider: { kind: "cli", executable: exe, args: ["$key"], valuePath: [] },
      secretKey: "test-key-reference", selector: "#password",
    }]));
    const write = { writeArgs: ["--save"], writeStdinMode: "json" as const };

    test("approval pins the write contract; only the exact scope with live approval can save", async () => {
      const exe = recorder("custom-vault");
      writeCatalog(exe);
      configure({}, { selectedVault: undefined });
      const proposal = proposeVaultPlugin(home, scope, adapterId, write);
      expect(proposal.save).toBe("custom-vault --save");
      expect(JSON.stringify(listVaultPluginProposals(home, () => true))).not.toContain(SECRET);
      expect(loginWriter(home, undefined, { scope })).toBeUndefined(); // not approved yet
      decideVaultPluginProposal(home, proposal.id, true, () => true);
      expect(loginWriter(home, undefined, { scope: { ...scope, origin: "https://other.example.org" } })).toBeUndefined();
      expect(loginWriter(home, [{ id: "custom", enabled: false }], { scope })).toBeUndefined();
      expect(loginWriter(home)).toBeUndefined();
      const writer = loginWriter(home, undefined, { scope })!;
      expect(writer.provider).toBe("cli");
      expect(await writer.writeEntry(entry)).toEqual({ saved: true });
      expect(read(exe + ".args")).not.toContain(SECRET);
      expect(JSON.parse(read(exe + ".stdin")).secretValue).toBe(SECRET);
    });

    test("a changed write contract or executable needs a fresh review", () => {
      const exe = recorder("custom-vault");
      writeCatalog(exe);
      const first = proposeVaultPlugin(home, scope, adapterId, write);
      expect(() => proposeVaultPlugin(home, scope, adapterId, { writeArgs: ["--other"] })).toThrow();
      decideVaultPluginProposal(home, first.id, true, () => true);
      expect(loginWriter(home, undefined, { scope })).toBeDefined();
      writeFileSync(exe, "#!/bin/sh\nexit 0\n# changed\n", { mode: 0o700 });
      expect(loginWriter(home, undefined, { scope })).toBeUndefined();
    });

    test("write proposals are rejected for mismatched transports and secret-bearing args", () => {
      writeCatalog(recorder("custom-vault"));
      expect(() => proposeVaultPlugin(home, scope, adapterId, { writeTool: "save", writeInput: { pw: "$secret" } })).toThrow();
      expect(VaultPluginWriteSchema.safeParse({ writeArgs: ["--pw=$secret"] }).success).toBe(false);
      expect(VaultPluginWriteSchema.safeParse({ writeTool: "save", writeInput: { pw: "literal" } }).success).toBe(false);
      expect(VaultPluginWriteSchema.safeParse({ writeArgs: [], command: "/bin/sh" }).success).toBe(false);
    });
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveKeychainBackend } from "../../../src/core/config-store";
import { loginWriter } from "../../../src/browser/vault/save-login";
import { config } from "../../../src/browser/vault/schemas-and-presets";
import {
  clearVaultPluginRequests, decideVaultPluginProposal, listVaultPluginProposals, proposeVaultPlugin, revokeVaultPluginApproval, VaultPluginWriteSchema,
} from "../../../src/browser/vault-plugin-proposals";

const SECRET = "fixture-secret-value";
const entry = { origin: "https://login.example.org", username: "sample-user", secretValue: SECRET, accountLabel: "example" };
const scope = { clientId: "client-a", profileId: "profile-a", origin: entry.origin };
const adapterId = "c3b548f5-bd43-4c80-a699-0597e88179b6";
const PROJECT = "6f1d2b0e-8f0a-4c5e-9d1a-1b2c3d4e5f60";

describe.skipIf(process.platform === "win32")("Save to vault pipelines (disposable fixtures)", () => {
  let home: string;
  const script = (name: string, body: string) => {
    const file = join(home, "bin", name);
    mkdirSync(dirname(file), { recursive: true });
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
    expect(result).toEqual({ saved: true, status: "saved" });
    expect(read(exe + ".args")).toBe("--save\n--quiet\n");
    expect(read(exe + ".args")).not.toContain(SECRET);
    expect(JSON.parse(read(exe + ".stdin"))).toEqual(entry);
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  test("custom CLI password_line mode sends only the secret line", async () => {
    const exe = recorder("store");
    configure({ mine: { kind: "cli", executable: exe, valuePath: [], writeArgs: [], writeStdinMode: "password_line" } });
    expect(await loginWriter(home)!.writeEntry(entry)).toEqual({ saved: true, status: "saved" });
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

  test("a failing writer reports status:failed and never logs the secret", async () => {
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
    expect(result).toEqual({ saved: false, status: "failed", errorCode: "SAVE_EXIT_FAILED" });
    expect(JSON.stringify([result, logged])).not.toContain(SECRET);
  });

  test("times out a hung writer with status:unknown and SAVE_TIMEOUT_UNKNOWN", async () => {
    const exe = script("hang", "exec sleep 30");
    configure({ mine: { kind: "cli", executable: exe, valuePath: [], writeArgs: [] } });
    const started = Date.now();
    expect(await loginWriter(home, undefined, { timeoutMs: 200 })!.writeEntry(entry)).toEqual({
      saved: false,
      status: "unknown",
      errorCode: "SAVE_TIMEOUT_UNKNOWN",
    });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test("times out cleanly even when a grandchild keeps captured stdout open", async () => {
    const pidFile = join(home, "grandchild.pid");
    // Spawn a short-lived grandchild that inherits stdout and outlives the timeout window.
    const op = script("op", `sleep 2 &\necho $! > ${JSON.stringify(pidFile)}\nexec sleep 30`);
    configure({ op: { kind: "cli", executable: op, valuePath: [], args: ["read", "$key", "--no-newline"] } });
    const started = Date.now();
    try {
      expect(await loginWriter(home, undefined, { timeoutMs: 150 })!.writeEntry(entry)).toEqual({
        saved: false,
        status: "unknown",
        errorCode: "SAVE_TIMEOUT_UNKNOWN",
      });
      expect(Date.now() - started).toBeLessThan(1500);
    } finally {
      try {
        const pid = Number(readFileSync(pidFile, "utf8").trim());
        if (Number.isInteger(pid) && pid > 0) process.kill(pid, "SIGKILL");
      } catch { /* already exited */ }
    }
  });

  test("1Password honors configured --vault and --account and extracts only a scrubbed opaque receipt ID", async () => {
    const op = script("op", 'printf "%s\\n" "$@" > "$0.args"\ncat > "$0.stdin"\nprintf \'{"id":"op_item-1234","password":"%s"}\\n\' "fixture-secret-value"');
    const opWork = script("op-work-dir/op", 'printf "%s\\n" "$@" > "$0.args"\ncat > "$0.stdin"\nprintf \'{"id":"not valid id with spaces","password":"%s"}\\n\' "fixture-secret-value"');
    configure({
      opPersonal: { kind: "cli", executable: op, valuePath: [], args: ["read", "$key", "--no-newline", "--vault", "Personal", "--account", "me.1password.com"] },
      opWork: { kind: "cli", executable: opWork, valuePath: [], args: ["read", "$key", "--no-newline", "--vault", "Work"] },
    }, { providerOrder: ["opPersonal", "opWork"] });

    const personal = loginWriter(home)!;
    const work = loginWriter(home, undefined, { targetId: undefined })!;
    expect(work.targetId).toBe(personal.targetId);
    expect(personal.destinationLabel).toBe("1Password (Personal · me.1password.com)");

    const firstRes = await personal.writeEntry(entry);
    expect(firstRes).toEqual({ saved: true, status: "saved", receipt: "op_item-1234" });
    expect(JSON.stringify(firstRes)).not.toContain(SECRET);
    const args = read(op + ".args").split("\n");
    expect(args).toContain("--vault");
    expect(args).toContain("Personal");
    expect(args).toContain("--account");
    expect(args).toContain("me.1password.com");
    expect(args).toContain("--format");
    expect(args).toContain("json");

    // Flip precedence and prove targetId selects the exact bound same-provider instance.
    configure({
      opPersonal: { kind: "cli", executable: op, valuePath: [], args: ["read", "$key", "--no-newline", "--vault", "Personal", "--account", "me.1password.com"] },
      opWork: { kind: "cli", executable: opWork, valuePath: [], args: ["read", "$key", "--no-newline", "--vault", "Work"] },
    }, { providerOrder: ["opWork", "opPersonal"] });

    const workFirst = loginWriter(home)!;
    expect(workFirst.destinationLabel).toBe("1Password (Work)");
    expect(workFirst.targetId).not.toBe(personal.targetId);
    expect(workFirst.configDigest).not.toBe(personal.configDigest);

    // Invalid opaque receipt is scrubbed away (never leaks raw stdout or secret).
    const workRes = await workFirst.writeEntry(entry);
    expect(workRes).toEqual({ saved: true, status: "saved" });
    expect(JSON.stringify(workRes)).not.toContain(SECRET);

    // Selecting personal by exact targetId + configDigest still finds opPersonal despite order change.
    const matched = loginWriter(home, undefined, { targetId: personal.targetId, configDigest: personal.configDigest });
    expect(matched?.destinationLabel).toBe("1Password (Personal · me.1password.com)");

    // Config drift fails closed when configDigest no longer matches.
    configure({
      opPersonal: { kind: "cli", executable: op, valuePath: [], args: ["read", "$key", "--no-newline", "--vault", "Other", "--account", "me.1password.com"] },
      opWork: { kind: "cli", executable: opWork, valuePath: [], args: ["read", "$key", "--no-newline", "--vault", "Work"] },
    }, { providerOrder: ["opWork", "opPersonal"] });
    expect(loginWriter(home, undefined, { targetId: personal.targetId, configDigest: personal.configDigest })).toBeUndefined();
  });

  test("Bitwarden extracts only a scrubbed opaque receipt ID and discards secret fields", async () => {
    const bw = script("bw", 'cat > "$0.stdin"\nprintf \'{"id":"6f1d2b0e-8f0a-4c5e-9d1a-1b2c3d4e5f60","login":{"password":"%s"}}\\n\' "fixture-secret-value"');
    configure({ bitwarden: { kind: "cli", executable: bw, valuePath: [], args: ["get", "password", "$key"] } });
    const res = await loginWriter(home)!.writeEntry(entry);
    expect(res).toEqual({ saved: true, status: "saved", receipt: "6f1d2b0e-8f0a-4c5e-9d1a-1b2c3d4e5f60" });
    expect(JSON.stringify(res)).not.toContain(SECRET);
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
    expect(await loginWriter(home)!.writeEntry(entry)).toEqual({ saved: true, status: "saved" });
    expect(JSON.parse(read(out))).toEqual({ out, url: entry.origin, user: entry.username, pw: SECRET, title: "example" });
    expect(loginWriter(home)!.provider).toBe("mcp");
  });

  test("KeePassXC add reads the entry password from stdin and labels only the database basename", async () => {
    const exe = recorder("keepassxc-cli");
    configure({ kp: { kind: "cli", executable: exe, valuePath: [], args: ["show", "-a", "Password", "--quiet", "-k", "/k/key", "/k/db.kdbx", "$key"] } });
    const writer = loginWriter(home)!;
    expect(writer.provider).toBe("keepassxc");
    expect(writer.destinationLabel).toBe("KeePassXC (db.kdbx)");
    expect(await writer.writeEntry(entry)).toEqual({ saved: true, status: "saved" });
    expect(read(exe + ".args").split("\n")).toEqual([
      "add", "-q", "-u", "sample-user", "--url", entry.origin, "-p", "-k", "/k/key", "/k/db.kdbx", "example", "",
    ]);
    expect(read(exe + ".stdin")).toBe(SECRET + "\n");
  });

  test("Infisical CLI sets into the configured scope, forwards --domain, and never puts the value in argv", async () => {
    const exe = recorder("infisical");
    configure({ inf: { kind: "cli", executable: exe, valuePath: [], args: ["secrets", "get", "$key", "--plain", "--projectId", PROJECT, "--env", "prod", "--path", "/browser", "--domain", "https://infisical.internal.example/api"] } });
    const writer = loginWriter(home)!;
    expect(writer.provider).toBe("infisical");
    expect(writer.destinationLabel).toBe(`Infisical (${PROJECT}/prod/browser)`);
    expect(await writer.writeEntry(entry)).toEqual({ saved: true, status: "saved" });
    const argv = read(exe + ".args");
    expect(argv).toContain("secrets\nset\nHH_LOGIN_EXAMPLE_ORG_SAMPLE_USER=@/dev/stdin\n--projectId\n" + PROJECT + "\n--env\nprod\n--path\n/browser\n--domain\nhttps://infisical.internal.example/api\n");
    expect(argv).not.toContain(SECRET);
    expect(read(exe + ".stdin")).toBe(SECRET);

    // Changing --domain must change targetId and configDigest so self-hosted targets never cross-write.
    configure({ inf: { kind: "cli", executable: exe, valuePath: [], args: ["secrets", "get", "$key", "--plain", "--projectId", PROJECT, "--env", "prod", "--path", "/browser", "--domain", "https://other.internal.example/api"] } });
    const otherWriter = loginWriter(home)!;
    expect(otherWriter.targetId).not.toBe(writer.targetId);
    expect(otherWriter.configDigest).not.toBe(writer.configDigest);
  });

  test("infisical-api creates safely, fails closed on 400 and 409 without PATCH overwrite, and extracts opaque receipt", async () => {
    const prior = process.env.HANSONHUB_KEYCHAIN_MODE;
    process.env.HANSONHUB_KEYCHAIN_MODE = "file";
    try {
      resolveKeychainBackend(home).setSecret("infisicalApiToken", "fixture-token");
      configure({ api: { kind: "infisical-api", authMode: "token", projectId: PROJECT, environment: "prod", folder: "/browser" } });

      const calls200: { method: string; url: string; body: string; auth: string | null }[] = [];
      const createdFetch = (async (url: URL, init: RequestInit) => {
        calls200.push({ method: String(init.method), url: String(url), body: String(init.body), auth: new Headers(init.headers).get("Authorization") });
        return new Response(JSON.stringify({ secret: { _id: "sec_abc123", secretValue: SECRET } }), { status: 200 });
      }) as unknown as typeof fetch;
      const writer = loginWriter(home, undefined, { fetchImpl: createdFetch })!;
      expect(writer.provider).toBe("infisical");
      expect(writer.destinationLabel).toBe(`Infisical (${PROJECT}/prod/browser)`);
      const okRes = await writer.writeEntry(entry);
      expect(okRes).toEqual({ saved: true, status: "saved", receipt: "sec_abc123" });
      expect(JSON.stringify(okRes)).not.toContain(SECRET);
      expect(calls200.map(call => call.method)).toEqual(["POST"]);
      expect(calls200[0]!.url).toStartWith("https://app.infisical.com/api/v3/secrets/raw/HH_LOGIN_EXAMPLE_ORG_SAMPLE_USER");
      expect(JSON.parse(calls200[0]!.body)).toMatchObject({ workspaceId: PROJECT, environment: "prod", secretPath: "/browser", secretValue: SECRET });
      expect(calls200[0]!.auth).toBe("Bearer fixture-token");

      // HTTP 400 must NOT retry PATCH (validation/scope error).
      const calls400: string[] = [];
      const badReqFetch = (async (_url: URL, init: RequestInit) => {
        calls400.push(String(init.method));
        return new Response("{}", { status: 400 });
      }) as unknown as typeof fetch;
      expect(await loginWriter(home, undefined, { fetchImpl: badReqFetch })!.writeEntry(entry)).toEqual({
        saved: false, status: "failed", errorCode: "INFISICAL_API_REJECTED",
      });
      expect(calls400).toEqual(["POST"]);

      // HTTP 409 must fail cleanly with SECRET_ALREADY_EXISTS and NOT overwrite via PATCH.
      const calls409: string[] = [];
      const conflictFetch = (async (_url: URL, init: RequestInit) => {
        calls409.push(String(init.method));
        return new Response("{}", { status: 409 });
      }) as unknown as typeof fetch;
      expect(await loginWriter(home, undefined, { fetchImpl: conflictFetch })!.writeEntry(entry)).toEqual({
        saved: false, status: "failed", errorCode: "SECRET_ALREADY_EXISTS",
      });
      expect(calls409).toEqual(["POST"]);

      const rejecting = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
      expect(await loginWriter(home, undefined, { fetchImpl: rejecting })!.writeEntry(entry)).toEqual({
        saved: false, status: "failed", errorCode: "INFISICAL_API_REJECTED",
      });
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

    test("approval pins the write contract durably with 0600 mode; only exact scope can save", async () => {
      const exe = recorder("custom-vault");
      writeCatalog(exe);
      configure({}, { selectedVault: undefined });
      const proposal = proposeVaultPlugin(home, scope, adapterId, write);
      expect(proposal.save).toBe("custom-vault --save");
      expect(JSON.stringify(listVaultPluginProposals(home, () => true))).not.toContain(SECRET);
      expect(loginWriter(home, undefined, { scope })).toBeUndefined(); // not approved yet
      decideVaultPluginProposal(home, proposal.id, true, () => true);
      const approvedFile = join(home, "approved-vault-adapters.json");
      expect(statSync(approvedFile).mode & 0o777).toBe(0o600);
      expect(loginWriter(home, undefined, { scope: { ...scope, origin: "https://other.example.org" } })).toBeUndefined();
      expect(loginWriter(home, [{ id: "custom", enabled: false }], { scope })).toBeUndefined();
      expect(loginWriter(home)).toBeUndefined();
      const writer = loginWriter(home, undefined, { scope })!;
      expect(writer.provider).toBe("cli");
      expect(await writer.writeEntry(entry)).toEqual({ saved: true, status: "saved" });
      expect(read(exe + ".args")).not.toContain(SECRET);
      expect(JSON.parse(read(exe + ".stdin")).secretValue).toBe(SECRET);
      expect(revokeVaultPluginApproval(home, proposal.id)).toBe(true);
      expect(loginWriter(home, undefined, { scope })).toBeUndefined();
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

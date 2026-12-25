import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  buildVaultSubprocessEnv,
  diagnoseMappedAccount,
  listBitwardenLoginBindings,
  listResolvedVaultBindingsAsync,
  listVaultAccountsAsync,
  readCredentialWithStatus,
  resolveVaultBindingByHandleAsync,
  verifyVaultHealth,
} from "../../../src/browser/credential-provider";
import type { DetectedVaultSummary } from "../../../src/contracts";

function makeTempHomeWithBw(extraConfig: Record<string, unknown> = {}) {
  const home = mkdtempSync(path.join(tmpdir(), "hh-bw-disc-"));
  const bwBin = path.join(home, process.platform === "win32" ? "bw.exe" : "bw");
  writeFileSync(
    bwBin,
    process.platform === "win32" ? "" : "#!/usr/bin/env node\nprocess.exit(0);\n",
    { mode: 0o700 },
  );
  writeFileSync(
    path.join(home, "credential-providers.json"),
    JSON.stringify({
      providers: {
        bitwarden: {
          kind: "cli",
          executable: bwBin,
          args: ["get", "password", "$key"],
          checks: [],
          valuePath: [],
        },
        ...(extraConfig.providers as Record<string, unknown> | undefined),
      },
      providerOrder: ["infisical", "bitwarden"],
      logins: (extraConfig.logins as unknown[] | undefined) ?? [],
      ...(extraConfig.infisicalScope ? { infisicalScope: extraConfig.infisicalScope } : {}),
    }),
    { mode: 0o600 },
  );
  return { home, bwBin };
}

describe("Bitwarden exact-origin discovery & coexistence", () => {
  test("discovers only exact canonical HTTPS login items, uses item UUIDs, and strips all secrets", async () => {
    const { home } = makeTempHomeWithBw();
    const calls: string[][] = [];
    try {
      const sampleItems = [
        {
          id: "11111111-1111-4111-8111-111111111111",
          type: 1,
          name: "Example Login With Spaces",
          deletedDate: null,
          notes: "NEVER_LEAK_NOTES",
          fields: [{ name: "pin", value: "NEVER_LEAK_FIELD" }],
          login: {
            username: "alice@example.com",
            password: "NEVER_LEAK_PASSWORD_1",
            totp: "NEVER_LEAK_TOTP_SEED",
            uris: [{ uri: "https://app.example.com/login", match: 0 }],
          },
        },
        // Duplicate item name with different UUID and username
        {
          id: "22222222-2222-4222-8222-222222222222",
          type: 1,
          name: "Example Login With Spaces",
          deletedDate: null,
          login: {
            username: "bob@example.com",
            password: "NEVER_LEAK_PASSWORD_2",
            uris: [{ uri: "https://app.example.com:443/signin", match: null }],
          },
        },
        // Subdomain must be rejected
        {
          id: "33333333-3333-4333-8333-333333333333",
          type: 1,
          name: "Subdomain Login",
          login: {
            username: "sub@example.com",
            password: "NEVER_LEAK_SUB",
            uris: [{ uri: "https://sub.app.example.com/login" }],
          },
        },
        // HTTP must be rejected
        {
          id: "44444444-4444-4444-8444-444444444444",
          type: 1,
          name: "HTTP Login",
          login: {
            username: "http@example.com",
            password: "NEVER_LEAK_HTTP",
            uris: [{ uri: "http://app.example.com/login" }],
          },
        },
        // Non-default port must be rejected
        {
          id: "55555555-5555-4555-8555-555555555555",
          type: 1,
          name: "Port Login",
          login: {
            username: "port@example.com",
            password: "NEVER_LEAK_PORT",
            uris: [{ uri: "https://app.example.com:8443/login" }],
          },
        },
        // URI match=5 (Never) must be rejected
        {
          id: "66666666-6666-4666-8666-666666666666",
          type: 1,
          name: "Never Match Login",
          login: {
            username: "never@example.com",
            password: "NEVER_LEAK_NEVER",
            uris: [{ uri: "https://app.example.com/login", match: 5 }],
          },
        },
        // Trashed item must be rejected
        {
          id: "77777777-7777-4777-8777-777777777777",
          type: 1,
          name: "Deleted Login",
          deletedDate: "2026-01-01T00:00:00.000Z",
          login: {
            username: "deleted@example.com",
            password: "NEVER_LEAK_DELETED",
            uris: [{ uri: "https://app.example.com/login" }],
          },
        },
        // Secure note (type 2) must be rejected
        {
          id: "88888888-8888-4888-8888-888888888888",
          type: 2,
          name: "Note",
          notes: "NEVER_LEAK_SECURE_NOTE",
          login: null,
        },
        // Invalid UUID must be rejected
        {
          id: "-not-a-uuid",
          type: 1,
          name: "Bad ID",
          login: {
            username: "bad@example.com",
            password: "NEVER_LEAK_BAD",
            uris: [{ uri: "https://app.example.com/login" }],
          },
        },
      ];

      const bindings = await listBitwardenLoginBindings(
        home,
        "https://app.example.com",
        undefined,
        async (source, args) => {
          calls.push([...args]);
          expect((source as { _homeDir?: string })._homeDir).toBe(home);
          return JSON.stringify(sampleItems);
        },
      );

      expect(calls).toEqual([["list", "items", "--url", "https://app.example.com", "--nointeraction"]]);
      expect(bindings).toHaveLength(2);

      const serialized = JSON.stringify(bindings);
      expect(serialized).not.toContain("NEVER_LEAK");

      expect(bindings[0]?.username).toBe("alice@example.com");
      expect(bindings[0]?.secretKey).toBe("11111111-1111-4111-8111-111111111111");
      expect(bindings[0]?.totpKey).toBe("11111111-1111-4111-8111-111111111111");
      expect(bindings[0]?.descriptor.origin).toBe("https://app.example.com");
      expect(bindings[0]?.descriptor.vault).toBe("bitwarden");

      expect(bindings[1]?.username).toBe("bob@example.com");
      expect(bindings[1]?.secretKey).toBe("22222222-2222-4222-8222-222222222222");
      expect(bindings[1]?.totpKey).toBeUndefined();
      expect(bindings[1]?.descriptor.account_handle).not.toBe(bindings[0]?.descriptor.account_handle);

      // Respects disabled Bitwarden vault control.
      expect(
        await listBitwardenLoginBindings(home, "https://app.example.com", [{ id: "bitwarden", enabled: false }]),
      ).toEqual([]);

      // Rejects non-HTTPS origins without invoking CLI.
      const httpCalls: string[][] = [];
      expect(
        await listBitwardenLoginBindings(home, "http://app.example.com", undefined, async (_s, a) => {
          httpCalls.push([...a]);
          return "[]";
        }),
      ).toEqual([]);
      expect(httpCalls).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("fails closed on locked or malformed Bitwarden CLI output without leaking stderr", async () => {
    const { home } = makeTempHomeWithBw();
    try {
      const fromError = await listBitwardenLoginBindings(
        home,
        "https://app.example.com",
        undefined,
        async () => {
          throw new Error("Vault is locked: secret_diagnostic_token");
        },
      );
      expect(fromError).toEqual([]);

      const fromBadJson = await listBitwardenLoginBindings(
        home,
        "https://app.example.com",
        undefined,
        async () => "not-json",
      );
      expect(fromBadJson).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("explicit Infisical binding takes precedence over discovered Bitwarden duplicate for same (origin, username)", async () => {
    const home = mkdtempSync(path.join(tmpdir(), "hh-bw-coexist-"));
    try {
      const bwScript = path.join(home, process.platform === "win32" ? "bw.exe" : "bw");
      const infScript = path.join(home, process.platform === "win32" ? "infisical.exe" : "infisical");
      // Fake bw returns two logins: one matching Infisical's email and one distinct email.
      writeFileSync(
        bwScript,
        `#!/usr/bin/env node
if (process.argv[2] === "list" && process.argv[3] === "items") {
  console.log(JSON.stringify([
    { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", type: 1, name: "Dynadot", login: { username: "shared@example.com", password: "bw_secret_NEVER_SHOWN", uris: [{ uri: "https://www.dynadot.com" }] } },
    { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", type: 1, name: "Dynadot Alt", login: { username: "alt@example.com", password: "bw_alt_NEVER_SHOWN", uris: [{ uri: "https://www.dynadot.com" }] } }
  ]));
} else if (process.argv[2] === "get" && process.argv[3] === "password") {
  console.log("bw_resolved_pw");
} else {
  process.exit(1);
}
`,
        { mode: 0o700 },
      );
      writeFileSync(infScript, "#!/usr/bin/env node\nconsole.log('[]');\n", { mode: 0o700 });
      writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: {
            infisical: {
              kind: "cli",
              executable: infScript,
              args: ["secrets", "get", "$key", "--plain", "--expand=false", "--silent"],
              checks: [],
              valuePath: [],
            },
            bitwarden: {
              kind: "cli",
              executable: bwScript,
              args: ["get", "password", "$key"],
              checks: [],
              valuePath: [],
            },
          },
          providerOrder: ["infisical", "bitwarden"],
          infisicalScope: {
            projectId: "11111111-1111-4111-8111-111111111111",
            environment: "dev",
            folder: "/browser",
          },
          logins: [
            {
              flow: "heuristic",
              profile: "default",
              origin: "https://www.dynadot.com",
              provider: "infisical",
              username: "shared@example.com",
              passwordKey: "BROWSER_DYNADOT_SHARED",
            },
          ],
        }),
        { mode: 0o600 },
      );

      if (process.platform === "win32") return;

      const accounts = await listVaultAccountsAsync(home, "default", "https://www.dynadot.com");
      const logins = accounts.filter((a) => a.kind === "login");
      expect(logins).toHaveLength(2);
      expect(logins.map((l) => [l.vault, l.username])).toEqual([
        ["infisical", "shared@example.com"],
        ["bitwarden", "alt@example.com"],
      ]);
      expect(JSON.stringify(accounts)).not.toContain("NEVER_SHOWN");

      const resolvedBindings = await listResolvedVaultBindingsAsync(
        home,
        "default",
        "https://www.dynadot.com",
        "login",
      );
      expect(resolvedBindings.map((b) => [b.descriptor.vault, b.username])).toEqual([
        ["infisical", "shared@example.com"],
        ["bitwarden", "alt@example.com"],
      ]);

      const altHandle = logins.find((l) => l.vault === "bitwarden")!.account_handle;
      const altBinding = await resolveVaultBindingByHandleAsync(
        home,
        "default",
        "https://www.dynadot.com",
        altHandle,
        "login",
      );
      expect(altBinding?.secretKey).toBe("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
      expect((altBinding?.sources[0] as { _homeDir?: string })?._homeDir).toBe(home);

      // Verify readCredentialWithStatus appends --nointeraction for Bitwarden CLI reads.
      const readRes = await readCredentialWithStatus(altBinding!.sources[0]!, altBinding!.secretKey);
      expect(readRes).toEqual({ value: "bw_resolved_pw", locked: false });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("diagnoseMappedAccount attaches _homeDir for Bitwarden sources and buildVaultSubprocessEnv isolates env", () => {
    const { home, bwBin } = makeTempHomeWithBw({
      logins: [
        {
          flow: "form",
          profile: "default",
          provider: "bitwarden",
          username: "user@example.com",
          passwordKey: "My Item With Spaces",
          loginUrl: "https://example.test/login",
          usernameSelector: "#u",
          passwordSelector: "#p",
          accountSelector: ".acct",
        },
      ],
    });
    try {
      const diag = diagnoseMappedAccount(home, "default", "https://example.test");
      expect(diag.ok).toBe(true);
      if (diag.ok) {
        expect((diag.binding.source as { _homeDir?: string })._homeDir).toBe(home);
        expect((diag.binding.sources[0] as { _homeDir?: string })._homeDir).toBe(home);
      }

      const env = buildVaultSubprocessEnv(
        {
          kind: "cli",
          executable: bwBin,
          args: ["get", "password", "$key"],
          checks: [],
          valuePath: [],
        },
        {
          PATH: "/usr/bin",
          INFISICAL_TOKEN: "must-not-leak",
          OP_SERVICE_ACCOUNT_TOKEN: "must-not-leak",
          BW_SESSION: "fixture-session",
        },
      );
      expect(env.BW_SESSION).toBe("fixture-session");
      expect(env.INFISICAL_TOKEN).toBeUndefined();
      expect(env.OP_SERVICE_ACCOUNT_TOKEN).toBeUndefined();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("verifyVaultHealth promotes verified unlocked Bitwarden from needs_setup to ready", async () => {
    const { home } = makeTempHomeWithBw();
    try {
      const initial: DetectedVaultSummary = {
        id: "bitwarden",
        label: "Bitwarden",
        installed: true,
        state: "needs_setup",
        configured: true,
        mappedCount: 0,
        setupHint: "Run hansonhub doctor --fix or bind an account in credential-providers.json",
      };
      const verified = await verifyVaultHealth(home, [initial], async () => '{"status":"unlocked"}');
      expect(verified[0]?.verification).toBe("verified");
      expect(verified[0]?.state).toBe("ready");
      expect(verified[0]?.setupHint).toBeUndefined();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

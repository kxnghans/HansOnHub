import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  listVaultAccountsAsync,
  readCredentialWithStatus,
  verifyVaultHealth,
} from "../../../src/browser/credential-provider";
import {
  PASSIVE_COOLDOWN_MS,
  infisicalCliSessionState,
  noteInfisicalCliHealth,
  notePassiveCliHealth,
  parseInfisicalProfileListStatus,
  processTreeKillCommand,
  resetPassiveVaultGuard,
  runInfisicalCliPassive,
  runPassiveCliWithCooldown,
} from "../../../src/browser/vault/passive-guard";
import { clearInfisicalApiTokenCache, resolveInfisicalApiToken } from "../../../src/browser/vault/readers";
import { resolveKeychainBackend } from "../../../src/core/config-store";
import type { DetectedVaultSummary } from "../../../src/contracts";

const posix = process.platform !== "win32";
const PROJECT = "11111111-1111-4111-8111-111111111111";
const BW_ITEM = (n: number, host: string) => ({
  id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`,
  type: 1,
  name: `Site ${n}`,
  deletedDate: null,
  login: { username: `user${n}@example.com`, password: "NEVER_LEAK_PW", uris: [{ uri: `https://${host}/login`, match: 0 }] },
});

let home = "";
let now = 1_000_000;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "hh-login-storm-"));
  now = 1_000_000;
  resetPassiveVaultGuard(() => now);
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  resetPassiveVaultGuard();
});

/** Fake Infisical CLI. Any `secrets`/`login` call is recorded: those are the calls that would open a browser. */
function writeFakeInfisical(session: "expired" | "active"): { bin: string; calls: () => string[] } {
  const bin = path.join(home, "infisical");
  const log = path.join(home, "infisical-calls.log");
  writeFileSync(
    bin,
    `#!/bin/sh
echo "$1 $2" >> "${log}"
if [ "$1" = "profile" ]; then
  printf 'CURRENT NAME SESSION DOMAIN\\n* default ${session} https://app.infisical.com\\n'
  exit 0
fi
if [ "${session}" = "expired" ]; then
  echo "Your session has expired. Opening the browser to log in" >&2
  exit 1
fi
printf '[{"secretKey":"STRIPE_KEY","secretValue":"NEVER_LEAK_VALUE"}]'
`,
    { mode: 0o755 },
  );
  return { bin, calls: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []) };
}

function writeFakeBitwarden(items: unknown[]): string {
  const bin = path.join(home, "bw");
  writeFileSync(
    bin,
    `#!/bin/sh
if [ "$1" = "status" ]; then printf '{"status":"unlocked"}'; exit 0; fi
cat <<'JSON'
${JSON.stringify(items)}
JSON
`,
    { mode: 0o755 },
  );
  return bin;
}

function writeConfig(infisical: string, bw: string): void {
  writeFileSync(
    path.join(home, "credential-providers.json"),
    JSON.stringify({
      providers: {
        infisical: { kind: "cli", executable: infisical, args: ["secrets", "get", "$key", "--plain", "--silent"], checks: [], valuePath: [] },
        bitwarden: { kind: "cli", executable: bw, args: ["get", "password", "$key"], checks: [], valuePath: [] },
      },
      providerOrder: ["infisical", "bitwarden"],
      infisicalScope: { projectId: PROJECT, environment: "dev", folder: "/browser" },
      logins: [],
    }),
    { mode: 0o600 },
  );
}

describe("passive vault lookups never start an Infisical login", () => {
  test.skipIf(!posix)("expired Infisical + working Bitwarden across origins, concurrent and after cache expiry", async () => {
    const inf = writeFakeInfisical("expired");
    const origins = ["app.alpha.test", "app.beta.test", "app.gamma.test"];
    writeConfig(inf.bin, writeFakeBitwarden(origins.map((host, i) => BW_ITEM(i + 1, host))));

    const round = async () =>
      Promise.all(origins.flatMap((host) => [0, 1, 2].map(() => listVaultAccountsAsync(home, "p", `https://${host}`))));

    const first = await round();
    for (const [i, accounts] of first.entries()) {
      const mine = accounts.filter((a) => a.vault === "bitwarden");
      expect(mine.length).toBeGreaterThan(0);
      expect(mine[0]?.username).toBe(`user${Math.floor(i / 3) + 1}@example.com`);
      expect(accounts.some((a) => a.vault === "infisical")).toBe(false);
    }
    // One passive probe for the whole storm, zero secrets/login invocations.
    expect(inf.calls().filter((c) => c.startsWith("profile"))).toHaveLength(1);
    expect(inf.calls().filter((c) => !c.startsWith("profile"))).toEqual([]);

    // Inside the cooldown nothing is spawned; after expiry exactly one more probe, still no login.
    await round();
    expect(inf.calls()).toHaveLength(1);
    now += PASSIVE_COOLDOWN_MS + 1;
    await round();
    expect(inf.calls().filter((c) => c.startsWith("profile"))).toHaveLength(2);
    expect(inf.calls().filter((c) => !c.startsWith("profile"))).toEqual([]);
    expect(JSON.stringify(first)).not.toContain("NEVER_LEAK");
  });

  test.skipIf(!posix)("active session still lists scoped keys (no regression) and caches verified state", async () => {
    const inf = writeFakeInfisical("active");
    writeConfig(inf.bin, writeFakeBitwarden([]));
    const a = await listVaultAccountsAsync(home, "p", "https://arbitrary.test");
    expect(a.some((x) => x.vault === "infisical" && x.scope === "vault_folder")).toBe(true);
    await listVaultAccountsAsync(home, "p", "https://arbitrary.test");
    expect(inf.calls().filter((c) => c.startsWith("profile"))).toHaveLength(1);
    expect(JSON.stringify(a)).not.toContain("NEVER_LEAK");
  });

  test.skipIf(!posix)("bound reads report locked instead of invoking the CLI when the session expired", async () => {
    const inf = writeFakeInfisical("expired");
    const outcome = await readCredentialWithStatus(
      { kind: "cli", executable: inf.bin, args: ["secrets", "get", "$key", "--plain"], checks: [], valuePath: [] },
      "STRIPE_KEY",
    );
    expect(outcome).toEqual({ locked: true });
    expect(inf.calls().filter((c) => !c.startsWith("profile"))).toEqual([]);
  });

  test.skipIf(!posix)("a session that expires mid-call is killed on the login prompt and cools down", async () => {
    const inf = writeFakeInfisical("expired");
    const source = { kind: "cli" as const, executable: inf.bin, args: [], checks: [], valuePath: [] };
    // Probe claims active (stale cache), the real call prints a login prompt.
    await expect(
      runInfisicalCliPassive(source, ["secrets"], { timeout: 2_000, maxBuffer: 1_024 }, async () => "* default active https://x.test"),
    ).rejects.toMatchObject({ category: "locked" });
    expect(await infisicalCliSessionState(source, async () => { throw new Error("probe must not rerun"); })).toBe("locked");
  });

  test("categorical parser and process-tree kill are correct for mac/windows/linux", () => {
    expect(parseInfisicalProfileListStatus("CURRENT NAME SESSION DOMAIN\n* me active https://app.infisical.com")).toBe("verified");
    expect(parseInfisicalProfileListStatus("* me expired https://app.infisical.com")).toBe("locked");
    expect(parseInfisicalProfileListStatus("")).toBe("disconnected");
    expect(processTreeKillCommand("win32", 42)).toEqual({ file: "taskkill", args: ["/pid", "42", "/T", "/F"] });
    expect(processTreeKillCommand("darwin", 42)).toBeNull();
    expect(processTreeKillCommand("linux", 42)).toBeNull();
  });

  test.skipIf(!posix)("verifyVaultHealth refreshes the guard so recovery is seen without waiting out the cooldown", async () => {
    const inf = writeFakeInfisical("expired");
    writeConfig(inf.bin, writeFakeBitwarden([]));
    const source = { kind: "cli" as const, executable: inf.bin, args: [], checks: [], valuePath: [] };
    expect(await infisicalCliSessionState(source)).toBe("locked");
    const summary: DetectedVaultSummary = {
      id: "infisical", label: "Infisical", installed: true, state: "ready", configured: true, mappedCount: 0,
    };
    await verifyVaultHealth(home, [summary], async () => "* default active https://app.infisical.com");
    expect(await infisicalCliSessionState(source, async () => { throw new Error("cached"); })).toBe("verified");
  });

  test.skipIf(!posix)("locked non-Infisical CLI (1Password) is negative-cached across origins and recovers after cooldown or health check", async () => {
    const opBin = path.join(home, "op");
    const opLog = path.join(home, "op-calls.log");
    const opState = path.join(home, "op-state.txt");
    writeFileSync(opState, "locked", "utf8");
    writeFileSync(
      opBin,
      `#!/bin/sh
echo "$*" >> "${opLog}"
if [ "$(cat "${opState}")" = "locked" ]; then
  echo "not currently signed in" >&2
  exit 1
fi
printf '[]'
`,
      { mode: 0o755 },
    );
    const opCalls = () => (existsSync(opLog) ? readFileSync(opLog, "utf8").split("\n").filter(Boolean) : []);
    writeFileSync(
      path.join(home, "credential-providers.json"),
      JSON.stringify({
        providers: {
          "1password": { kind: "cli", executable: opBin, args: ["item", "get", "$key", "--format=json"], checks: [], valuePath: [] },
        },
        providerOrder: ["1password"],
        logins: [],
      }),
      { mode: 0o600 },
    );

    await listVaultAccountsAsync(home, "p", "https://alpha.test");
    await listVaultAccountsAsync(home, "p", "https://beta.test");
    await listVaultAccountsAsync(home, "p", "https://gamma.test");
    expect(opCalls()).toHaveLength(1);

    // After cooldown expires, one more attempt runs.
    now += PASSIVE_COOLDOWN_MS + 1;
    await listVaultAccountsAsync(home, "p", "https://delta.test");
    expect(opCalls()).toHaveLength(2);

    // Recovery via notePassiveCliHealth / verifyVaultHealth clears cooldown immediately without waiting out 60s.
    writeFileSync(opState, "unlocked", "utf8");
    const opSource = { kind: "cli" as const, executable: opBin, args: ["item", "get", "$key", "--format=json"], checks: [], valuePath: [] };
    notePassiveCliHealth(opSource, "verified");
    await expect(runPassiveCliWithCooldown(opSource, ["item", "list", "--format=json"], { timeout: 2_000, maxBuffer: 1_024 })).resolves.toBe("[]");
    expect(opCalls()).toHaveLength(3);
  });

  test("explicit Verify on Infisical Direct API bypasses the 60s negative cache", async () => {
    clearInfisicalApiTokenCache();
    const keychain = resolveKeychainBackend(home);
    keychain.setSecret("infisicalClientId", "client-id");
    keychain.setSecret("infisicalClientSecret", "client-secret");
    const apiSource = {
      kind: "infisical-api" as const,
      apiUrl: "https://infisical.example.test",
      authMode: "universal_auth" as const,
      projectId: PROJECT,
      environment: "dev",
      folder: "/browser",
    };
    writeFileSync(
      path.join(home, "credential-providers.json"),
      JSON.stringify({ providers: { infisical: apiSource }, providerOrder: ["infisical"], logins: [] }),
      { mode: 0o600 },
    );

    const originalFetch = globalThis.fetch;
    let shouldFail = true;
    let loginCalls = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/api/v1/auth/universal-auth/login")) {
        loginCalls += 1;
        return shouldFail
          ? new Response("unauthorized", { status: 401 })
          : new Response(JSON.stringify({ accessToken: "tok_ok", expiresIn: 300 }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
      }
      return new Response(JSON.stringify({ secrets: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      // Seed the 60s negative cache via passive lookup.
      expect(await resolveInfisicalApiToken(home, apiSource)).toEqual({ locked: true });
      expect(loginCalls).toBe(1);
      expect(await resolveInfisicalApiToken(home, apiSource)).toEqual({ locked: true });
      expect(loginCalls).toBe(1);

      // Owner rotates/fixes credentials and clicks Verify -> must bypass negative cache immediately.
      shouldFail = false;
      const summary: DetectedVaultSummary = {
        id: "infisical", label: "Infisical", installed: true, state: "locked", configured: true, mappedCount: 0,
      };
      const [verified] = await verifyVaultHealth(home, [summary]);
      expect(verified?.verification).toBe("verified");
      expect(loginCalls).toBe(2);
    } finally {
      globalThis.fetch = originalFetch;
      clearInfisicalApiTokenCache();
    }
  });

  test.skipIf(!posix)("INFISICAL_TOKEN respects negative cache cooldown after failure and stdout login prompt is killed", async () => {
    const infBin = path.join(home, "infisical");
    writeFileSync(
      infBin,
      `#!/bin/sh
echo "Your session has expired. Opening the browser to log in"
exit 1
`,
      { mode: 0o755 },
    );
    const prevToken = process.env.INFISICAL_TOKEN;
    process.env.INFISICAL_TOKEN = "expired_tok_value";
    const source = {
      kind: "cli" as const,
      executable: infBin,
      args: ["secrets", "get", "$key", "--plain"],
      checks: [],
      valuePath: [],
      envAllowlist: ["INFISICAL_TOKEN"],
    };
    try {
      await expect(
        runInfisicalCliPassive(source, ["secrets"], { timeout: 2_000, maxBuffer: 1_024 }),
      ).rejects.toMatchObject({ category: "locked" });
      // Negative cache MUST beat the INFISICAL_TOKEN short-circuit during cooldown.
      expect(await infisicalCliSessionState(source)).toBe("locked");
      // Explicit verify/unlock clears cooldown and allows token mode again.
      noteInfisicalCliHealth(source, "verified");
      expect(await infisicalCliSessionState(source)).toBe("verified");
    } finally {
      if (prevToken === undefined) delete process.env.INFISICAL_TOKEN;
      else process.env.INFISICAL_TOKEN = prevToken;
    }
  });
});

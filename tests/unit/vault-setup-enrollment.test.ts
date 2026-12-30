import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unlockBitwarden } from "../../src/browser/vault/bitwarden-unlock";
import { discoverInfisicalProjects } from "../../src/browser/vault/readers";
import { startInfisicalCliBrowserLogin } from "../../src/browser/vault/setup";
import { buildVaultPresetProvider, httpsApiUrl } from "../../src/browser/vault/schemas-and-presets";
import { expect, test } from "bun:test";
import { CompactEncrypt, importJWK } from "jose";
import { VaultSetupEnrollment } from "../../src/server/vault-setup";
import type { VaultSetupTicket } from "../../src/contracts/vault-setup";

async function seal(ticket: VaultSetupTicket, message: Record<string, unknown>, typ = "hansonhub-vault-setup-v1") {
  const key = await importJWK(ticket.publicKey, "RSA-OAEP-256");
  return { sealed: await new CompactEncrypt(new TextEncoder().encode(JSON.stringify(message)))
    .setProtectedHeader({ typ, alg: "RSA-OAEP-256", enc: "A256GCM" }).encrypt(key) };
}

test("independent device verification, long secret, one operation and no returned credentials", async () => {
  const enroll = new VaultSetupEnrollment("user-device");
  const ticket = await enroll.issue("connect");
  const details = { nodeId: ticket.nodeId, secret: ticket.secret };
  const challenge = "o".repeat(43);
  const check = await seal(ticket, { ...details, challenge, action: "check" });
  expect(await enroll.receive(check, () => { throw new Error("check must not apply"); })).toEqual({ challenge });
  const token = "s".repeat(1024);
  const command = await seal(ticket, { ...details, action: "connect", receipt: "v".repeat(43), input: {
    projectId: "11111111-1111-4111-8111-111111111111", environment: "dev", authMode: "token", token,
  } });
  expect(command.sealed).not.toContain(token);
  let called = 0;
  const apply = async (operation: { input: unknown }) => {
    called++;
    expect(operation.input).toMatchObject({ token });
  };
  const results = await Promise.all([enroll.receive(command, apply), enroll.receive(command, apply)]);
  expect(results.filter(Boolean)).toEqual([{ complete: true, receipt: "v".repeat(43) }]);
  expect(called).toBe(1);
});

test("substituted key, wrong node or key, plaintext, wrong purpose, expired and replayed requests fail closed", async () => {
  let now = 0;
  const enroll = new VaultSetupEnrollment("a", () => now);
  const other = new VaultSetupEnrollment("b", () => now);
  const ticket = await enroll.issue("bind");
  const different = await other.issue("bind");
  const apply = () => { throw new Error("denied path applied"); };
  const message = { nodeId: ticket.nodeId, secret: ticket.secret, action: "check", challenge: "t".repeat(43) };
  expect(await enroll.receive(await seal(different, message), apply)).toBeNull();
  expect(await enroll.receive(await seal(ticket, { ...message, nodeId: "b" }), apply)).toBeNull();
  expect(await enroll.receive(await seal(ticket, { ...message, secret: "r".repeat(43) }), apply)).toBeNull();
  expect(await enroll.receive(await seal(ticket, message, "sign-in-challenge"), apply)).toBeNull();
  expect(await enroll.receive({ token: "never-apply" }, apply)).toBeNull();
  expect(await enroll.receive(await seal(ticket, { nodeId: ticket.nodeId, secret: ticket.secret, action: "connect", receipt: "v".repeat(43), input: {
    projectId: "11111111-1111-4111-8111-111111111111", environment: "dev", authMode: "token", token: "test-secret",
  } }), apply)).toBeNull();
  const bind = { nodeId: ticket.nodeId, secret: ticket.secret, action: "bind", receipt: "v".repeat(43), input: {
    profileId: "personal", origin: "https://example.com", vault: "infisical", key: "TEST",
  } };
  const old = await seal(ticket, bind);
  const second = await enroll.issue("bind");
  expect(await enroll.receive(old, apply)).toBeNull();
  const command = await seal(second, { ...bind, secret: second.secret });
  await expect(enroll.receive(command, async () => { throw new Error("keychain unavailable"); })).rejects.toThrow();
  expect(await enroll.receive(command, apply)).toBeNull();
  const third = await enroll.issue("bind");
  now = 300_001;
  expect(await enroll.receive(await seal(third, { ...bind, secret: third.secret }), apply)).toBeNull();
});

test("hosted first login requires explicit approval and expires during provider I/O", async () => {
  let now = 1000;
  const enroll = new VaultSetupEnrollment("device", () => now);
  const ticket = await enroll.issue("bind");
  const message = (approveSubmit: boolean) => seal(ticket, {
    action: "bind", nodeId: ticket.nodeId, secret: ticket.secret, receipt: "t".repeat(43),
    input: { profileId: "work", vault: "infisical", key: "ACCOUNT", origin: "https://example.com",
      login: { clientId: "client", username: "owner", approveSubmit } },
  });
  expect(await enroll.receive(await message(false), () => { throw Error("unexpected"); })).toBeNull();
  const command = await message(true);
  await expect(enroll.receive(command, async (_, current) => {
    expect(current()).toBe(true);
    now = ticket.expiresAt;
    if (!current()) throw Error("expired");
  })).rejects.toThrow("expired");
  expect(await enroll.receive(command, () => { throw Error("replay"); })).toBeNull();
});

test("Bitwarden unlock is purpose-bound, one-use and stores only a verified session", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-unlock-"));
  try {
    const source = buildVaultPresetProvider("bitwarden", path.join(home, "bw"));
    fs.writeFileSync(path.join(home, "credential-providers.json"), JSON.stringify({ providers: { bitwarden: source }, logins: [] }));
    const enroll = new VaultSetupEnrollment("node");
    const password = "synthetic-unlock-fixture";
    const session = "s".repeat(44);
    const writes: string[] = [];
    const keychain = { kind: "macos_keychain" as const, getSecret: () => null, deleteSecret: () => false,
      setSecret: (key: string, value: string) => writes.push(key, value) };
    const execute = async (_exe: string, args: string[], env: Record<string, string>) => {
      expect(args).not.toContain(password);
      if (args[0] === "unlock") {
        expect(env.BW_PASSWORD).toBe(password);
        return session;
      }
      expect(env.BW_PASSWORD).toBeUndefined();
      return JSON.stringify({ status: env.BW_SESSION === session ? "unlocked" : "locked" });
    };
    for (const purpose of ["connect", "unlock_bitwarden"] as const) {
      const ticket = await enroll.issue(purpose);
      const envelope = await seal(ticket, { action: "unlock_bitwarden", nodeId: ticket.nodeId,
        secret: ticket.secret, receipt: "r".repeat(43), input: { password } });
      expect(envelope.sealed).not.toContain(password);
      const result = await enroll.receive(envelope, (operation, current) => {
        if (operation.action !== "unlock_bitwarden") throw new Error();
        return unlockBitwarden(home, keychain, operation.input, current, execute);
      });
      expect(result?.complete).toBe(purpose === "connect" ? undefined : true);
      expect(await enroll.receive(envelope, () => { throw new Error("replayed"); })).toBeNull();
    }
    expect(writes).toEqual(["bitwardenSession", session]);
    await expect(unlockBitwarden(home, { ...keychain, kind: "file_0600_fallback" }, { password }, () => true, execute)).rejects.toThrow();
    let current = true;
    await expect(unlockBitwarden(home, keychain, { password }, () => current, async () => {
      current = false;
      return '{"status":"locked"}';
    })).rejects.toThrow();
    expect(writes).toHaveLength(2);
  } finally { fs.rmSync(home, { force: true, recursive: true }); }
});

test("local Bitwarden sign-in verifies a session before saving and reuses it without resending a password", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-sign-in-"));
  try {
    const source = buildVaultPresetProvider("bitwarden", path.join(home, "bw"));
    fs.writeFileSync(path.join(home, "credential-providers.json"), JSON.stringify({ providers: { bitwarden: source }, logins: [] }));
    const input = { email: "operator@example.org", password: "synthetic-password" };
    const session = "a".repeat(44);
    let stored: string | null = null;
    let logins = 0;
    let valid = false;
    const keychain = { kind: "macos_keychain" as const, getSecret: () => stored, deleteSecret: () => false,
      setSecret: (key: string, value: string) => { expect(key).toBe("bitwardenSession"); stored = value; } };
    const execute = async (_exe: string, args: string[], env: Record<string, string>) => {
      expect(args).not.toContain(input.password);
      if (args[0] === "login") {
        logins++;
        expect(args).toEqual(["login", input.email, "--passwordenv", "BW_PASSWORD", "--raw", "--nointeraction"]);
        expect(env.BW_PASSWORD).toBe(input.password);
        return session;
      }
      expect(args).toEqual(["status"]);
      expect(env.BW_PASSWORD).toBeUndefined();
      return JSON.stringify({ status: valid && env.BW_SESSION === session ? "unlocked" : "unauthenticated" });
    };
    await expect(unlockBitwarden(home, keychain, input, () => true, execute)).rejects.toThrow();
    expect(keychain.getSecret()).toBeNull();
    valid = true;
    await unlockBitwarden(home, keychain, input, () => true, execute);
    expect(keychain.getSecret()).toBe(session);
    await unlockBitwarden(home, keychain, { password: input.password }, () => true, execute);
    expect(logins).toBe(2);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("Infisical setup rejects local and credential-bearing endpoints before fetching or launching", async () => {
  let calls = 0;
  for (const host of ["localhost.", "service.localhost", "127.1", "[::1]", "[::ffff:127.0.0.1]", "[::127.0.0.1]", "[64:ff9b::127.0.0.1]",
    "10.0.0.1", "172.16.5.1", "192.168.0.2", "169.254.169.254", "[fd00::1]", "[fe80::1]", "a:b@example.org"]) {
    const apiUrl = "https://" + host;
    expect(httpsApiUrl.safeParse(apiUrl).success).toBe(false);
    await expect(startInfisicalCliBrowserLogin({ apiUrl }, () => { calls++; return []; })).rejects.toThrow(/HTTPS/);
    expect(await discoverInfisicalProjects({ apiUrl, authMode: "token", token: "fixture" },
      (async () => { calls++; return new Response(); }) as unknown as typeof fetch)).toEqual({ projects: [] });
  }
  expect(calls).toBe(0);
  expect(httpsApiUrl.safeParse("https://vault.example.org:8443/api").success).toBe(true);
});

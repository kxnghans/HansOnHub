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

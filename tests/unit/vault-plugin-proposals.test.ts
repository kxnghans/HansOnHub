import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SqliteStateStore } from "../../src/core/store";
import { DaemonServer } from "../../src/server";
import { FakeBrowserRuntime } from "./server/fakes";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PolicyEvaluator } from "../../src/core/policy";
import type { IStateStore } from "../../src/contracts";
import {
  allowedVaultPluginScope,
  approvedVaultPluginWriteSource,
  clearVaultPluginRequests,
  decideVaultPluginProposal,
  listReviewedVaultAdapters,
  listVaultPluginBindings,
  listVaultPluginProposals,
  proposeVaultPlugin,
  revokeVaultPluginApproval,
} from "../../src/browser/vault-plugin-proposals";

const scope = { clientId: "client-a", profileId: "profile-a", origin: "https://example.com" };
const adapterId = "c3b548f5-bd43-4c80-a699-0597e88179b6";
describe("device-local reviewed vault adapter proposals", () => {
  let home: string;
  let executable: string;
  let manifest: string;
  const writeCatalog = (overrides = {}) => writeFileSync(manifest, JSON.stringify([{
    ...scope, id: adapterId, provider: { kind: "cli", executable, args: ["$key"], valuePath: [] },
    secretKey: "test-key-reference", selector: "#password", ...overrides,
  }]));
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "vault-plugin-test-"));
    executable = join(home, "reviewed-helper");
    manifest = join(home, "reviewed-vault-adapters.json");
    writeFileSync(executable, "fixture; must never execute in review");
    writeCatalog();
  });
  afterEach(() => {
    clearVaultPluginRequests(home);
    rmSync(home, { recursive: true, force: true });
  });

  test("only emits opaque candidate metadata and requires approval before resolving exact scope", () => {
    expect(listReviewedVaultAdapters(home, scope)).toEqual([{ adapterId, transport: "cli" }]);
    expect(listReviewedVaultAdapters(home, { ...scope, clientId: "other" })).toEqual([]);
    expect(listReviewedVaultAdapters(home, { ...scope, origin: "https://other.example.com" })).toEqual([]);
    const proposal = proposeVaultPlugin(home, scope, adapterId);
    expect(JSON.stringify(proposal)).not.toContain(executable);
    expect(JSON.stringify(proposal)).not.toContain("test-key-reference");
    expect(proposeVaultPlugin(home, scope, adapterId).id).toBe(proposal.id);
    expect(listVaultPluginBindings(home, scope)).toEqual([]);
    decideVaultPluginProposal(home, proposal.id, true, () => true);
    const resolved = listVaultPluginBindings(home, scope);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.descriptor).toMatchObject({ account_handle: `plugin:${proposal.id}`, requires_confirmation: true });
    expect(JSON.stringify(resolved[0]?.descriptor)).not.toContain("test-key-reference");
    expect(listVaultPluginBindings(home, { ...scope, clientId: "other" })).toEqual([]);
    expect(listVaultPluginBindings(home, { ...scope, profileId: "other" })).toEqual([]);
    expect(listVaultPluginBindings(home, scope, "plugin:bogus")).toEqual([]);
    expect(() => decideVaultPluginProposal(home, proposal.id, true, () => true)).toThrow();
  });

  test("rejects unknown candidates, stale manifests, and changed executables", () => {
    expect(() => proposeVaultPlugin(home, scope, "9e04aaed-e849-4b48-b4c0-4b7ddd41dfae")).toThrow();
    const first = proposeVaultPlugin(home, scope, adapterId);
    writeCatalog({ secretKey: "changed" });
    expect(() => decideVaultPluginProposal(home, first.id, true, () => true)).toThrow();
    const second = proposeVaultPlugin(home, scope, adapterId);
    decideVaultPluginProposal(home, second.id, true, () => true);
    writeFileSync(executable, "new helper");
    expect(listVaultPluginBindings(home, scope)).toEqual([]);
  });

  test("changed policy, denied proposals and different devices never grant a binding", () => {
    const first = proposeVaultPlugin(home, scope, adapterId);
    expect(listVaultPluginProposals(home, () => false)).toEqual([]);
    expect(() => decideVaultPluginProposal(home, first.id, true, () => false)).toThrow();
    const second = proposeVaultPlugin(home, scope, adapterId);
    const otherHome = join(home, "other-device");
    mkdirSync(otherHome);
    expect(() => decideVaultPluginProposal(otherHome, second.id, true, () => true)).toThrow();
    decideVaultPluginProposal(home, second.id, false, () => true);
    expect(listVaultPluginBindings(home, scope)).toEqual([]);
  });

  test("approved adapters persist durably past 10 minutes and across module re-import, fail closed on drift, and can be revoked", async () => {
    const proposal = proposeVaultPlugin(home, scope, adapterId, { writeArgs: ["--save"] });
    decideVaultPluginProposal(home, proposal.id, true, () => true);

    const approvedPath = join(home, "approved-vault-adapters.json");
    expect(statSync(approvedPath).mode & 0o777).toBe(0o600);

    // Simulate > 10 minutes passing (pending expiry must NOT expire approved records).
    const realNow = Date.now;
    Date.now = () => realNow() + 60 * 60_000;
    try {
      expect(listVaultPluginBindings(home, scope)).toHaveLength(1);
      expect(approvedVaultPluginWriteSource(home, scope)).toBeDefined();
    } finally {
      Date.now = realNow;
    }

    // Simulate daemon restart by dynamically re-importing the module with a fresh cache-busting query.
    const reloaded = await import(`../../src/browser/vault-plugin-proposals.ts?restart=${Date.now()}`);
    expect(reloaded.listVaultPluginBindings(home, scope)).toHaveLength(1);
    expect(reloaded.approvedVaultPluginWriteSource(home, scope)).toBeDefined();

    // Policy revocation fails closed immediately on lookup.
    expect(reloaded.listVaultPluginBindings(home, scope, undefined, () => false)).toEqual([]);
    expect(reloaded.approvedVaultPluginWriteSource(home, scope, () => false)).toBeUndefined();

    // Changing the executable invalidates the stored approval immediately.
    writeFileSync(executable, "tampered helper");
    expect(reloaded.listVaultPluginBindings(home, scope)).toEqual([]);
    expect(reloaded.approvedVaultPluginWriteSource(home, scope)).toBeUndefined();

    // Stale approval does not block submitting a fresh proposal for review.
    const fresh = proposeVaultPlugin(home, scope, adapterId, { writeArgs: ["--save"] });
    expect(fresh.id).not.toBe(proposal.id);
    decideVaultPluginProposal(home, fresh.id, true, () => true);
    expect(listVaultPluginBindings(home, scope)).toHaveLength(1);

    // Explicit revocation removes the durable approval cleanly.
    expect(revokeVaultPluginApproval(home, fresh.id)).toBe(true);
    expect(revokeVaultPluginApproval(home, fresh.id)).toBe(false);
    expect(listVaultPluginBindings(home, scope)).toEqual([]);
  });

  test("stale lockfile (>10s) is cleared automatically and active lockfile is removed after write", () => {
    const lockPath = join(home, "approved-vault-adapters.lock");
    writeFileSync(lockPath, "", { mode: 0o600 });
    const past = new Date(Date.now() - 15_000);
    utimesSync(lockPath, past, past);

    const proposal = proposeVaultPlugin(home, scope, adapterId, { writeArgs: ["--save"] });
    decideVaultPluginProposal(home, proposal.id, true, () => true);
    expect(listVaultPluginBindings(home, scope)).toHaveLength(1);
    expect(() => statSync(lockPath)).toThrow();

    expect(revokeVaultPluginApproval(home, proposal.id)).toBe(true);
    expect(() => statSync(lockPath)).toThrow();
  });

  test("native policy gates also require enrolled Advanced client, active profile and HTTPS origin", () => {
    let paused = false;
    const store = {
      getClient: () => ({ revokedAt: null }),
      getPaused: () => paused,
      getProfile: () => ({ isProtected: false }),
      controls: { read: () => ({ controls: { advanced: [scope.clientId] } }) },
    } as unknown as IStateStore;
    const policy = new PolicyEvaluator(store);
    policy.evaluateNavigation = () => ({ allowed: true, requiresApproval: false, policyId: null, reasonCode: "OK", origin: scope.origin });
    policy.evaluateAgentSecretsSignIn = () => ({ allowed: false, mode: "ask", requiresApproval: true, reasonCode: "ASK", origin: scope.origin });
    expect(allowedVaultPluginScope(store, policy, scope)).toBe(true);
    paused = true;
    expect(allowedVaultPluginScope(store, policy, scope)).toBe(false);
    paused = false;
    expect(allowedVaultPluginScope(store, policy, { ...scope, clientId: "wrong" })).toBe(false);
    expect(allowedVaultPluginScope(store, policy, { ...scope, origin: "http://example.com" })).toBe(false);
  });
  test("MCP requests are inert until an authenticated local Portal decision", async () => {
    const store = new SqliteStateStore(":memory:");
    const policy = new PolicyEvaluator(store);
    const { client, token } = store.createClient("Test agent");
    const profile = store.createProfile({ id: scope.profileId, name: "Profile A", userDataDir: home });
    store.upsertPolicy({
      clientId: client.id, profileId: profile.id, origin: scope.origin,
      readAllowed: true, interactMode: "approve",
    });
    const saved = store.controls.read();
    store.controls.save(saved.revision, { ...saved.controls, advanced: [client.id] });
    writeCatalog({ clientId: client.id });
    const daemon = new DaemonServer({
      homeDir: home, host: "127.0.0.1", port: 0, store, policy,
      browser: new FakeBrowserRuntime(store, policy),
    });
    const chat = new Client({ name: "test-agent", version: "1" });
    const payload = (r: unknown) =>
      JSON.parse((r as { content: { text: string }[] }).content[0]!.text) as Record<string, unknown>;
    try {
      await daemon.start();
      const base = "http://127.0.0.1:" + daemon.port;
      await chat.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }));
      const args = { profileId: scope.profileId, origin: scope.origin };
      const tool = (name: string, input: Record<string, unknown>) => chat.callTool({ name, arguments: input });
      const forged = await tool("propose_vault_plugin", { ...args, adapterId, executable: "/unreviewed" });
      expect(forged.isError).toBe(true);
      const proposal = payload(await tool("propose_vault_plugin", { ...args, adapterId, write: { writeArgs: ["--save"] } }));
      expect(proposal.status).toBe("pending");
      const accountsBefore = payload(await tool("list_vault_accounts", args));
      expect(accountsBefore.accounts).toEqual([]);
      const route = base + "/api/vaults/plugin-proposals";
      expect((await fetch(route)).status).toBe(401);
      const auth = { "X-HansonHub-Admin-Token": daemon.adminToken };
      const list = await fetch(route, { headers: auth });
      expect(list.status).toBe(200);
      const content = await list.text();
      expect(content).toContain(String(proposal.proposalId));
      expect(content).not.toContain(executable);
      expect(content).toContain("reviewed-helper --save");
      expect(content).not.toContain("test-key-reference");
      const decision = route + "/" + proposal.proposalId + "/approve";
      expect((await fetch(decision, { method: "POST", headers: { ...auth, Origin: "https://evil.example" } })).status).toBe(403);
      expect((await fetch(decision, { method: "POST", headers: auth })).status).toBe(200);
      const after = payload(await tool("list_vault_accounts", args));
      expect(after.accounts).toEqual([{
        account_handle: "plugin:" + proposal.proposalId, vault: "local adapter",
        label: "Approved local adapter c3b548f5", username: null, origin: scope.origin,
        kind: "secret", requires_confirmation: true,
      }]);
      const advanced = store.controls.read();
      store.controls.save(advanced.revision, { ...advanced.controls, advanced: [] });
      expect((await chat.listTools()).tools.some((tool) => tool.name === "propose_vault_plugin")).toBe(false);
      expect(payload(await tool("list_vault_accounts", args)).accounts).toEqual([]);
    } finally {
      await chat.close();
      await daemon.stop();
      store.close();
    }
  });

});

test("reviewed loopback HTTP pins the response to the approved version and nonce, bounds bytes and rejects redirects", async () => {
  const { generateKeyPairSync, sign } = await import("node:crypto");
  const { readReviewedHttp } = await import("../../src/browser/vault/reviewed-http");
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  let mode = "success";
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    if (mode === "redirect") return Response.redirect("http://127.0.0.1:1/");
    if (mode === "oversize") return Response.json({ value: "x".repeat(20000) });
    const { adapterId: id, version, nonce } = await request.json();
    const value = "fixture";
    const message = JSON.stringify(["hansonhub-vault-v1", id, version, mode === "replay" ? "old" : nonce, value]);
    return Response.json({ value, signature: sign(null, Buffer.from(message), privateKey).toString("base64url") });
  } });
  try {
    const provider = { kind: "http" as const, port: server.port!, version: "v1",
      publicKey: publicKey.export({ type: "spki", format: "pem" }).toString() };
    expect(await readReviewedHttp(provider, adapterId)).toEqual({ value: "fixture", locked: false });
    for (mode of ["replay", "redirect", "oversize"]) {
      expect(await readReviewedHttp(provider, adapterId)).toEqual({ locked: false, errorCode: "VAULT_PROVIDER_ERROR" });
    }
  } finally {
    server.stop(true);
  }
});

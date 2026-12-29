import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  bindScopedInfisicalKey,
  listVaultAccounts,
  resolveVaultBindingByHandle,
} from "../../../src/browser/credential-provider";

describe("local Portal Infisical key-reference binding", () => {
  let home: string;
  let configPath: string;
  const input = { profileId: "sandbox", origin: "https://example.com", vault: "infisical", key: "ACCESS_KEY" };
  const original = {
    providers: { infisical: { kind: "cli", executable: path.resolve(os.tmpdir(), "infisical"), valuePath: [] } },
    infisicalScope: { projectId: "11111111-1111-4111-8111-111111111111", environment: "dev", folder: "/browser" },
    logins: [],
  };
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-infisical-binding-"));
    configPath = path.join(home, "credential-providers.json");
    fs.writeFileSync(configPath, JSON.stringify(original));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("binds an existing reference with mandatory approval, scoped to profile, origin and folder", async () => {
    const listKeys = async () => ["ACCESS_KEY"];
    expect(await bindScopedInfisicalKey(home, input, listKeys)).toEqual({bound: true, created: true});
    expect(await bindScopedInfisicalKey(home, input, listKeys)).toEqual({bound: true, created: false});
    const out = JSON.parse(fs.readFileSync(configPath, "utf8"));
    expect(out.providers.infisical.executable).toBe(original.providers.infisical.executable);
    expect(out.secrets).toHaveLength(1);
    expect(out.secrets[0]).toMatchObject({ folder: "/browser", environment: "dev", requiresConfirmation: true });
    const descriptors = listVaultAccounts(home, "sandbox", input.origin);
    expect(descriptors).toHaveLength(1);
    expect(descriptors[0]?.requires_confirmation).toBe(true);
    expect(JSON.stringify(descriptors)).not.toContain("ACCESS_KEY");
    const handle = descriptors[0]!.account_handle;
    expect(resolveVaultBindingByHandle(home, "sandbox", input.origin, handle, "secret")?.requiresConfirmation).toBe(true);
    expect(resolveVaultBindingByHandle(home, "other", input.origin, handle, "secret")).toBeNull();
    expect(resolveVaultBindingByHandle(home, "sandbox", "https://sub.example.com", handle, "secret")).toBeNull();
    expect(resolveVaultBindingByHandle(home, "sandbox", input.origin, handle, "secret", [{id: "infisical", enabled: false}])).toBeNull();
  });

  it("refuses invalid origins, arbitrary keys and changed configuration without writing", async () => {
    const before = fs.readFileSync(configPath, "utf8");
    for (const origin of ["http://example.com", "https://example.com/form", "https://*.example.com", "https://127.0.0.1"]) {
      await expect(bindScopedInfisicalKey(home, {...input, origin}, async () => ["ACCESS_KEY"])).rejects.toThrow();
    }
    await expect(bindScopedInfisicalKey(home, {...input, key: "-argument"}, async () => ["-argument"])).rejects.toThrow();
    await expect(bindScopedInfisicalKey(home, input, async () => [])).rejects.toThrow();
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
    const changed = before + "\n";
    await expect(bindScopedInfisicalKey(home, input, async () => {
      fs.writeFileSync(configPath, changed);
      return ["ACCESS_KEY"];
    })).rejects.toThrow("changed");
    expect(fs.readFileSync(configPath, "utf8")).toBe(changed);
  });

  it("rechecks profile eligibility after the key list returns", async () => {
    const before = fs.readFileSync(configPath, "utf8");
    await expect(bindScopedInfisicalKey(home, input, async () => ["ACCESS_KEY"], () => {
      throw new Error("Profile is no longer eligible");
    })).rejects.toThrow("no longer eligible");
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
  });

  it("keeps the first login ephemeral until exact account verification and a live grant", async () => {
    const login = { ...input, kind: "login" as const, username: "owner@example.com" };
    const keys = async () => [login.key];
    const before = fs.readFileSync(configPath, "utf8");
    let revoked = false;
    const eligible = () => { if (revoked) throw Error("revoked"); };
    for (const outcome of ["unverified", "offline", "revoked"]) {
      await expect(bindScopedInfisicalKey(home, login, keys, eligible, async (binding, current) => {
        expect(binding).toMatchObject({ origin: input.origin, username: login.username, secretKey: login.key });
        expect(binding.sources).toHaveLength(1);
        expect(current()).toBe(true);
        if (outcome === "offline") throw Error("offline");
        revoked = outcome === "revoked";
        return revoked;
      })).rejects.toThrow();
      expect(fs.readFileSync(configPath, "utf8")).toBe(before);
    }
    revoked = false;
    await expect(bindScopedInfisicalKey(home, login, keys, eligible, async () => {
      fs.writeFileSync(configPath, before + "\n");
      return true;
    })).rejects.toThrow();
    expect(fs.readFileSync(configPath, "utf8")).toBe(before + "\n");
    await bindScopedInfisicalKey(home, login, keys, eligible, async () => true);
    expect(listVaultAccounts(home, login.profileId, login.origin)).toHaveLength(1);
    expect(listVaultAccounts(home, login.profileId, "https://other.example.com")).toHaveLength(0);
  });
});

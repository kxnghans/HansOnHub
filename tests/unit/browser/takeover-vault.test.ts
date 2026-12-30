import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import { compactDecrypt } from "jose";
import { PlaywrightBrowserRuntime } from "../../../src/browser/runtime";
import { snapshotToStreamPacket, type TakeoverSessionManager } from "../../../src/browser/takeover-session";
import { listBitwardenLoginBindings, listOnePasswordBindings } from "../../../src/browser/vault/folder-discovery";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core";
import { createAdminApiHandler } from "../../../src/server/admin-api";
import { decodeTakeoverStreamPacket, isAllowedTakeoverAction } from "@hansonhub/contracts/relay-protocol";

const origin = "https://login.example.org";
const list = "takeover/list_vault_accounts";
const reveal = "takeover/reveal_vault_secret";

async function fixture() {
  const homeDir = mkdtempSync(join(tmpdir(), "hh-vault-preview-"));
  const store = new SqliteStateStore(":memory:");
  store.createProfile({ id: "work", name: "Work", userDataDir: homeDir });
  const { client } = store.createClient("Agent");
  store.upsertPolicy({ clientId: client.id, profileId: "work", origin: "https://*.example.org",
    readAllowed: true, interactMode: "approve" });
  const executable = join(homeDir, "keepassxc-cli");
  writeFileSync(executable, `#!/bin/sh
case "$*" in
  "show -t --quiet two-otp") echo 086421 ;;
  "show two-password") echo '{"password":"two-private","username":"second","totp":"excluded-seed"}' ;;
  "show one-password") echo one-private ;;
  "show other-password") echo other-private ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
  writeFileSync(join(homeDir, "credential-providers.json"), JSON.stringify({
    providers: { keepassxc: { kind: "cli", executable, args: ["show", "$key"], valuePath: [] } },
    logins: ["one", "two", "other"].map(handle => ({
      handle, profile: "work", flow: "heuristic", username: handle + "@example.org", provider: "keepassxc",
      origin: handle === "other" ? "https://other.example.org" : origin, passwordKey: handle + "-password",
      ...(handle === "two" ? { totpKey: "two-otp" } : {}),
    })),
  }));
  const browser = new PlaywrightBrowserRuntime({ store, homeDir, policy: new PolicyEvaluator(store) });
  const manager = (browser as unknown as { takeoverSessions: TakeoverSessionManager }).takeoverSessions;
  const win = new Window({ url: origin + "/sign-in" });
  win.document.body.innerHTML = '<input type="email"><input type="password"><input autocomplete="one-time-code">';
  const inputs = Array.from(win.document.querySelectorAll("input"));
  for (const el of inputs) {
    el.style.visibility = "visible";
    Object.defineProperty(el, "getClientRects", { value: () => [{}] });
  }
  win.happyDOM.setInnerWidth(400);
  win.happyDOM.setInnerHeight(800);
  Object.defineProperty(inputs[0]!, "getBoundingClientRect", {
    value: () => ({ left: 80, right: 280, top: 640, bottom: 720 }),
  });
  inputs[0]!.focus();
  const page = {
    url: () => win.location.href, isClosed: () => false, once() {}, off() {},
    title: async () => "Sign in", viewportSize: () => ({ width: 400, height: 800 }),
    context: () => ({ newCDPSession: async () => ({
      on() {}, detach: async () => {}, send: async () => ({ data: "eA==" }),
    }) }),
    evaluate: async (fn: () => unknown, args: unknown) => win.eval(`(${fn.toString()})(${JSON.stringify(args)})`),
  };
  const sessionId = "operator-tab";
  const started = await manager.start("work", page as never, { sessionId });
  const owner = { sessionId, lockId: started.lockId! };
  const handler = createAdminApiHandler({
    store, browser, homeDir, version: "test", getHost: () => "127.0.0.1", getPort: () => 4321,
    getStartedAt: () => new Date().toISOString(), getAdminToken: () => "operator",
    getDashboardSessionSecret: () => "session", onRequestStop: async () => {},
  });
  const post = (path: string, body: object, token = "operator") => {
    const url = new URL("http://127.0.0.1:4321/api/profiles/work/" + path);
    return handler.handleRequest(new Request(url, { method: "POST",
      headers: { "origin": url.origin, "content-type": "application/json", "x-hansonhub-admin-token": token },
      body: JSON.stringify(body) }), url);
  };
  return { post, owner, win, inputs, manager, store, started,
    async close() {
      await manager.stop("work");
      await win.happyDOM.close();
      store.close();
      rmSync(homeDir, { recursive: true, force: true });
    },
  };
}

test("Take Over vault list is metadata-only and requires admin, both owner tokens, live control and allowed profile", async () => {
  const f = await fixture();
  try {
    expect(isAllowedTakeoverAction("list_vault_accounts")).toBe(true);
    expect(isAllowedTakeoverAction("reveal_vault_secret")).toBe(true);
    expect(await (await f.post(list, f.owner)).json()).toEqual({ accounts: ["one", "two"].map(id => ({
      id, username: id + "@example.org", label: id + "@example.org (keepassxc)", provider: "keepassxc", hasTotp: id === "two",
    })) });
    expect((await f.post(list, f.owner, "wrong")).status).toBe(401);
    for (const bad of [{ sessionId: "wrong" }, { lockId: "wrong" }, { sessionId: undefined }, { lockId: undefined }, { force: true }]) {
      expect((await f.post(list, { ...f.owner, ...bad })).ok).toBe(false);
    }
    f.store.setPaused(true);
    expect((await f.post(list, f.owner)).ok).toBe(false);
    f.store.setPaused(false);
    f.store.updateProfile("work", { isProtected: true });
    expect((await f.post(list, f.owner)).ok).toBe(false);
  } finally { await f.close(); }
});

test.skipIf(process.platform === "win32")("ephemeral password JWE round trip, invalid keys, origin changes, and Watch rejection", async () => {
  const f = await fixture();
  try {
    const keys = await crypto.subtle.generateKey({ name: "RSA-OAEP", hash: "SHA-256", modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]) }, false, ["encrypt", "decrypt"]);
    const publicKeyJwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
    const request = { ...f.owner, accountId: "two", publicKeyJwk };
    const reply = await (await f.post(reveal, request)).json();
    expect(Object.keys(reply)).toEqual(["sealed"]);
    expect(JSON.stringify(reply)).not.toContain("two-private");
    const { plaintext, protectedHeader } = await compactDecrypt(reply.sealed, keys.privateKey);
    expect(protectedHeader).toEqual({ alg: "RSA-OAEP-256", enc: "A256GCM" });
    expect(JSON.parse(new TextDecoder().decode(plaintext))).toEqual({ password: "two-private" });
    for (const bad of [{ kty: "EC" }, { d: "private" }, { alg: "RS256" }, { n: "AA" }, { n: "A".repeat(342) }, { e: "Aw" }]) {
      expect((await f.post(reveal, { ...request, publicKeyJwk: { ...publicKeyJwk, ...bad } })).ok).toBe(false);
    }
    expect((await f.post(reveal, { ...request, accountId: "other" })).ok).toBe(false);
    f.win.happyDOM.setURL("https://other.example.org");
    expect((await f.post(reveal, request)).ok).toBe(false);
    f.win.happyDOM.setURL("http://login.example.org");
    expect((await f.post(reveal, request)).ok).toBe(false);
    f.win.happyDOM.setURL(origin);
    f.manager.setMode("work", "watch", f.owner);
    expect((await f.post(reveal, request)).ok).toBe(false);
    expect((await f.post(list, f.owner)).ok).toBe(false);
    expect((await f.post("autofill", { ...f.owner, accountId: "one" })).ok).toBe(false);
  } finally { await f.close(); }
});

test.skipIf(process.platform === "win32")("account-specific login and TOTP only fill local fields, mark them secret and return no values", async () => {
  const f = await fixture();
  try {
    const request = { ...f.owner, accountId: "two" };
    expect(await (await f.post("autofill", request)).json()).toEqual({ ok: true });
    expect(f.inputs.map(el => el.value)).toEqual(["two@example.org", "two-private", ""]);
    expect(await (await f.post("autofill", { ...request, fillMode: "totp" })).json()).toEqual({ ok: true });
    expect(f.inputs.map(el => el.value)).toEqual(["two@example.org", "two-private", "086421"]);
    expect(f.inputs.slice(1).every(el => el.getAttribute("data-hansonhub-secret-field") === "1")).toBe(true);
    for (const bad of [{ fillMode: "send" }, { accountId: "one", fillMode: "totp" }, { accountId: "other" }, { lockId: "wrong" }]) {
      expect((await f.post("autofill", { ...request, ...bad })).ok).toBe(false);
    }
    const form = f.win.document.createElement("form");
    form.action = "https://other.example.org/submit";
    f.win.document.body.appendChild(form);
    form.append(...f.inputs);
    expect((await f.post("autofill", { ...request, accountId: "one" })).ok).toBe(false);
    expect(f.inputs[1]!.value).toBe("two-private");
    const rect = { x: 0.2, y: 0.8, width: 0.5, height: 0.1 };
    expect(f.started.activeInput?.rect).toEqual({ ...rect, width: 0.7 - 0.2, height: 0.9 - 0.8 });
    const packet = snapshotToStreamPacket({ ...f.started, activeInput: { editable: true, rect: { ...rect, value: "private" } as typeof rect } });
    expect(decodeTakeoverStreamPacket(packet)?.header.activeInput).toEqual({ editable: true, rect });
  } finally { await f.close(); }
});

test("exact-only discovery excludes sibling origins even when the provider matches a base domain", async () => {
  const home = mkdtempSync(join(tmpdir(), "hh-exact-vault-"));
  try {
    const provider = (name: string) => ({ kind: "cli", executable: join(home, name), args: ["$key"], valuePath: [] });
    writeFileSync(join(home, "credential-providers.json"), JSON.stringify({
      providers: { bitwarden: provider("bw"), "1password": provider("op") }, logins: [],
    }));
    const uri = "https://other.example.org/sign-in";
    const bw = async () => JSON.stringify([{ type: 1, id: "12345678-1234-4234-8234-123456789012",
      login: { username: "user", password: "hidden", uris: [{ uri }] } }]);
    const op = async () => JSON.stringify([{ id: "one", category: "LOGIN", urls: [{ href: uri }] }]);
    expect(await listBitwardenLoginBindings(home, origin, [], bw)).toHaveLength(1);
    expect((await listOnePasswordBindings(home, origin, [], op)).boundLogins).toHaveLength(1);
    expect(await listBitwardenLoginBindings(home, origin, [], bw, true)).toHaveLength(0);
    expect((await listOnePasswordBindings(home, origin, [], op, true)).boundLogins).toHaveLength(0);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test.skipIf(process.platform === "win32")("Take Over vault search finds cross-origin logins and custom secrets, supports E2EE preview, and fills focused fields safely", async () => {
  const f = await fixture();
  try {
    // Search across configured entries returns cross-origin logins and non-domain-bound items.
    const searchRes = await (await f.post(list, { ...f.owner, query: "other" })).json() as {
      accounts: Array<{ id: string; provider: string; username: string | null; label?: string; kind?: string; host?: string; scope?: string; hasTotp: boolean }>;
    };
    expect(searchRes.accounts).toHaveLength(1);
    expect(searchRes.accounts[0]).toMatchObject({
      id: "other",
      provider: "keepassxc",
      username: "other@example.org",
      kind: "login",
      host: "other.example.org",
      scope: "search",
    });

    // Ephemeral E2EE preview works for an explicitly searched item when scope === "search".
    const keys = await crypto.subtle.generateKey(
      { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true, ["encrypt", "decrypt"],
    );
    const publicKeyJwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
    const sealed = (await (await f.post(reveal, {
      ...f.owner, accountId: "other", scope: "search", publicKeyJwk,
    })).json()).sealed as string;
    const { plaintext } = await compactDecrypt(sealed, keys.privateKey);
    expect(JSON.parse(new TextDecoder().decode(plaintext))).toEqual({ password: "other-private" });

    // Filling a searched item with fillMode: "secret" writes straight into the focused input and marks it secret.
    f.inputs[0]!.focus();
    expect(await (await f.post("autofill", { ...f.owner, accountId: "other", fillMode: "secret", scope: "search" })).json()).toEqual({ ok: true });
    expect(f.inputs[0]!.value).toBe("other-private");
    expect(f.inputs[0]!.getAttribute("data-hansonhub-secret-field")).toBe("1");

    // Structured-JSON login filled with fillMode: "secret" extracts ONLY the password (never raw JSON or TOTP seeds).
    f.inputs[0]!.value = "";
    f.inputs[0]!.focus();
    expect(await (await f.post("autofill", { ...f.owner, accountId: "two", fillMode: "secret", scope: "origin" })).json()).toEqual({ ok: true });
    expect(f.inputs[0]!.value).toBe("two-private");
    expect(f.inputs[0]!.getAttribute("data-hansonhub-secret-field")).toBe("1");

    // Cross-origin form action (even with a DOM-clobbering <input name="action">) still rejects searched secret fill.
    const form = f.win.document.createElement("form");
    form.setAttribute("action", "https://other.example.org/steal");
    const clobber = f.win.document.createElement("input");
    clobber.name = "action";
    form.append(clobber, f.inputs[0]!);
    f.win.document.body.appendChild(form);
    f.inputs[0]!.focus();
    expect((await f.post("autofill", { ...f.owner, accountId: "other", fillMode: "secret", scope: "search" })).ok).toBe(false);
  } finally { await f.close(); }
});

test("fuzzy vault search tolerates typos, transpositions, acronyms, and boosts smart site suggestions", async () => {
  const { isSmartSiteSuggestion, rankVaultSearchItems } = await import("@hansonhub/contracts/vault-search");
  const catalog = [
    { id: "1", provider: "infisical", username: null, label: "STRIPE_LIVE_SECRET_KEY", kind: "secret" as const },
    { id: "2", provider: "bitwarden", username: "studio@hansondeck.com", label: "Pixieset", kind: "login" as const, host: "pixieset.com" },
    { id: "3", provider: "1password", username: "hansoncreation@gmail.com", label: "Google", kind: "login" as const, host: "accounts.google.com" },
    { id: "4", provider: "custom-vault", username: null, label: "PIXIESET_API_TOKEN", kind: "secret" as const },
  ];
  expect(rankVaultSearchItems(catalog, "pxieset", "accounts.pixieset.com").map((x) => x.id)).toEqual(["2", "4"]);
  expect(rankVaultSearchItems(catalog, "strpie", "example.com")[0]?.id).toBe("1");
  expect(rankVaultSearchItems(catalog, "slsk", "example.com")[0]?.id).toBe("1");
  expect(rankVaultSearchItems(catalog, "stripelive", "example.com")[0]?.id).toBe("1");
  expect(rankVaultSearchItems(catalog, "gogle", "example.com")[0]?.id).toBe("3");
  expect(catalog.filter((c) => isSmartSiteSuggestion(c, "accounts.pixieset.com")).map((c) => c.id)).toEqual(["2", "4"]);
});

test.skipIf(process.platform === "win32")("takeover vault rejects filling a matching-origin iframe nested inside an untrusted third-party frame", async () => {
  const { runTakeoverVault } = await import("../../../src/browser/takeover-vault");
  const f = await fixture();
  try {
    // Clear top-level inputs so fillFields must inspect child frames.
    f.win.document.body.innerHTML = "<div>No inputs on top page</div>";
    const childWin = new Window({ url: origin + "/nested-login" });
    childWin.document.body.innerHTML = '<input type="email"><input type="password">';
    const childInputs = Array.from(childWin.document.querySelectorAll("input"));
    for (const el of childInputs) {
      el.style.visibility = "visible";
      Object.defineProperty(el, "getClientRects", { value: () => [{}] });
    }

    const mainFrame = {
      url: () => origin + "/sign-in",
      isDetached: () => false,
      parentFrame: () => null,
    };
    const evilParentFrame = {
      url: () => "https://evil.attacker.example/wrapper",
      isDetached: () => false,
      parentFrame: () => mainFrame,
    };
    const nestedMatchingChild = {
      url: () => origin + "/nested-login",
      isDetached: () => false,
      parentFrame: () => evilParentFrame,
      evaluate: async (fn: () => unknown, args: unknown) =>
        childWin.eval(`(${fn.toString()})(${JSON.stringify(args)})`),
    };
    const pageWithNestedEvilFrame = {
      url: () => f.win.location.href,
      mainFrame: () => mainFrame,
      frames: () => [mainFrame, evilParentFrame, nestedMatchingChild],
      evaluate: async (fn: () => unknown, args: unknown) =>
        f.win.eval(`(${fn.toString()})(${JSON.stringify(args)})`),
    };

    const homeDir = f.store.getProfile("work")!.userDataDir;
    await expect(
      runTakeoverVault(
        homeDir,
        "work",
        {
          action: "autofill",
          accountId: "one",
          fillMode: "login",
          scope: "origin",
          lockId: f.owner.lockId,
          sessionId: f.owner.sessionId,
        },
        () => pageWithNestedEvilFrame as never,
      ),
    ).rejects.toThrow("No matching field to fill.");
    expect(childInputs[1]!.value).toBe("");
    await childWin.happyDOM.close();
  } finally {
    await f.close();
  }
});

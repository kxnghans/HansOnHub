import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { VisibilityRecovery } from "../../../src/contracts";
import { createMcpHttpHandler } from "../../../src/server/mcp-http";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

const rejected: VisibilityRecovery = {
  category: "browser_rejected",
  mode: "headless",
  runInBackground: "on",
  tab: { tabId: "tab_1" },
  eligible: false,
  approvalNeeded: false,
  transition: "available",
  nextAction: "operator_handoff",
  blocker: "run_in_background_on",
};

async function callTool(name: string, args: Record<string, unknown>, recovery: VisibilityRecovery) {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-vr-"));
  dirs.push(homeDir);
  const store = new SqliteStateStore(path.join(homeDir, "hansonhub.db"));
  try {
    const profile = store.createProfile({ id: "work", name: "Work", userDataDir: path.join(homeDir, "p") });
    const { token } = store.createClient("executor-test");
    const page = {
      url: "https://accounts.example.com/v3/signin/rejected",
      origin: "https://accounts.example.com",
      title: "Sign in",
      authStatus: "needs_reauth" as const,
      classification: "ready" as const,
      text: "This browser or app may not be secure",
      accessibilitySnapshot: null,
      truncated: false,
      visibilityRecovery: recovery,
    };
    const browser = {
      listActiveProfileIds: async () => [profile.id],
      getProfileRuntimeStatus: async () => ({ running: true, attached: true, runtime: { headless: true } }),
      // Dispatch succeeds; the destination still rejected the browser.
      interact: async () => ({ executed: true, status: "executed" as const, url: page.url, origin: page.origin, reasonCode: "ALLOWED", message: "Clicked @e1" }),
      readPage: async () => page,
      sessionStatus: async () => ({
        profileId: profile.id, browserRunning: true, attached: true, activeUrl: page.url, activeOrigin: page.origin,
        status: "needs_reauth" as const, operatorMessage: "", visibilityRecovery: recovery,
      }),
    };
    const handler = createMcpHttpHandler({ store, policy: new PolicyEvaluator(store), browser: browser as never, homeDir });
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    const init = await handler.handleRequest(new Request("http://127.0.0.1/mcp", {
      method: "POST", headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "executor-test", version: "1.0.0" } } }),
    }));
    const sessionId = init.headers.get("mcp-session-id") ?? "";
    const res = await handler.handleRequest(new Request("http://127.0.0.1/mcp", {
      method: "POST", headers: { ...headers, "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: { profileId: profile.id, ...args } } }),
    }));
    const envelope = (await res.json()) as { result?: { content?: Array<{ text?: string }> } };
    return JSON.parse(envelope.result?.content?.[0]?.text ?? "{}") as {
      executed?: boolean;
      reasonCode?: string;
      visibilityRecovery?: VisibilityRecovery;
      snapshot?: { visibilityRecovery?: VisibilityRecovery };
      recommended_next_steps?: string[];
    };
  } finally {
    store.close();
  }
}

describe("visibilityRecovery MCP contract", () => {
  it("keeps dispatch ALLOWED separate and preserves recovery through compact interact snapshots", async () => {
    const out = await callTool("interact", { type: "click", ref: "@e1", returnSnapshot: true }, rejected);
    expect(out.executed).toBe(true);
    expect(out.reasonCode).toBe("ALLOWED");
    expect(out.snapshot?.visibilityRecovery).toEqual(rejected);
    expect(out.visibilityRecovery).toEqual(rejected);
    expect(out.recommended_next_steps?.[0]).toContain("Run in background is On");
    expect(out.recommended_next_steps?.[0]).toContain("Do not resubmit credentials");
  });
  it("leads read_page and session_status guidance with visibilityRecovery", async () => {
    const read = await callTool("read_page", {}, rejected);
    expect(read.visibilityRecovery).toEqual(rejected);
    expect(read.recommended_next_steps?.[0]).toContain("Hub cannot switch automatically");
    const status = await callTool("session_status", {}, rejected);
    expect(status.visibilityRecovery).toEqual(rejected);
    expect(status.recommended_next_steps?.[0]).toContain("Hub cannot switch automatically");
  });
  it("omits visibilityRecovery for an ordinary page", async () => {
    const out = await callTool("interact", { type: "click", ref: "@e1", returnSnapshot: true }, undefined as never);
    expect(out.visibilityRecovery).toBeUndefined();
  });
  it("forwards expectedAccount on navigate, read_page, and session_status and surfaces non-blocking account_mismatch", async () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-vr-acct-"));
    dirs.push(homeDir);
    const store = new SqliteStateStore(path.join(homeDir, "hansonhub.db"));
    try {
      const profile = store.createProfile({ id: "work", name: "Work", userDataDir: path.join(homeDir, "p") });
      const { token } = store.createClient("executor-test");
      const seen: Array<{ tool: string; expectedAccount?: string }> = [];
      const mismatch: VisibilityRecovery = {
        category: "account_mismatch",
        mode: "headless",
        runInBackground: "auto",
        eligible: false,
        approvalNeeded: false,
        transition: "none",
        nextAction: "operator_complete",
      };
      const pick = (tool: string, expectedAccount?: string) => {
        seen.push({ tool, expectedAccount });
        return expectedAccount === "expected@example.com" ? mismatch : undefined;
      };
      const browser = {
        listActiveProfileIds: async () => [profile.id],
        getProfileRuntimeStatus: async () => ({ running: true, attached: true, runtime: { headless: true } }),
        navigate: async (_c: string, _p: string, url: string, opts?: { expectedAccount?: string }) => ({
          url, origin: "https://app.example.com", title: "Home", httpStatus: 200, authStatus: "authenticated" as const,
          visibilityRecovery: pick("navigate", opts?.expectedAccount),
        }),
        readPage: async (_c: string, _p: string, opts?: { expectedAccount?: string }) => ({
          url: "https://app.example.com/", origin: "https://app.example.com", title: "Home", authStatus: "authenticated" as const,
          text: "Dashboard", accessibilitySnapshot: null, truncated: false, untrustedContentNotice: "untrusted",
          visibilityRecovery: pick("read_page", opts?.expectedAccount),
        }),
        sessionStatus: async (_c: string, _p: string, _o?: string, target?: { expectedAccount?: string }) => ({
          profileId: profile.id, browserRunning: true, attached: true, activeUrl: "https://app.example.com/", activeOrigin: "https://app.example.com",
          status: "authenticated" as const, operatorMessage: "",
          visibilityRecovery: pick("session_status", target?.expectedAccount),
        }),
      };
      const handler = createMcpHttpHandler({ store, policy: new PolicyEvaluator(store), browser: browser as never, homeDir });
      const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
      const init = await handler.handleRequest(new Request("http://127.0.0.1/mcp", {
        method: "POST", headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "executor-test", version: "1.0.0" } } }),
      }));
      const sessionId = init.headers.get("mcp-session-id") ?? "";
      const invoke = async (id: number, name: string, args: Record<string, unknown>) => {
        const res = await handler.handleRequest(new Request("http://127.0.0.1/mcp", {
          method: "POST", headers: { ...headers, "mcp-session-id": sessionId },
          body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: { profileId: profile.id, ...args } } }),
        }));
        const env = (await res.json()) as { result?: { content?: Array<{ text?: string }> } };
        return JSON.parse(env.result?.content?.[0]?.text ?? "{}") as { text?: string; authStatus?: string; status?: string; visibilityRecovery?: VisibilityRecovery };
      };
      const nav = await invoke(2, "navigate", { url: "https://app.example.com/", expectedAccount: "expected@example.com" });
      expect(nav.authStatus).toBe("authenticated");
      expect(nav.visibilityRecovery).toEqual(mismatch);
      const read = await invoke(3, "read_page", { expectedAccount: "expected@example.com" });
      expect(read.text).toBe("Dashboard");
      expect(read.visibilityRecovery).toEqual(mismatch);
      const status = await invoke(4, "session_status", { expectedAccount: "expected@example.com" });
      expect(status.status).toBe("authenticated");
      expect(status.visibilityRecovery).toEqual(mismatch);
      const clean = await invoke(5, "read_page", { expectedAccount: "actual@example.com" });
      expect(clean.visibilityRecovery).toBeUndefined();
      expect(seen).toEqual([
        { tool: "navigate", expectedAccount: "expected@example.com" },
        { tool: "read_page", expectedAccount: "expected@example.com" },
        { tool: "session_status", expectedAccount: "expected@example.com" },
        { tool: "read_page", expectedAccount: "actual@example.com" },
      ]);
    } finally {
      store.close();
    }
  });
});

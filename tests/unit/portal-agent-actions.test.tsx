import { describe, expect, test } from "bun:test";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { sessionAvailability } from "../../portal/src/components/LiveSessions";
import { LiveChallengeBanner } from "../../portal/src/components/LiveChallengeBanner";
import { VaultBindingForm } from "../../portal/src/components/VaultBindingForm";
import { agentActionsPreset, writeAgentActions } from "../../portal/src/utils/agent-actions";
import type { PortalAdapter, PortalLiveChallenge, PortalProfile } from "../../portal/src/types";
import type { Controls } from "../../src/contracts/controls";
import { resolveControls } from "../../src/contracts/resolve-controls";

describe("Portal Agent Actions", () => {
  test("changes only supported actions; preserves legacy permission preset and locked flags", () => {
    const layer: Controls["hub"] = { permissionsPreset: "block", read: true, write: false };
    const controls: Controls = { hub: layer, node: {}, profiles: {}, advanced: [], grants: [] };
    writeAgentActions(layer, "allow");
    expect(layer).toEqual({
      permissionsPreset: "block", read: true, write: false,
      agentActionsPreset: "allow",
      allowAgentsToAddSites: true, agentSecretsSignIn: "allow",
      systemManagement: "allow", securityConfig: "ask",
    });
    const effective = resolveControls(controls);
    expect(effective.write).toBe(false);
    expect(effective.strictMode).toBe(true);
    expect(agentActionsPreset(effective)).toBe("allow");
  });

  test("partial updates preserve omitted controls and the existing preset in place", () => {
    const layer: Controls["hub"] = { agentActionsPreset: "block", systemManagement: "block", securityConfig: "block" };
    const partial = { allowAgentsToAddSites: true, agentSecretsSignIn: "ask" as const };
    expect(agentActionsPreset(partial)).toBe("ask");
    writeAgentActions(layer, partial);
    expect(layer).toEqual({ ...partial, agentActionsPreset: "block", systemManagement: "block", securityConfig: "block" });
  });

  test("reads device inheritance and mixed settings without adding grants or mutating the parent", () => {
    const controls: Controls = {
      hub: { agentSecretsSignIn: "ask", allowAgentsToAddSites: true },
      node: { allowAgentsToAddSites: false },
      profiles: {}, advanced: [], grants: [],
    };
    expect(agentActionsPreset(resolveControls(controls))).toBe("custom");
    writeAgentActions(controls.node, "block");
    expect(agentActionsPreset(resolveControls(controls))).toBe("block");
    expect(controls.hub).toEqual({ agentSecretsSignIn: "ask", allowAgentsToAddSites: true });
    expect(controls.grants).toEqual([]);
  });
});

describe("Local vault binding picker", () => {
  const profile = { id: "managed", name: "Work Browser", isProtected: false } as PortalProfile;
  const keys = [
    { vault: "infisical", key: "CHOSEN_KEY", boundOrigins: [], canBind: true as const },
    { vault: "other", key: "NOT_VERIFIED", boundOrigins: [] },
  ];
  const bind = async () => { throw new Error("Read-only rendering must not submit"); };
  const render = (profiles: PortalProfile[], sourceKeys = keys) =>
    renderToStaticMarkup(createElement(VaultBindingForm, { keys: sourceKeys, profiles, bind, onBound() {} }));

  test("shows only verified names and excludes protected profiles", () => {
    const html = render([profile, { ...profile, id: "protected", name: "Private", isProtected: true }]);
    expect(html).toContain("CHOSEN_KEY");
    expect(html).toContain("Work Browser");
    expect(html).not.toContain("NOT_VERIFIED");
    expect(html).not.toContain("Private");
    expect(html).toContain("Each use still requires approval");
  });

  test("hides unavailable bindings rather than inventing availability", () => {
    expect(render([{ ...profile, isProtected: true }])).toBe("");
    expect(render([profile], [keys[1]!])).toBe("");
  });

  test("explains unavailable active profiles without exposing a host or a watch button", () => {
    const snapshot = {
      auth: {}, status: {}, nodes: [{ id: "mac", name: "Mac", status: "online" }],
      profiles: [
        { ...profile, nodeId: "mac", browserRunning: true, isProtected: true, watchHost: "private.example" },
        { ...profile, id: "offline", nodeId: "away", browserRunning: false, lastReportedRunning: true },
        { ...profile, id: "stopped", nodeId: "mac", browserRunning: false },
      ],
    } as Parameters<typeof sessionAvailability>[0];
    const state = sessionAvailability(snapshot);
    expect(state.sessions).toHaveLength(0);
    expect(state.unavailable.map(item => item.reason)).toEqual(["Protected profile", "Device offline"]);
    expect(JSON.stringify(state)).not.toContain("private.example");
  });

  test("OTP banner gives the account, sequence, expiry and recovery instructions", () => {
    const html = renderToStaticMarkup(createElement(LiveChallengeBanner, {
      challenges: [{ id: "otp", kind: "otp", domain: "login.example", method: "authenticator",
        source: "Bitwarden", account: "member@example.test", returnHost: "shop.example",
        action: "Enter the current code.", expiresAt: new Date(Date.now() + 60000).toISOString() }],
      adapter: { mode: "cloud" } as PortalAdapter, formatClientName: String, onRefresh() {},
    }));
    for (const text of ["Bitwarden", "member@example.test", "return to shop.example", "Request expires",
      "30-second", "share codes in chat", "Paste"]) expect(html).toContain(text);
  });

  test("renders exact restart and stop titles on system management approval cards", () => {
    const base = {
      id: "chg_sys_1",
      kind: "auto_launch" as const,
      clientId: "client-a",
      profileId: "work",
      nodeName: "mac-studio",
      browserName: "Chrome",
      profileName: "Work",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const renderBanner = (challenge: PortalLiveChallenge) =>
      renderToStaticMarkup(
        createElement(LiveChallengeBanner, {
          challenges: [challenge],
          adapter: { mode: "cloud", respondChallenge: async () => ({ ok: true }) } as unknown as PortalAdapter,
          formatClientName: (id: string) => id,
          onResolved: () => {},
        }),
      );
    const restartHtml = renderBanner({
      ...base,
      operation: "system:restart",
      promptText: "Approve restarting this browser profile",
    });
    expect(restartHtml).toContain("Restart browser");
    expect(restartHtml).toContain("Approve restarting this browser profile");
    expect(restartHtml).not.toContain("Launch browser");

    const stopHtml = renderBanner({
      ...base,
      operation: "system:stop",
      promptText: "Approve stopping this browser profile",
    });
    expect(stopHtml).toContain("Stop browser");
    expect(stopHtml).toContain("Approve stopping this browser profile");
  });
});

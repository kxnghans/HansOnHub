import { describe, expect, test } from "bun:test";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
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

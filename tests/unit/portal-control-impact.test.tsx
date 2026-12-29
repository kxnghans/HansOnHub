import { describe, expect, test } from "bun:test";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import {
  ControlImpactBody,
  applyControlImpactSelection,
} from "../../portal/src/components/ControlImpact";
import { buildProfileSiteRows } from "../../portal/src/utils/workspace";
import type { ControlState, PortalNode, PortalOriginPolicy, PortalProfile } from "../../portal/src/types";
import { resolveControls } from "../../src/contracts/resolve-controls";

function makeControlState(overrides?: Partial<ControlState["controls"]>, revision = 1): ControlState {
  return {
    revision,
    applied: revision,
    controls: {
      hub: {},
      node: {},
      profiles: {},
      advanced: [],
      grants: [],
      ...overrides,
    },
  };
}

const nodes: PortalNode[] = [
  { id: "mac", name: "kxbs-macstu", status: "online", platform: "darwin" },
  { id: "win", name: "kxbs-asus-zen", status: "offline", platform: "win32" },
];

const profiles: PortalProfile[] = [
  { id: "guest", nodeId: "mac", name: "Default Guest Profile", healthStatus: "unknown", isProtected: false },
  { id: "studio", nodeId: "mac", name: "Mac Studio", healthStatus: "unknown", isProtected: false },
  { id: "vault", nodeId: "mac", name: "Private Vault", healthStatus: "unknown", isProtected: true },
  { id: "win-guest", nodeId: "win", name: "Default Guest Profile", healthStatus: "unknown", isProtected: false },
];

describe("ControlImpact tile modal & override handling", () => {
  test("renders compact visual tiles with accurate Online/Syncs online, Already set, Override, Queued, and Protected states", () => {
    const states: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: true },
        profiles: {
          studio: { files: false, submitAndDelete: false },
        },
      }),
      win: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: false, submitAndDelete: false },
      }),
    };
    const draft: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: true },
        profiles: {
          studio: { files: false, submitAndDelete: false },
        },
      }),
      win: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: true },
      }),
    };

    const html = renderToStaticMarkup(
      createElement(ControlImpactBody, {
        nodes,
        profiles,
        clients: [],
        draft,
        states,
        scope: "hub",
        busy: false,
        grantText: "Updated grants",
        close: () => {},
        save: () => {},
      }),
    );

    // Visual summary chips + device badges replace prose boilerplate.
    expect(html).not.toContain("Unchecked profiles keep a profile override");
    expect(html).not.toContain("Waiting for device");
    expect(html).not.toContain("Existing override retained");
    expect(html).toContain("Online");
    expect(html).toContain("Syncs online");
    expect(html).toContain("Files");
    expect(html).toContain("Submit &amp; delete");
    expect(html).toContain("0 of 1 profile");
    expect(html).toContain("1 of 1 profile");
    expect(html).toContain("1 unchanged · Already set");
    expect(html).toContain("Apply to 1 profile");

    // Accurate per-profile tile tags:
    // - mac:guest already inherits Allow -> Already set (not falsely labeled override)
    // - mac:studio has profile override -> interactive Override tile
    // - mac:vault is protected -> locked Protected tile
    // - win:win-guest is on offline node and inherits new Allow -> interactive Queued tile
    expect(html).toContain("Already set");
    expect(html).toContain("Override");
    expect(html).toContain("Protected");
    expect(html).toContain("Queued");
    expect(html).toContain('role="checkbox"');
  });

  test("renders before→after preset and capability diffs, unchanged summary, and conflict reload banner", () => {
    const states: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: false, submitAndDelete: false },
      }),
    };
    const draft: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: true },
      }),
    };

    const html = renderToStaticMarkup(
      createElement(ControlImpactBody, {
        nodes: [nodes[0]!],
        profiles: [profiles[0]!],
        clients: [],
        draft,
        states,
        scope: "hub",
        scopeLabel: "Global",
        busy: false,
        grantText: "Updated grants",
        conflictError: "Revision conflict detected on another session.",
        onReloadLatest: () => {},
        close: () => {},
        save: () => {},
      }),
    );

    expect(html).toContain("Preset");
    expect(html).toContain("Ask → Allow");
    expect(html).toContain("Off → On");
    expect(html).not.toContain("Unchanged: Read On, Write On, Strict mode Off");
    expect(html).toContain("Revision conflict detected on another session.");
    expect(html).toContain("Reload latest controls");
    expect(html).toContain("Apply to 1 profile");
  });

  test("keeps Cancel and the exact apply count in the action footer while a draft is reviewed", () => {
    const states = {
      mac: makeControlState({ hub: { files: false } }),
      win: makeControlState({ hub: { files: false } }),
    };
    const draft = {
      mac: makeControlState({ hub: { files: true } }),
      win: makeControlState({ hub: { files: true } }),
    };
    const render = (busy: boolean) => renderToStaticMarkup(
      createElement(ControlImpactBody, {
        nodes,
        profiles,
        clients: [],
        draft,
        states,
        scope: "hub",
        busy,
        grantText: "Updated grants",
        close: () => { throw new Error("Cancel must wait for activation"); },
        save: () => { throw new Error("Save must wait for activation"); },
      }),
    );

    const idleFooter = render(false).split('class="impact-modal-actions"')[1]!;
    expect(idleFooter).toContain(">Cancel<");
    expect(idleFooter).toContain(">Apply to 3 profiles<");
    expect(idleFooter).not.toContain('disabled=""');

    const savingFooter = render(true).split('class="impact-modal-actions"')[1]!;
    expect(savingFooter).toContain(">Saving…<");
    expect(savingFooter.match(/disabled=""/g)).toHaveLength(2);
    expect(states.mac.controls.hub.files).toBe(false);
    expect(states.win.controls.hub.files).toBe(false);
  });

  test("activating an overridden tile clears conflicting profile overrides so it inherits the new Global default", () => {
    const states: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: false, submitAndDelete: false },
        profiles: {
          studio: { files: false, submitAndDelete: false },
        },
      }),
    };
    const draft: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: true },
        profiles: {
          studio: { files: false, submitAndDelete: false },
        },
      }),
    };

    // Without activating the override tile, studio keeps its override.
    const unchanged = applyControlImpactSelection({
      draft,
      states,
      profiles,
      scope: "hub",
      excluded: [],
      adoptOverrides: [],
    });
    expect(resolveControls(unchanged.mac!.controls, { profileId: "studio" }).files).toBe(false);

    // Activating mac:studio clears the conflicting profile override so it inherits Global Allow.
    const adopted = applyControlImpactSelection({
      draft,
      states,
      profiles,
      scope: "hub",
      excluded: [],
      adoptOverrides: ["mac:studio"],
    });
    const resolved = resolveControls(adopted.mac!.controls, { profileId: "studio" });
    expect(resolved.files).toBe(true);
    expect(resolved.submitAndDelete).toBe(true);
    expect(adopted.mac!.controls.profiles.studio).toBeUndefined();
  });

  test("deselecting an inheriting tile preserves its prior values as a profile override", () => {
    const states: Record<string, ControlState> = {
      win: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: false, submitAndDelete: false },
      }),
    };
    const draft: Record<string, ControlState> = {
      win: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: true },
      }),
    };

    const next = applyControlImpactSelection({
      draft,
      states,
      profiles,
      scope: "hub",
      excluded: ["win:win-guest"],
      adoptOverrides: [],
    });
    const resolved = resolveControls(next.win!.controls, { profileId: "win-guest" });
    expect(resolved.files).toBe(false);
    expect(resolved.submitAndDelete).toBe(false);
    expect(next.win!.controls.hub.files).toBe(true);
  });

  test("surfaces and clears device-level overrides masking Global changes instead of showing Already set", () => {
    const states: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: false, submitAndDelete: false, keepAwake: "running" },
        node: { files: false, submitAndDelete: false, keepAwake: "off" },
      }),
    };
    const draft: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: true, keepAwake: "always" },
        node: { files: false, submitAndDelete: false, keepAwake: "off" },
      }),
    };

    const html = renderToStaticMarkup(
      createElement(ControlImpactBody, {
        nodes: [nodes[0]!],
        profiles: [profiles[0]!],
        clients: [],
        draft,
        states,
        scope: "hub",
        busy: false,
        grantText: "Updated grants",
        close: () => {},
        save: () => {},
      }),
    );

    expect(html).toContain("Device override");
    expect(html).toContain("Overrides global");
    expect(html).not.toContain("Already set");

    const cleared = applyControlImpactSelection({
      draft,
      states,
      profiles: [profiles[0]!],
      scope: "hub",
      excluded: [],
      adoptOverrides: [],
      adoptNodeOverrides: ["mac"],
    });
    const resolved = resolveControls(cleared.mac!.controls, { profileId: "guest" });
    expect(resolved.files).toBe(true);
    expect(resolved.submitAndDelete).toBe(true);
    expect(resolved.keepAwake).toBe("always");
    expect(cleared.mac!.controls.node.files).toBeUndefined();
    expect(cleared.mac!.controls.node.keepAwake).toBeUndefined();
  });

  test("buildProfileSiteRows clears hasMixedModes as soon as an optimistic unified mode is picked", () => {
    const policies: PortalOriginPolicy[] = [
      {
        id: "p1",
        nodeId: "mac",
        clientId: "claude",
        profileId: "guest",
        origin: "https://example.com",
        readAllowed: true,
        interactMode: "allow",
        revokedAt: null,
      },
      {
        id: "p2",
        nodeId: "mac",
        clientId: "cursor",
        profileId: "guest",
        origin: "https://example.com",
        readAllowed: false,
        interactMode: "deny",
        revokedAt: null,
      },
    ];

    const mixedRows = buildProfileSiteRows(profiles[0]!, [], policies);
    expect(mixedRows[0]?.hasMixedModes).toBe(true);

    const unifiedRows = buildProfileSiteRows(profiles[0]!, [], policies, {
      "mac::guest::https://example.com": "allow",
    });
    expect(unifiedRows[0]?.hasMixedModes).toBe(false);
    expect(unifiedRows[0]?.interactMode).toBe("allow");
  });

  test("P0 #3: adopting a profile or device override clears ONLY changed keys and preserves unrelated overrides", () => {
    // Explicit profile override: both `write: false` and `files: false`, while Global enables `write: true` (files stays true).
    const states: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: false, files: true, submitAndDelete: false },
        profiles: {
          studio: { write: false, files: false, submitAndDelete: false },
        },
      }),
    };
    const draft: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: false },
        profiles: {
          studio: { write: false, files: false, submitAndDelete: false },
        },
      }),
    };

    const adopted = applyControlImpactSelection({
      draft,
      states,
      profiles,
      scope: "hub",
      excluded: [],
      adoptOverrides: ["mac:studio"],
    });
    const studioResolved = resolveControls(adopted.mac!.controls, { profileId: "studio" });
    // Edited key (`write`) adopts the new Global value (`true`), while unrelated `files: false` stays strictly preserved!
    expect(studioResolved.write).toBe(true);
    expect(studioResolved.files).toBe(false);
    expect(studioResolved.submitAndDelete).toBe(false);
    expect(adopted.mac!.controls.profiles.studio?.files).toBe(false);

    // Preset-backed profile override (`permissionsPreset: "block"`): editing only `write` must materialize
    // unrelated keys (files/submitAndDelete/strictMode) before clearing the preset so zero silent widening occurs!
    const presetStates: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: false, files: true, submitAndDelete: true },
        profiles: {
          studio: { permissionsPreset: "block" },
        },
      }),
    };
    const presetDraft: Record<string, ControlState> = {
      mac: makeControlState({
        hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: true },
        profiles: {
          studio: { permissionsPreset: "block" },
        },
      }),
    };
    const presetAdopted = applyControlImpactSelection({
      draft: presetDraft,
      states: presetStates,
      profiles,
      scope: "hub",
      excluded: [],
      adoptOverrides: ["mac:studio"],
    });
    const presetResolved = resolveControls(presetAdopted.mac!.controls, { profileId: "studio" });
    expect(presetResolved.write).toBe(true);
    expect(presetResolved.files).toBe(false);
    expect(presetResolved.submitAndDelete).toBe(false);
  });
});

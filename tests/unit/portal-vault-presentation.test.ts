import { describe, expect, test } from "bun:test";
import { setVaultAccess, vaultPresentation } from "../../portal/src/utils/vault-presentation";
import type { PortalDetectedVault } from "../../portal/src/types";

const provider: PortalDetectedVault = { id: "infisical", label: "Infisical", installed: true };
describe("Portal provider connection states", () => {
  test("unverified hosted settings never report Active", () => {
    expect(vaultPresentation(false, true, { ...provider, state: "ready" }))
      .toMatchObject({ connected: false, action: "Connect", badge: null });
  });
  test("installed, locked, and unconfigured providers require verification", () => {
    for (const p of [provider, { ...provider, state: "locked" as const }, { ...provider, state: "ready" as const, configured: false }]) {
      expect(vaultPresentation(true, true, p))
        .toMatchObject({ connected: false, action: "Verify", badge: "Needs attention" });
    }
  });
  test("a ready provider is active only when specifically enabled", () => {
    const scoped = { ...provider, state: "ready" as const, configured: true };
    expect(vaultPresentation(true, false, scoped)).toMatchObject({ connected: false, action: "Connect" });
    expect(vaultPresentation(true, true, scoped)).toMatchObject({ connected: true, action: "Manage", badge: "Active" });
  });
});

test("changing one provider preserves all sibling controls and doesn't create display defaults", () => {
  const chosen = { id: "infisical", kind: "infisical" as const, label: "Work vault" };
  const other = { id: "corp", kind: "cli" as const, label: "Security", enabled: true };
  expect(setVaultAccess(undefined, chosen, false)).toEqual([{ ...chosen, enabled: false }]);
  expect(setVaultAccess([other], chosen, false)).toEqual([other, { ...chosen, enabled: false }]);
  expect(setVaultAccess([other, { ...chosen, label: "Preserve label", enabled: false }], chosen, true))
    .toEqual([other, { ...chosen, label: "Preserve label", enabled: true }]);
  expect(vaultPresentation(true, true, undefined, false)).toMatchObject({ action: "Connect", badge: null });
});

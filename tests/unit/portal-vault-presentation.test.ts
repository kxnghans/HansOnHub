import { describe, expect, test } from "bun:test";
import { liveVaultStates } from "@hansonhub/contracts/provider-issues";
import { deviceVault, hostedVault, setVaultAccess, vaultPresentation } from "../../portal/src/utils/vault-presentation";
import type { PortalDetectedVault, PortalNode } from "../../portal/src/types";

const provider: PortalDetectedVault = { id: "infisical", label: "Infisical", installed: true };
describe("Portal provider connection states", () => {
  test("distinguishes login, scope, access, and verification across providers", () => {
    expect(vaultPresentation(false, true, provider).badge).toBe("Not checked");
    const ready = { ...provider, state: "ready" as const, configured: true, verification: "verified" as const };
    expect(vaultPresentation(true, true, ready)).toMatchObject({ connected: true, action: "Manage", badge: "Connected" });
    expect(vaultPresentation(true, false, ready).badge).toBe("Access off");
    expect(vaultPresentation(true, true, { ...ready, verification: "unverified" }).badge).toBe("Not verified");
    expect(vaultPresentation(true, true, { ...ready, configured: false }).action).toBe("Choose project");
    expect(vaultPresentation(true, true, { ...ready, id: "1password", verification: "locked" }).action).toBe("Unlock");
    expect(vaultPresentation(true, true, { ...ready, id: "bitwarden", diagnostic: "unauthenticated" }).action).toBe("Sign in");
  });

  test("live operator state excludes names, hints, private providers and cached or offline success", () => {
    const rows = [{ ...provider, configured: true, state: "ready", verification: "verified", setupHint: "private" },
      { id: "private", state: "ready", configured: true, verification: "verified" }];
    const vaultStates = liveVaultStates(rows);
    expect(vaultStates).toEqual([{ id: "infisical", state: "ready" }]);
    const desktop = { status: "online", vaultStates } as PortalNode;
    const laptop = { ...desktop, vaultStates: liveVaultStates(rows, [{ id: "infisical", enabled: false }]) };
    expect(deviceVault(laptop, "infisical").badge).toBe("Access off");
    expect(hostedVault([desktop, laptop], "infisical")).toMatchObject({ badge: "1 of 2 connected", exception: true });
    expect(hostedVault([desktop, { ...desktop, status: "offline" }], "infisical")).toMatchObject({
      badge: "1 of 2 connected",
      connected: true,
      exception: false,
    });
    expect(hostedVault([desktop, { ...desktop, status: "revoked" }], "infisical")).toMatchObject({
      badge: "Connected",
      connected: true,
      exception: false,
    });
    expect(hostedVault([{ ...desktop, status: "offline" }], "infisical").badge).toBe("Offline");
    expect(deviceVault({ ...desktop, vaultStates: undefined, vaults: [{ ...provider, configured: true, state: "ready" }] },
      "infisical")).toMatchObject({ connected: false, badge: "Configured", action: "Details" });
  });
});

test("changing one provider preserves all sibling controls and doesn't create display defaults", () => {
  const chosen = { id: "infisical", kind: "infisical" as const, label: "Work vault" };
  const other = { id: "corp", kind: "cli" as const, label: "Security", enabled: true };
  expect(setVaultAccess(undefined, chosen, false)).toEqual([{ ...chosen, enabled: false }]);
  expect(setVaultAccess([other], chosen, false)).toEqual([other, { ...chosen, enabled: false }]);
  expect(setVaultAccess([other, { ...chosen, label: "Preserve label", enabled: false }], chosen, true))
    .toEqual([other, { ...chosen, label: "Preserve label", enabled: true }]);
  expect(vaultPresentation(true, true, undefined)).toMatchObject({ action: "Details", badge: "Not checked" });
});

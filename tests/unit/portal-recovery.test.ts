import { expect, test } from "bun:test";
import { pastedOtp } from "../../portal/src/utils/otp";
import { derivePortalNotifications } from "../../portal/src/utils/notifications";
import { providerIssues } from "@hansonhub/contracts/provider-issues";
import { isCliRuntimeFailure } from "../../src/browser/vault/health";

test("paste finds one complete code before enforcing length and never merges unrelated numbers", () => {
  expect(pastedOtp("Your code is 012 345. Expires in 10 minutes.", 6)).toBe("012345");
  expect(pastedOtp("Your code is:\n012 345\r\n2026 Acme", 6)).toBe("012345");
  expect(pastedOtp("123\u202f456\n10 minutes", 6)).toBe("123456");
  expect(pastedOtp("123456\n987654", 6)).toBeNull();
  expect(pastedOtp(" 12-34-56 ", 6)).toBe("123456");
  expect(pastedOtp("AB23CD", 6)).toBe("AB23CD");
  expect(pastedOtp("123456 or 987654", 6)).toBeNull();
  expect(pastedOtp("Your code is", 6)).toBeNull();
  expect(pastedOtp("12345678901234", 6)).toBeNull();
});

test("one action per provider per online device, no stale or unconfigured alerts", () => {
  const provider = { id: "bitwarden", configured: true, verification: "locked" };
  const issues = providerIssues([provider, { ...provider, diagnostic: "runtime_error" },
    { ...provider, id: "infisical", configured: false }, { ...provider, id: "1password", verification: "unverified" }]);
  expect(issues).toEqual([{ id: "bitwarden", reason: "runtime_error" }]);
  const base = { approvals: [], proposals: [], profiles: [], settingProposals: [] };
  const result = derivePortalNotifications({ ...base, nodes: [{ id: "a", status: "online", issues },
    { id: "b", status: "offline", issues }] });
  expect(result.counts.total).toBe(1);
  expect(result.describeNewItems(new Set())?.focusId).toBe("vault:a:bitwarden");
  expect(result.describeNewItems(new Set(result.actionableIds))).toBeNull();
  expect(derivePortalNotifications({ ...base, nodes: [{ id: "a", status: "online", issues: [] }] }).counts.total).toBe(0);
  expect(isCliRuntimeFailure({ code: "ENOENT" })).toBe(true);
  expect(isCliRuntimeFailure({ code: 127 })).toBe(true);
  expect(isCliRuntimeFailure({ code: 1 })).toBe(false);
});

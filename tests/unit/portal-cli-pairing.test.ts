import { describe, expect, it } from "bun:test";
import { hasLegacyCliPairingQuery } from "../../portal/src/utils/cli-pairing";

describe("Legacy loopback CLI pairing detection", () => {
  it("detects legacy cli_pair=1 query parameters", () => {
    expect(hasLegacyCliPairingQuery("?cli_pair=1", "")).toBe(true);
    expect(hasLegacyCliPairingQuery("", "#workspace?cli_pair=1")).toBe(true);
  });

  it("detects legacy cli_port and cli_state parameters from query or hash", () => {
    expect(hasLegacyCliPairingQuery("?cli_port=54321&cli_state=abc123", "")).toBe(true);
    expect(hasLegacyCliPairingQuery("", "#console?cli_port=54321&cli_state=abc123")).toBe(true);
  });

  it("ignores normal workspace and device pairing URLs", () => {
    expect(hasLegacyCliPairingQuery("", "")).toBe(false);
    expect(hasLegacyCliPairingQuery("?code=ABCD-2345", "")).toBe(false);
    expect(hasLegacyCliPairingQuery("", "#workspace")).toBe(false);
  });
});

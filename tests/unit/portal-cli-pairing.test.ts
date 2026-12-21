import { describe, expect, it } from "bun:test";
import {
  isValidNodeId,
  parseCliPairingFromLocation,
  sanitizeSuggestedNodeId,
} from "../../portal/src/utils/cli-pairing";

describe("Portal CLI login pairing parser", () => {
  const validState = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("parses cli_port, cli_state, and node_id from hash console routes", () => {
    const parsed = parseCliPairingFromLocation(
      "",
      `#console?cli_port=54321&cli_state=${validState}&node_id=Mac-Studio`
    );
    expect(parsed).toEqual({
      port: 54321,
      state: validState,
      suggestedNodeId: "mac-studio",
    });
  });

  it("parses cli_port and cli_state from search query parameters", () => {
    const parsed = parseCliPairingFromLocation(
      `?cli_port=12345&cli_state=${validState}&node_id=office_01`,
      "#workspace"
    );
    expect(parsed).toEqual({
      port: 12345,
      state: validState,
      suggestedNodeId: "office_01",
    });
  });

  it("rejects out-of-range ports and malformed states", () => {
    expect(parseCliPairingFromLocation("", `#console?cli_port=80&cli_state=${validState}`)).toBeNull();
    expect(parseCliPairingFromLocation("", `#console?cli_port=70000&cli_state=${validState}`)).toBeNull();
    expect(parseCliPairingFromLocation("", "#console?cli_port=54321&cli_state=short")).toBeNull();
    expect(parseCliPairingFromLocation("", "#workspace")).toBeNull();
  });

  it("sanitizes suggested node IDs and validates node ID syntax", () => {
    expect(sanitizeSuggestedNodeId("  My Mac Studio! ")).toBe("my-mac-studio-");
    expect(sanitizeSuggestedNodeId("!!!")).toBe("workstation-main");
    expect(isValidNodeId("mac-studio")).toBe(true);
    expect(isValidNodeId("-bad")).toBe(false);
  });
});

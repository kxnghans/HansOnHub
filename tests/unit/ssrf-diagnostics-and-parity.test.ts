import { describe, expect, test } from "bun:test";
import { frictionSteps } from "../../src/server/mcp-recovery-guidance";
import { normalizeSiteOriginInput } from "../../portal/src/utils/workspace";

describe("SSRF diagnostics and Portal validation parity", () => {
  test("frictionSteps provides explicit SSRF guidance instead of suggesting hansonhub allow", () => {
    const steps = frictionSteps("ORIGIN_NOT_ALLOWED", "SSRF_BLOCKED");
    expect(steps).toBeDefined();
    expect(steps![0]).toContain("SSRF policy");
    expect(steps![0]).toContain("HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1");
  });

  test("Portal normalizeSiteOriginInput rejects loopback and RFC 1918 private hosts", () => {
    for (const candidate of [
      "http://localhost:3000",
      "localhost",
      "http://127.0.0.1:4321",
      "http://192.168.1.10",
      "http://169.254.169.254",
      "*.127.0.0.1",
      "*.dev.localhost",
      "https://*.192.168.0.1",
    ]) {
      const parsed = normalizeSiteOriginInput(candidate);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.error).toContain("SSRF policy");
      }
    }

    const okPublic = normalizeSiteOriginInput("https://github.com/kxnghans");
    expect(okPublic.ok).toBe(true);
    if (okPublic.ok) {
      expect(okPublic.origin).toBe("https://github.com");
    }
  });
});

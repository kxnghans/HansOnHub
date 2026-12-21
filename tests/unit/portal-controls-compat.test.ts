import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  sanitizeControlsForDaemon,
  supportsExtendedControls,
} from "../../portal/src/utils/controls-compat";
import type { Controls } from "../../src/contracts/controls";

// Mirrors the released v0.1.0-beta.15 strict scope schema so regressions fail immediately.
const beta15ScopeSchema = z
  .object({
    permissionsPreset: z.enum(["block", "ask", "allow", "custom"]).optional(),
    strictMode: z.boolean().optional(),
    read: z.boolean().optional(),
    write: z.boolean().optional(),
    files: z.boolean().optional(),
    submitAndDelete: z.boolean().optional(),
    allowAgentsToAddSites: z.boolean().optional(),
    agentSecretsSignIn: z.enum(["block", "ask", "allow"]).optional(),
    autoLaunchBrowser: z.enum(["block", "ask", "allow"]).optional(),
    runInBackground: z.enum(["off", "auto", "on"]).optional(),
    keepAwake: z.enum(["off", "running", "always"]).optional(),
  })
  .strict();

const beta15ClientScopeSchema = beta15ScopeSchema
  .extend({
    disabled: z.boolean().optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

describe("Portal controls backward compatibility with v0.1.0-beta.15 daemons", () => {
  test("detects extended control support strictly for >= 0.1.0-beta.16 and stable >= 0.1.0", () => {
    expect(supportsExtendedControls("0.1.0-beta.15")).toBe(false);
    expect(supportsExtendedControls("0.1.0-beta.14")).toBe(false);
    expect(supportsExtendedControls(undefined)).toBe(false);
    expect(supportsExtendedControls("")).toBe(false);
    expect(supportsExtendedControls("0.1.0-beta.16")).toBe(true);
    expect(supportsExtendedControls("0.1.0")).toBe(true);
    expect(supportsExtendedControls("0.2.0")).toBe(true);
  });

  test("strips post-beta.15 keys across hub, node, profiles, sites, and clients for beta.15 daemons", () => {
    const doc: Controls = {
      hub: {
        strictMode: true,
        write: false,
        agentActionsPreset: "block",
        allowAgentsToAddSites: false,
        agentSecretsSignIn: "block",
        systemManagement: "block",
        securityConfig: "block",
        internalPages: "block",
        autoUpdate: true,
      },
      node: {
        keepAwake: "running",
        systemManagement: "ask",
        autoUpdate: false,
      },
      profiles: {
        work: {
          autoLaunchBrowser: "ask",
          securityConfig: "ask",
          internalPages: "block",
        },
      },
      sites: {
        "https://example.com": {
          write: false,
          securityConfig: "block",
          internalPages: "block",
        },
      },
      clients: {
        "claude-desktop": {
          enabled: true,
          systemManagement: "block",
          agentActionsPreset: "block",
        },
      },
      advanced: [],
      grants: [],
    };

    const sanitized = sanitizeControlsForDaemon(doc, "0.1.0-beta.15");
    expect(() => beta15ScopeSchema.parse(sanitized.hub)).not.toThrow();
    expect(() => beta15ScopeSchema.parse(sanitized.node)).not.toThrow();
    expect(() => beta15ScopeSchema.parse(sanitized.profiles.work)).not.toThrow();
    expect(() => beta15ScopeSchema.parse(sanitized.sites?.["https://example.com"])).not.toThrow();
    expect(() => beta15ClientScopeSchema.parse(sanitized.clients?.["claude-desktop"])).not.toThrow();
    expect(sanitized.hub.strictMode).toBe(true);
    expect(sanitized.hub.allowAgentsToAddSites).toBe(false);
    expect(sanitized.hub.agentSecretsSignIn).toBe("block");
    expect(sanitized.sites?.["https://example.com"]?.write).toBe(false);
    expect(sanitized.clients?.["claude-desktop"]?.enabled).toBe(true);

    const preserved = sanitizeControlsForDaemon(doc, "0.1.0-beta.16");
    expect(preserved.hub.systemManagement).toBe("block");
    expect(preserved.hub.autoUpdate).toBe(true);
    expect(preserved.sites?.["https://example.com"]?.securityConfig).toBe("block");
    expect(preserved.clients?.["claude-desktop"]?.systemManagement).toBe("block");
  });
});

import { describe, expect, test } from "bun:test";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import {
  BrowserIdentityIcon,
  OsIdentityIcon,
  VaultIdentityIcon,
  resolveBrowserIdentity,
  resolveOsIdentity,
} from "../../packages/ui/src/identity-icons";
import { COMPATIBLE_MCP_CLIENTS, resolveMcpClient } from "../../portal/src/data/catalog";

describe("typed OS and browser identity icon registry", () => {
  test("resolves OS identities strictly from platform metadata and never infers from hostnames", () => {
    expect(resolveOsIdentity("darwin")).toEqual({ id: "macos", label: "macOS", icon: "osMacos" });
    expect(resolveOsIdentity("macOS")).toEqual({ id: "macos", label: "macOS", icon: "osMacos" });
    expect(resolveOsIdentity("win32")).toEqual({ id: "windows", label: "Windows", icon: "osWindows" });
    expect(resolveOsIdentity("windows")).toEqual({ id: "windows", label: "Windows", icon: "osWindows" });
    expect(resolveOsIdentity("linux")).toEqual({ id: "linux", label: "Linux", icon: "osLinux" });
    expect(resolveOsIdentity("ubuntu")).toEqual({ id: "linux", label: "Linux", icon: "osLinux" });

    // Hostname-like strings must fall back neutrally instead of guessing a device model or OS.
    expect(resolveOsIdentity("macbook-pro-office")).toEqual({ id: "unknown", label: "Unknown OS", icon: "laptop" });
    expect(resolveOsIdentity(null)).toEqual({ id: "unknown", label: "Unknown OS", icon: "laptop" });
    expect(resolveOsIdentity("")).toEqual({ id: "unknown", label: "Unknown OS", icon: "laptop" });
  });

  test("resolves browser identities strictly from browserKind metadata", () => {
    expect(resolveBrowserIdentity("chrome")).toEqual({ id: "chrome", label: "Chrome", icon: "browserChrome" });
    expect(resolveBrowserIdentity("chromium")).toEqual({ id: "chromium", label: "Chromium", icon: "browserChromium" });
    expect(resolveBrowserIdentity("msedge")).toEqual({ id: "edge", label: "Edge", icon: "browserEdge" });
    expect(resolveBrowserIdentity("Edge")).toEqual({ id: "edge", label: "Edge", icon: "browserEdge" });
    expect(resolveBrowserIdentity("brave")).toEqual({ id: "brave", label: "Brave", icon: "browserBrave" });
    expect(resolveBrowserIdentity("arc")).toEqual({ id: "arc", label: "Arc", icon: "browserArc" });
    expect(resolveBrowserIdentity("unknown-browser")).toEqual({ id: "unknown", label: "Browser", icon: "globe" });
    expect(resolveBrowserIdentity(undefined)).toEqual({ id: "unknown", label: "Browser", icon: "globe" });
  });

  test("renders accessible SVG marks with fixed 24x24 viewBox", () => {
    const macSvg = renderToStaticMarkup(createElement(OsIdentityIcon, { platform: "darwin", size: 16 }));
    expect(macSvg).toContain('viewBox="0 0 24 24"');
    expect(macSvg).toContain('aria-label="macOS"');
    expect(macSvg).toContain('role="img"');
    expect(macSvg).toContain('fill="currentColor"');

    const winSvg = renderToStaticMarkup(createElement(OsIdentityIcon, { platform: "win32", size: 16, decorative: true }));
    expect(winSvg).toContain('viewBox="0 0 24 24"');
    expect(winSvg).toContain('aria-hidden="true"');
    expect(winSvg).toContain('fill="currentColor"');

    const chromeSvg = renderToStaticMarkup(createElement(BrowserIdentityIcon, { browserKind: "chrome", size: 14 }));
    expect(chromeSvg).toContain('viewBox="0 0 24 24"');
    expect(chromeSvg).toContain('aria-label="Chrome"');
    expect(chromeSvg).toContain('#EA4335');
  });

  test("renders known vault providers with canonical marks and unknown providers with a neutral glyph", () => {
    const bitwarden = renderToStaticMarkup(createElement(VaultIdentityIcon, { vaultId: "bitwarden" }));
    expect(bitwarden).toContain('aria-label="Bitwarden"');
    expect(bitwarden).toContain('viewBox="0 0 24 24"');
    expect(bitwarden).toContain('#175DDC');

    const custom = renderToStaticMarkup(createElement(VaultIdentityIcon, { vaultId: "my-bitwarden" }));
    expect(custom).toContain('aria-label="Vault"');
    expect(custom).not.toContain('#175DDC');

    const stripe = renderToStaticMarkup(createElement(VaultIdentityIcon, {
      vaultId: "stripe_link",
      size: 24,
      decorative: true,
    }));
    expect(stripe).toContain('width="24"');
    expect(stripe).toContain('aria-hidden="true"');
  });

  test("resolves all compatible MCP clients and real wire clientInfo identifiers to dedicated glyphs", () => {
    for (const label of COMPATIBLE_MCP_CLIENTS) {
      const resolved = resolveMcpClient(label);
      expect(resolved.id).not.toBe("mcp");
    }
    expect(resolveMcpClient("executor-mac-studio").id).toBe("executor");
    expect(resolveMcpClient("antigravity-acp").id).toBe("antigravity");
    expect(resolveMcpClient("codex-mcp-client").id).toBe("codex");
    expect(resolveMcpClient("cursor-vscode").id).toBe("cursor");
    expect(resolveMcpClient("github-copilot").id).toBe("copilot");
    expect(resolveMcpClient("zed-editor").id).toBe("zed");
    expect(resolveMcpClient("opencode").id).toBe("opencode");
    expect(resolveMcpClient("aws-kiro").id).toBe("kiro");
  });
});

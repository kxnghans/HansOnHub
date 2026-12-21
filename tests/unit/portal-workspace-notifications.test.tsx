import { describe, expect, test } from "bun:test";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { OverrideBadge } from "../../portal/src/components/OverrideBadge";
import { PolicyRequestActions, proposalApprovalMode } from "../../portal/src/components/PolicyRequestActions";
import { Recovery } from "../../portal/src/components/Recovery";
import { SiteFavicon, extractFaviconHost } from "../../portal/src/components/SiteFavicon";
import type { PortalAdapter, PortalPolicyProposal } from "../../portal/src/types";

describe("Portal policy notifications", () => {
  test("approval can apply only the exact requested mode", () => {
    expect(proposalApprovalMode("auto")).toBe("allow");
    expect(proposalApprovalMode("ask")).toBe("approve");
    expect(proposalApprovalMode("block")).toBeNull();
  });

  test("shows explicit Deny, Review, Approve without making a decision on render", () => {
    const proposal = {
      origin: "https://example.com",
      status: "pending",
      requestedTier: "ask",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    } as PortalPolicyProposal;
    const deny = () => { throw new Error("Unexpected deny"); };
    const approve = () => { throw new Error("Unexpected approval"); };
    const html = renderToStaticMarkup(createElement(PolicyRequestActions, {
      proposal, onDeny: deny, onApprove: approve,
    }));
    expect(html.indexOf(">Deny<")).toBeLessThan(html.indexOf("Review"));
    expect(html.indexOf("Review")).toBeLessThan(html.indexOf(">Approve<"));
    expect(html).not.toContain("disabled");
    const stale = renderToStaticMarkup(createElement(PolicyRequestActions, {
      proposal: { ...proposal, expiresAt: "2020-01-01T00:00:00.000Z" },
      onDeny: deny, onApprove: approve,
    }));
    expect(stale.match(/disabled=""/g)).toHaveLength(2);
  });

  test("OverrideBadge renders neutral 0 for zero/unsynced and active badge for positive counts", () => {
    const unsynced = renderToStaticMarkup(createElement(OverrideBadge, { count: undefined }));
    expect(unsynced).toContain(">0<");
    expect(unsynced).not.toContain(">-<");
    expect(unsynced).not.toContain("active");

    const zero = renderToStaticMarkup(createElement(OverrideBadge, { count: 0 }));
    expect(zero).toContain(">0<");
    expect(zero).not.toContain("active");

    const positive = renderToStaticMarkup(createElement(OverrideBadge, { count: 2 }));
    expect(positive).toContain(">2<");
    expect(positive).toContain("active");
  });

  test("SiteFavicon uses first-party /api/favicon in cloud mode and falls back to globe for local or internal hosts", () => {
    expect(extractFaviconHost("https://mail.yahoo.com/d/folders/1")).toBe("mail.yahoo.com");
    expect(extractFaviconHost("*.google.com")).toBe("google.com");
    expect(extractFaviconHost("http://localhost:4321")).toBeNull();
    expect(extractFaviconHost("http://127.0.0.1:4321")).toBeNull();

    const cloudHtml = renderToStaticMarkup(
      createElement(SiteFavicon, { originOrHost: "https://mail.yahoo.com", mode: "cloud" })
    );
    expect(cloudHtml).toContain("/api/favicon?host=mail.yahoo.com");

    const localHtml = renderToStaticMarkup(
      createElement(SiteFavicon, { originOrHost: "https://mail.yahoo.com", mode: "local" })
    );
    expect(localHtml).not.toContain("/api/favicon");
    expect(localHtml).toContain("<svg");
  });

  test("Recovery notification renders Stitch card with SiteFavicon and dismiss button", () => {
    const adapter = { mode: "cloud" } as unknown as PortalAdapter;
    const html = renderToStaticMarkup(
      createElement(Recovery, {
        adapter,
        profiles: [
          {
            id: "default",
            nodeId: "mac-studio",
            name: "Default",
            healthStatus: "needs_reauth",
            loginOrigin: "https://mail.yahoo.com",
            isProtected: false,
            autoLaunch: true,
            stagingEnabled: false,
          },
        ],
        nodes: [
          {
            id: "mac-studio",
            name: "kxbs-macstu",
            platform: "darwin",
            status: "online",
            daemonVersion: "0.1.0-beta.15",
            transport: "relay",
          },
        ],
        clients: [],
        policies: [],
        focus: "default",
        refresh: () => {},
        onDismiss: () => {},
      })
    );
    expect(html).toContain("Sign in");
    expect(html).toContain("Take over");
    expect(html).toContain("notif-dismiss");
    expect(html).toContain("/api/favicon?host=mail.yahoo.com");
  });
});

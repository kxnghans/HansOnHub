import { describe, expect, test } from "bun:test";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { PolicyRequestActions, proposalApprovalMode } from "../../portal/src/components/PolicyRequestActions";
import type { PortalPolicyProposal } from "../../portal/src/types";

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
});

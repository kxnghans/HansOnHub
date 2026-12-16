import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PolicyChangeRequestRecord } from "../contracts/policy-cascade";

type Request = Pick<PolicyChangeRequestRecord, "origin" | "profileId" | "requestedTier"> & {
  actionCategory?: PolicyChangeRequestRecord["actionCategory"];
};

export async function elicitPolicyDecision(
  session: McpServer["server"],
  request: Request,
  clientId: string,
  signal: AbortSignal
) {
  // Only canonical identifiers belong in the consent prompt. Agent-provided prose could
  // impersonate instructions from the operator or the client.
  const block = request.requestedTier === "block";
  const scope = request.actionCategory ? "action " + request.actionCategory : "site access";
  const explanation = block ? "Block restricts access. Deny leaves the current rule unchanged."
    : "Ask allows authenticated reads and asks before writes. Auto allows writes without prompting.";
  try {
    if (!session.getClientCapabilities()?.elicitation || typeof session.elicitInput !== "function") {
      return null;
    }
    const answer = await session.elicitInput({
      mode: "form",
      message: [
        "Change " + scope + " for " + request.origin + " on profile " + request.profileId + "?",
        "Client " + clientId + " requested " + request.requestedTier + ".",
        explanation,
      ].join(" "),
      requestedSchema: {
        type: "object",
        properties: {
          decision: {
            type: "string",
            title: "Permission",
            enum: block ? ["Deny", "Block"] : ["Deny", "Ask", "Auto"],
          },
        },
        required: ["decision"],
      },
    }, { timeout: 30_000, signal });

    if (answer.action === "decline") return "deny";
    if (answer.action !== "accept") return null;
    const decision = answer.content?.decision;
    if (decision === "Deny") return "deny";
    if (block) return decision === "Block" ? "block" : null;
    if (decision === "Ask") return "ask";
    if (decision === "Auto") return "auto";
  } catch {
    // Missing SSE channel, invalid response, disconnect or timeout: use the portal.
  }
  return null;
}

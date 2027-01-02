import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export type VerificationChatChoice = "approve" | "deny" | null;

export function canElicitVerification(session: McpServer["server"]): boolean {
  return Boolean(session.getClientCapabilities()?.elicitation) && typeof session.elicitInput === "function";
}

/**
 * Non-sensitive chat twin of a Portal verification card. Only canonical identifiers are shown
 * (agent prose could impersonate the operator) and no code, QR or secret is ever collected here.
 * Aborting `signal` withdraws the prompt once another surface has answered.
 */
export async function elicitVerificationChoice(
  session: McpServer["server"],
  request: { kind: "phone_push" | "qr_link" | "qr_opaque"; origin: string; profileId: string },
  clientId: string,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<VerificationChatChoice> {
  try {
    if (!canElicitVerification(session)) return null;
    const action = request.kind === "phone_push" ? "approved the prompt on your device" : "completed the QR verification";
    const answer = await session.elicitInput({
      mode: "form",
      message: `Confirm verification for ${request.origin} on profile ${request.profileId}? Client ${clientId} asked. Choose Confirm after you have ${action}.`,
      requestedSchema: {
        type: "object",
        properties: { decision: { type: "string", title: "Verification", enum: ["Confirm", "Cancel"] } },
        required: ["decision"],
      },
    }, { timeout: timeoutMs, signal });
    if (answer.action !== "accept") return null;
    const decision = answer.content?.decision;
    return decision === "Confirm" ? "approve" : decision === "Cancel" ? "deny" : null;
  } catch {
    // Missing SSE channel, invalid response, abort, disconnect or timeout: the Portal card remains.
    return null;
  }
}

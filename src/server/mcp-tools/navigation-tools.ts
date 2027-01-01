import type { McpToolRegistrationContext } from "./shared";
import { registerPageTools } from "./navigation/page-tools";
import { registerSessionTools } from "./navigation/session-tools";

export function registerNavigationTools(ctx: McpToolRegistrationContext): void {
  registerSessionTools(ctx);
  registerPageTools(ctx);
}

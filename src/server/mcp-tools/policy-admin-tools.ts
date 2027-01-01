import type { McpToolRegistrationContext } from "./shared";
import { registerPolicyDiagnosticsTools } from "./policy-admin/policy-diagnostics-tools";
import { registerRuntimeAdminTools } from "./policy-admin/runtime-admin-tools";

export { registerReadDaemonLogsTool } from "./policy-admin/daemon-logs-tool";

export function registerPolicyAdminTools(ctx: McpToolRegistrationContext): void {
  registerPolicyDiagnosticsTools(ctx);
  registerRuntimeAdminTools(ctx);
}
